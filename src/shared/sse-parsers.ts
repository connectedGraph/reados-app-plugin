import { CompletionStream, type CompletionUsage, type ToolCall } from '@chuqing/jsa-core';
import type { LlmApiType } from './protocol.ts';

export interface UnifiedStreamState {
  content: string;
  reasoning: string;
  toolCalls: ToolCall[];
}

export interface UnifiedStreamResult {
  content: string;
  reasoning: string;
  tool_calls: ToolCall[];
  usage?: CompletionUsage;
}

function parseSseFrames(
  buffer: string,
  onEvent: (eventName: string, data: string) => void,
): string {
  let cursor = 0;
  const len = buffer.length;
  while (cursor < len) {
    const lfLf = buffer.indexOf('\n\n', cursor);
    const crlfCrlf = buffer.indexOf('\r\n\r\n', cursor);
    let sepIdx = -1;
    let sepLen = 0;
    if (lfLf !== -1 && (crlfCrlf === -1 || lfLf < crlfCrlf)) {
      sepIdx = lfLf;
      sepLen = 2;
    } else if (crlfCrlf !== -1) {
      sepIdx = crlfCrlf;
      sepLen = 4;
    }
    if (sepIdx === -1) break;

    const frame = buffer.slice(cursor, sepIdx);
    cursor = sepIdx + sepLen;
    let eventName = '';
    const dataLines: string[] = [];
    for (const rawLine of frame.split(/\r?\n/)) {
      if (!rawLine || rawLine.startsWith(':')) continue;
      if (rawLine.startsWith('event:')) {
        eventName = rawLine.slice(6).trim();
      } else if (rawLine.startsWith('data:')) {
        dataLines.push(rawLine.slice(5).replace(/^ /, ''));
      }
    }
    if (dataLines.length > 0) {
      onEvent(eventName, dataLines.join('\n'));
    }
  }
  return cursor > 0 ? buffer.slice(cursor) : buffer;
}

/**
 * Normalizes SSE streams across OpenAI Chat Completions, Anthropic Messages,
 * and OpenAI Responses APIs into one consistent `{ content, reasoning, tool_calls, usage }` contract.
 */
export class MultiProtocolStreamCollector {
  private readonly apiType: LlmApiType;
  private readonly onUpdate?: (state: UnifiedStreamState) => void;
  private readonly openaiStream?: CompletionStream;

  private buffer = '';
  private content = '';
  private reasoning = '';
  private usage?: CompletionUsage;
  private done = false;
  private prevEmittedContent = '';
  private prevEmittedReasoning = '';
  private prevEmittedCallsSig = '';

  // Anthropic state
  private anthStopReason = '';
  private readonly anthCalls = new Map<number, ToolCall>();

  // Responses state
  private respStatus = '';
  private readonly respCallsByKey = new Map<string, ToolCall>();
  private readonly respOrder: string[] = [];

  constructor(apiType: LlmApiType, onUpdate?: (state: UnifiedStreamState) => void) {
    this.apiType = apiType;
    this.onUpdate = onUpdate;
    if (apiType === 'chat_completions') {
      this.openaiStream = new CompletionStream((state) => {
        const toolCalls = [...state.calls.entries()].sort((a, b) => a[0] - b[0]).map(([, c]) => c);
        this.emitIfChanged(state.content, state.reasoning, toolCalls);
      });
    }
  }

  private emitIfChanged(content: string, reasoning: string, toolCalls: ToolCall[]): void {
    const callsSig = toolCalls.map((c) => `${c.id}:${c.function.name}:${c.function.arguments.length}`).join('|');
    if (
      content !== this.prevEmittedContent ||
      reasoning !== this.prevEmittedReasoning ||
      callsSig !== this.prevEmittedCallsSig
    ) {
      this.prevEmittedContent = content;
      this.prevEmittedReasoning = reasoning;
      this.prevEmittedCallsSig = callsSig;
      this.onUpdate?.({ content, reasoning, toolCalls });
    }
  }

  push(chunk: string): void {
    if (!chunk) return;
    if (this.apiType === 'chat_completions' && this.openaiStream) {
      this.openaiStream.push(chunk);
      return;
    }

    this.buffer += chunk;
    // Handle direct non-SSE JSON response if a proxy ignores stream=true
    const trimmed = this.buffer.trimStart();
    if (!trimmed.includes('\n\n') && !trimmed.includes('\r\n\r\n') && trimmed.startsWith('{') && !trimmed.startsWith('data:')) {
      return;
    }

    this.buffer = parseSseFrames(this.buffer, (eventName, data) => {
      if (this.apiType === 'anthropic') {
        this.handleAnthropicEvent(eventName, data);
      } else {
        this.handleResponsesEvent(eventName, data);
      }
    });
  }

  private handleAnthropicEvent(eventName: string, rawData: string): void {
    if (!rawData || rawData === '[DONE]') {
      this.done = true;
      return;
    }
    const json = JSON.parse(rawData) as Record<string, any>;
    const type = String(json.type || eventName || '');

    if (type === 'error' || json.error) {
      throw new Error(json.error?.message || json.message || 'Anthropic 模型返回错误');
    }

    if (type === 'message_start' && json.message?.usage) {
      const u = json.message.usage;
      this.usage = {
        ...(Number.isFinite(u.input_tokens) ? { prompt_tokens: Number(u.input_tokens) } : {}),
        ...(Number.isFinite(u.output_tokens) ? { completion_tokens: Number(u.output_tokens) } : {}),
      };
    } else if (type === 'content_block_start' && json.content_block?.type === 'tool_use') {
      const idx = Number(json.index ?? this.anthCalls.size);
      const block = json.content_block;
      this.anthCalls.set(idx, {
        id: String(block.id || `toolu_${idx}`),
        type: 'function',
        function: {
          name: String(block.name || ''),
          arguments:
            block.input && typeof block.input === 'object' && Object.keys(block.input).length > 0
              ? JSON.stringify(block.input)
              : '',
        },
      });
    } else if (type === 'content_block_delta') {
      const delta = json.delta || {};
      if (delta.type === 'text_delta' && typeof delta.text === 'string') {
        this.content += delta.text;
      } else if (delta.type === 'thinking_delta' && typeof delta.thinking === 'string') {
        this.reasoning += delta.thinking;
      } else if (delta.type === 'input_json_delta' && typeof delta.partial_json === 'string') {
        const idx = Number(json.index ?? 0);
        const call = this.anthCalls.get(idx);
        if (call) {
          call.function.arguments += delta.partial_json;
        }
      }
    } else if (type === 'message_delta') {
      if (json.delta?.stop_reason) {
        this.anthStopReason = String(json.delta.stop_reason);
      }
      if (json.usage && Number.isFinite(json.usage.output_tokens)) {
        this.usage = {
          ...(this.usage || {}),
          completion_tokens: Number(json.usage.output_tokens),
        };
      }
    } else if (type === 'message_stop') {
      this.done = true;
    }

    const calls = [...this.anthCalls.entries()].sort((a, b) => a[0] - b[0]).map(([, c]) => c);
    this.emitIfChanged(this.content, this.reasoning, calls);
  }

  private ensureRespCall(key: string): ToolCall {
    let call = this.respCallsByKey.get(key);
    if (!call) {
      call = { id: '', type: 'function', function: { name: '', arguments: '' } };
      this.respCallsByKey.set(key, call);
      this.respOrder.push(key);
    }
    return call;
  }

  private handleResponsesEvent(eventName: string, rawData: string): void {
    if (!rawData || rawData === '[DONE]') {
      this.done = true;
      return;
    }
    const json = JSON.parse(rawData) as Record<string, any>;
    const type = String(json.type || eventName || '');

    if (type === 'error' || type === 'response.failed' || json.error) {
      const errMsg = json.error?.message || json.response?.error?.message || json.message || 'Responses API 返回错误';
      throw new Error(String(errMsg));
    }

    if (type === 'response.output_text.delta' && typeof json.delta === 'string') {
      this.content += json.delta;
    } else if (
      (type === 'response.reasoning_summary_text.delta' ||
        type === 'response.reasoning_text.delta' ||
        type === 'response.reasoning.delta') &&
      typeof json.delta === 'string'
    ) {
      this.reasoning += json.delta;
    } else if (type === 'response.output_item.added' && json.item?.type === 'function_call') {
      const item = json.item;
      const key = String(item.id || json.output_index || this.respOrder.length);
      const call = this.ensureRespCall(key);
      call.id = String(item.call_id || item.id || key);
      if (item.name) call.function.name = String(item.name);
      if (typeof item.arguments === 'string' && !call.function.arguments) {
        call.function.arguments = item.arguments;
      }
    } else if (type === 'response.function_call_arguments.delta' && typeof json.delta === 'string') {
      const key = String(json.item_id ?? json.output_index ?? this.respOrder[this.respOrder.length - 1] ?? '0');
      const call = this.ensureRespCall(key);
      call.function.arguments += json.delta;
    } else if (type === 'response.function_call_arguments.done') {
      const key = String(json.item_id ?? json.output_index ?? this.respOrder[this.respOrder.length - 1] ?? '0');
      const call = this.ensureRespCall(key);
      if (typeof json.arguments === 'string' && !call.function.arguments) {
        call.function.arguments = json.arguments;
      }
      if (typeof json.name === 'string' && !call.function.name) {
        call.function.name = json.name;
      }
    } else if (type === 'response.output_item.done' && json.item) {
      const item = json.item;
      if (item.type === 'function_call') {
        const key = String(item.id || json.output_index || this.respOrder.length);
        const call = this.ensureRespCall(key);
        if (item.call_id || item.id) call.id = String(item.call_id || item.id);
        if (item.name) call.function.name = String(item.name);
        if (typeof item.arguments === 'string' && item.arguments.length >= call.function.arguments.length) {
          call.function.arguments = item.arguments;
        }
      } else if (item.type === 'message' && Array.isArray(item.content) && !this.content) {
        const fallbackText = item.content
          .filter((p: any) => p?.type === 'output_text' || p?.type === 'text')
          .map((p: any) => p.text || '')
          .join('');
        if (fallbackText) this.content = fallbackText;
      }
    } else if (type === 'response.completed' || type === 'response.incomplete') {
      this.done = true;
      this.respStatus = String(json.response?.status || type);
      const u = json.response?.usage;
      if (u && typeof u === 'object') {
        this.usage = {
          ...(Number.isFinite(u.input_tokens) ? { prompt_tokens: Number(u.input_tokens) } : {}),
          ...(Number.isFinite(u.output_tokens) ? { completion_tokens: Number(u.output_tokens) } : {}),
        };
      }
      if (Array.isArray(json.response?.output)) {
        this.ingestResponsesOutputItems(json.response.output);
      }
    }

    const calls = this.respOrder.map((k) => this.respCallsByKey.get(k)!).filter((c) => c.function.name || c.id);
    this.emitIfChanged(this.content, this.reasoning, calls);
  }

  private ingestResponsesOutputItems(output: Array<Record<string, any>>): void {
    let textBuf = '';
    for (const item of output) {
      if (item.type === 'message' && Array.isArray(item.content)) {
        for (const part of item.content) {
          if ((part?.type === 'output_text' || part?.type === 'text') && typeof part.text === 'string') {
            textBuf += part.text;
          }
        }
      } else if (item.type === 'function_call') {
        const key = String(item.id || item.call_id || this.respOrder.length);
        const call = this.ensureRespCall(key);
        call.id = String(item.call_id || item.id || call.id || `call_${key}`);
        call.function.name = String(item.name || call.function.name);
        if (typeof item.arguments === 'string' && item.arguments.length > call.function.arguments.length) {
          call.function.arguments = item.arguments;
        }
      }
    }
    if (textBuf && !this.content) {
      this.content = textBuf;
    }
  }

  result(): UnifiedStreamResult {
    if (this.apiType === 'chat_completions' && this.openaiStream) {
      return this.openaiStream.result();
    }

    const trimmed = this.buffer.trim();
    if (trimmed) {
      if (trimmed.startsWith('{') && !trimmed.startsWith('data:')) {
        const json = JSON.parse(trimmed) as Record<string, any>;
        if (json.error) {
          throw new Error(json.error?.message || '模型返回错误');
        }
        if (this.apiType === 'anthropic' && Array.isArray(json.content)) {
          for (let i = 0; i < json.content.length; i++) {
            const block = json.content[i];
            if (block?.type === 'text') this.content += block.text || '';
            else if (block?.type === 'thinking') this.reasoning += block.thinking || '';
            else if (block?.type === 'tool_use') {
              this.anthCalls.set(i, {
                id: String(block.id || `toolu_${i}`),
                type: 'function',
                function: { name: String(block.name || ''), arguments: JSON.stringify(block.input || {}) },
              });
            }
          }
          if (json.usage) {
            this.usage = {
              ...(Number.isFinite(json.usage.input_tokens) ? { prompt_tokens: Number(json.usage.input_tokens) } : {}),
              ...(Number.isFinite(json.usage.output_tokens) ? { completion_tokens: Number(json.usage.output_tokens) } : {}),
            };
          }
          this.done = true;
        } else if (this.apiType === 'responses' && Array.isArray(json.output)) {
          this.ingestResponsesOutputItems(json.output);
          if (json.usage) {
            this.usage = {
              ...(Number.isFinite(json.usage.input_tokens) ? { prompt_tokens: Number(json.usage.input_tokens) } : {}),
              ...(Number.isFinite(json.usage.output_tokens) ? { completion_tokens: Number(json.usage.output_tokens) } : {}),
            };
          }
          this.done = true;
        }
        this.buffer = '';
      } else {
        this.buffer = parseSseFrames(`${this.buffer}\n\n`, (eventName, data) => {
          if (this.apiType === 'anthropic') {
            this.handleAnthropicEvent(eventName, data);
          } else {
            this.handleResponsesEvent(eventName, data);
          }
        });
      }
    }

    if (this.apiType === 'anthropic') {
      const calls = [...this.anthCalls.entries()]
        .sort((a, b) => a[0] - b[0])
        .map(([, c]) => ({
          ...c,
          function: {
            ...c.function,
            arguments: c.function.arguments.trim() || '{}',
          },
        }));
      if (!this.done && !this.anthStopReason && !this.content && calls.length === 0) {
        throw new Error('Anthropic 模型流提前结束，未收到完整响应');
      }
      return {
        content: this.content,
        reasoning: this.reasoning,
        tool_calls: calls,
        usage: this.usage,
      };
    }

    const calls = this.respOrder
      .map((k) => this.respCallsByKey.get(k)!)
      .filter((c) => Boolean(c.function.name))
      .map((c, idx) => ({
        ...c,
        id: c.id || `call_resp_${idx}`,
        function: {
          ...c.function,
          arguments: c.function.arguments.trim() || '{}',
        },
      }));
    if (!this.done && !this.respStatus && !this.content && calls.length === 0) {
      throw new Error('Responses 模型流提前结束，未收到完整响应');
    }
    return {
      content: this.content,
      reasoning: this.reasoning,
      tool_calls: calls,
      usage: this.usage,
    };
  }
}
