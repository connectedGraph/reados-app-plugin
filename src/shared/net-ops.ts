import {
  findModelProfile,
  type LlmApiType,
  normalizeApiType,
  normalizeBaseUrl,
  type PluginSettings,
  type WebSearchResultItem,
} from './protocol.ts';

export interface ResolvedChatTarget {
  profileId: string;
  displayName: string;
  endpoint: string;
  apiKey: string;
  apiType: LlmApiType;
  model: string;
}

export function protocolRoutePath(apiType: LlmApiType): string {
  if (apiType === 'anthropic') return '/v1/messages';
  if (apiType === 'responses') return '/v1/responses';
  return '/v1/chat/completions';
}

export function resolveChatEndpoint(
  settings: PluginSettings,
  requestedModel?: string,
): ResolvedChatTarget {
  const matched =
    findModelProfile(settings.models, requestedModel) ||
    findModelProfile(settings.models, settings.model) ||
    (settings.model?.trim() ? undefined : settings.models[0]);

  const fallbackModel = (settings.model || settings.models[0]?.model || settings.models[0]?.id || 'deepseek-chat').trim();
  const profileId = matched?.id || fallbackModel;
  const upstreamModel = (matched?.model || matched?.id || fallbackModel).trim();
  const displayName = matched?.displayName || upstreamModel;
  const endpoint = normalizeBaseUrl(matched?.endpoint || settings.endpoint);
  const apiKey = (matched?.apiKey || settings.apiKey || '').trim();
  const apiType = normalizeApiType(matched?.apiType ?? settings.apiType);

  return {
    profileId,
    displayName,
    endpoint,
    apiKey,
    apiType,
    model: upstreamModel,
  };
}

export function resolveImageTarget(settings: PluginSettings): { endpoint: string; apiKey: string; model: string } {
  const endpoint = normalizeBaseUrl(settings.imageEndpoint || settings.endpoint);
  const apiKey = (settings.imageApiKey || settings.apiKey || '').trim();
  return {
    endpoint,
    apiKey,
    model: settings.imageModel || 'gpt-image-2',
  };
}

export function chatCompletionsUrl(base: string): string {
  const clean = normalizeBaseUrl(base);
  if (clean.endsWith('/chat/completions')) return clean;
  if (/\/v\d+$/.test(clean) || clean.endsWith('/v1')) return `${clean}/chat/completions`;
  return `${clean}/v1/chat/completions`;
}

export function anthropicMessagesUrl(base: string): string {
  const clean = normalizeBaseUrl(base);
  if (clean.endsWith('/messages')) return clean;
  if (/\/v\d+$/.test(clean) || clean.endsWith('/v1')) return `${clean}/messages`;
  return `${clean}/v1/messages`;
}

export function responsesApiUrl(base: string): string {
  const clean = normalizeBaseUrl(base);
  if (clean.endsWith('/responses')) return clean;
  if (/\/v\d+$/.test(clean) || clean.endsWith('/v1')) return `${clean}/responses`;
  return `${clean}/v1/responses`;
}

export function imagesGenerationsUrl(base: string): string {
  const clean = normalizeBaseUrl(base);
  if (clean.endsWith('/images/generations')) return clean;
  if (/\/v\d+$/.test(clean) || clean.endsWith('/v1')) return `${clean}/images/generations`;
  return `${clean}/v1/images/generations`;
}

function safeJsonObject(raw: unknown): Record<string, unknown> {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) return raw as Record<string, unknown>;
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // ignore malformed args
    }
  }
  return {};
}

function toAnthropicContentBlocks(content: unknown): Array<Record<string, unknown>> {
  if (typeof content === 'string') {
    return content ? [{ type: 'text', text: content }] : [];
  }
  if (!Array.isArray(content)) return [];
  const blocks: Array<Record<string, unknown>> = [];
  for (const part of content) {
    if (!part || typeof part !== 'object') continue;
    const p = part as Record<string, any>;
    if (p.type === 'text' && typeof p.text === 'string' && p.text) {
      blocks.push({ type: 'text', text: p.text });
    } else if (p.type === 'image_url') {
      const rawUrl = String(p.image_url?.url || p.image_url || '');
      const dataMatch = /^data:([^;]+);base64,(.+)$/.exec(rawUrl);
      if (dataMatch) {
        blocks.push({
          type: 'image',
          source: {
            type: 'base64',
            media_type: dataMatch[1],
            data: dataMatch[2],
          },
        });
      } else if (/^https?:\/\//i.test(rawUrl)) {
        blocks.push({
          type: 'image',
          source: {
            type: 'url',
            url: rawUrl,
          },
        });
      }
    }
  }
  return blocks;
}

export function buildAnthropicPayload(
  upstreamModel: string,
  openAiBody: Record<string, unknown>,
  stream: boolean,
): Record<string, unknown> {
  const rawMessages = Array.isArray(openAiBody.messages)
    ? (openAiBody.messages as Array<Record<string, any>>)
    : [];
  const systemParts: string[] = [];
  const anthropicMessages: Array<{ role: 'user' | 'assistant'; content: Array<Record<string, unknown>> }> = [];

  const pushMessage = (role: 'user' | 'assistant', blocks: Array<Record<string, unknown>>) => {
    if (blocks.length === 0) return;
    const prev = anthropicMessages[anthropicMessages.length - 1];
    if (prev && prev.role === role) {
      prev.content.push(...blocks);
    } else {
      anthropicMessages.push({ role, content: blocks });
    }
  };

  for (const msg of rawMessages) {
    const role = String(msg.role || '');
    if (role === 'system') {
      const txt = typeof msg.content === 'string' ? msg.content : '';
      if (txt.trim()) systemParts.push(txt);
      continue;
    }

    if (role === 'user') {
      const blocks = toAnthropicContentBlocks(msg.content);
      pushMessage('user', blocks.length > 0 ? blocks : [{ type: 'text', text: ' ' }]);
      continue;
    }

    if (role === 'assistant') {
      const blocks: Array<Record<string, unknown>> = [];
      if (typeof msg.content === 'string' && msg.content.length > 0) {
        blocks.push({ type: 'text', text: msg.content });
      }
      if (Array.isArray(msg.tool_calls)) {
        for (const tc of msg.tool_calls) {
          const fn = tc?.function || {};
          blocks.push({
            type: 'tool_use',
            id: String(tc?.id || `toolu_${blocks.length}`),
            name: String(fn.name || ''),
            input: safeJsonObject(fn.arguments),
          });
        }
      }
      if (blocks.length > 0) {
        pushMessage('assistant', blocks);
      }
      continue;
    }

    if (role === 'tool') {
      const resultText =
        typeof msg.content === 'string' ? msg.content : JSON.stringify(msg.content ?? '');
      pushMessage('user', [
        {
          type: 'tool_result',
          tool_use_id: String(msg.tool_call_id || ''),
          content: resultText,
        },
      ]);
    }
  }

  const rawTools = Array.isArray(openAiBody.tools)
    ? (openAiBody.tools as Array<Record<string, any>>)
    : [];
  const tools = rawTools
    .filter((t) => t?.function?.name)
    .map((t) => ({
      name: String(t.function.name),
      description: String(t.function.description || ''),
      input_schema: t.function.parameters || { type: 'object', properties: {} },
    }));

  return {
    model: upstreamModel,
    max_tokens: Number(openAiBody.max_tokens) || 8192,
    ...(systemParts.length > 0 ? { system: systemParts.join('\n\n') } : {}),
    messages: anthropicMessages.length > 0 ? anthropicMessages : [{ role: 'user', content: [{ type: 'text', text: ' ' }] }],
    ...(tools.length > 0 ? { tools, tool_choice: { type: 'auto' } } : {}),
    stream,
  };
}

function toResponsesContentParts(
  content: unknown,
  role: 'user' | 'assistant',
): Array<Record<string, unknown>> {
  if (typeof content === 'string') {
    return content
      ? [{ type: role === 'assistant' ? 'output_text' : 'input_text', text: content }]
      : [];
  }
  if (!Array.isArray(content)) return [];
  const parts: Array<Record<string, unknown>> = [];
  for (const part of content) {
    if (!part || typeof part !== 'object') continue;
    const p = part as Record<string, any>;
    if (p.type === 'text' && typeof p.text === 'string' && p.text) {
      parts.push({ type: role === 'assistant' ? 'output_text' : 'input_text', text: p.text });
    } else if (p.type === 'image_url') {
      const rawUrl = String(p.image_url?.url || p.image_url || '');
      if (rawUrl) {
        parts.push({ type: 'input_image', image_url: rawUrl });
      }
    }
  }
  return parts;
}

export function buildResponsesPayload(
  upstreamModel: string,
  openAiBody: Record<string, unknown>,
  stream: boolean,
): Record<string, unknown> {
  const rawMessages = Array.isArray(openAiBody.messages)
    ? (openAiBody.messages as Array<Record<string, any>>)
    : [];
  const systemParts: string[] = [];
  const inputItems: Array<Record<string, unknown>> = [];

  for (const msg of rawMessages) {
    const role = String(msg.role || '');
    if (role === 'system') {
      const txt = typeof msg.content === 'string' ? msg.content : '';
      if (txt.trim()) systemParts.push(txt);
      continue;
    }
    if (role === 'user') {
      const content = toResponsesContentParts(msg.content, 'user');
      inputItems.push({
        type: 'message',
        role: 'user',
        content: content.length > 0 ? content : [{ type: 'input_text', text: ' ' }],
      });
      continue;
    }
    if (role === 'assistant') {
      const content = toResponsesContentParts(msg.content, 'assistant');
      if (content.length > 0) {
        inputItems.push({
          type: 'message',
          role: 'assistant',
          content,
        });
      }
      if (Array.isArray(msg.tool_calls)) {
        for (const tc of msg.tool_calls) {
          const fn = tc?.function || {};
          inputItems.push({
            type: 'function_call',
            call_id: String(tc?.id || `call_${inputItems.length}`),
            name: String(fn.name || ''),
            arguments: typeof fn.arguments === 'string' ? fn.arguments : JSON.stringify(fn.arguments || {}),
          });
        }
      }
      continue;
    }
    if (role === 'tool') {
      inputItems.push({
        type: 'function_call_output',
        call_id: String(msg.tool_call_id || ''),
        output: typeof msg.content === 'string' ? msg.content : JSON.stringify(msg.content ?? ''),
      });
    }
  }

  const rawTools = Array.isArray(openAiBody.tools)
    ? (openAiBody.tools as Array<Record<string, any>>)
    : [];
  const tools = rawTools
    .filter((t) => t?.function?.name)
    .map((t) => ({
      type: 'function',
      name: String(t.function.name),
      description: String(t.function.description || ''),
      parameters: t.function.parameters || { type: 'object', properties: {} },
    }));

  const payload: Record<string, unknown> = {
    model: upstreamModel,
    ...(systemParts.length > 0 ? { instructions: systemParts.join('\n\n') } : {}),
    input: inputItems.length > 0 ? inputItems : [{ type: 'message', role: 'user', content: [{ type: 'input_text', text: ' ' }] }],
    ...(tools.length > 0 ? { tools, tool_choice: 'auto' } : {}),
    stream,
  };

  if (typeof openAiBody.reasoning_effort === 'string' && openAiBody.reasoning_effort) {
    payload.reasoning = { effort: openAiBody.reasoning_effort };
  }
  if (typeof openAiBody.max_tokens === 'number') {
    payload.max_output_tokens = openAiBody.max_tokens;
  }

  return payload;
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = Number(dec);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    });
}

function stripTags(html: string): string {
  return decodeHtmlEntities(html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
}

function extractUrlFromDdgRedirect(href: string): string {
  const clean = decodeHtmlEntities(href);
  if (clean.startsWith('//')) {
    try {
      const u = new URL(`https:${clean}`);
      return u.searchParams.get('uddg') || u.toString();
    } catch {
      return `https:${clean}`;
    }
  }
  if (clean.startsWith('/l/?')) {
    try {
      const u = new URL(`https://duckduckgo.com${clean}`);
      return u.searchParams.get('uddg') || clean;
    } catch {
      return clean;
    }
  }
  return clean;
}

export async function performWebSearch(
  fetchImpl: typeof fetch,
  query: string,
  maxResults = 6,
): Promise<{ results: WebSearchResultItem[]; source: string }> {
  const limit = Math.max(1, Math.min(10, maxResults));
  const ddgUrl = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`;
  const headers = {
    'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
    Accept: 'text/html,application/xhtml+xml',
  };

  try {
    const resp = await fetchImpl(ddgUrl, { headers, signal: AbortSignal.timeout(15000) });
    if (resp.ok) {
      const html = await resp.text();
      const results: WebSearchResultItem[] = [];
      const linkRegex = /<a[^>]+class="[^"]*result__a[^"]*"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
      const snippetRegex =
        /<a[^>]+class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/a>|<div[^>]+class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/div>/gi;

      const links: Array<{ url: string; title: string; index: number }> = [];
      for (const match of html.matchAll(linkRegex)) {
        const url = extractUrlFromDdgRedirect(match[1] ?? '');
        const title = stripTags(match[2] ?? '');
        if (url && /^https?:\/\//i.test(url) && title) {
          links.push({ url, title, index: match.index ?? 0 });
        }
      }
      const snippets: Array<{ text: string; index: number }> = [];
      for (const match of html.matchAll(snippetRegex)) {
        const text = stripTags(match[1] ?? match[2] ?? '');
        if (text) snippets.push({ text, index: match.index ?? 0 });
      }

      for (let i = 0; i < links.length && results.length < limit; i++) {
        const link = links[i];
        const nextIndex = links[i + 1]?.index ?? Number.POSITIVE_INFINITY;
        const snippetObj = snippets.find((s) => s.index > link.index && s.index < nextIndex);
        let domain = '';
        try {
          domain = new URL(link.url).hostname.replace(/^www\./, '');
        } catch {
          domain = '';
        }
        results.push({
          title: link.title,
          url: link.url,
          snippet: snippetObj?.text || '',
          domain,
        });
      }
      if (results.length > 0) {
        return { results, source: 'duckduckgo-html' };
      }
    }
  } catch {
    // Fall through to Bing fallback
  }

  const bingUrl = `https://www.bing.com/search?q=${encodeURIComponent(query)}&setlang=zh-CN`;
  const resp = await fetchImpl(bingUrl, { headers, signal: AbortSignal.timeout(15000) });
  if (!resp.ok) {
    throw new Error(`搜索请求失败 HTTP ${resp.status}`);
  }
  const html = await resp.text();
  const results: WebSearchResultItem[] = [];
  const algoRegex = /<li class="b_algo"[^>]*>([\s\S]*?)<\/li>/gi;
  for (const match of html.matchAll(algoRegex)) {
    if (results.length >= limit) break;
    const block = match[1] ?? '';
    const hrefMatch = block.match(/<h2[^>]*>[\s\S]*?<a[^>]+href="(https?:\/\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/i);
    if (!hrefMatch) continue;
    const url = decodeHtmlEntities(hrefMatch[1]);
    const title = stripTags(hrefMatch[2]);
    const captionMatch = block.match(/<div class="b_caption"[^>]*>([\s\S]*?)<\/div>/i) || block.match(/<p[^>]*>([\s\S]*?)<\/p>/i);
    const snippet = captionMatch ? stripTags(captionMatch[1]) : '';
    let domain = '';
    try {
      domain = new URL(url).hostname.replace(/^www\./, '');
    } catch {
      domain = '';
    }
    if (url && title) {
      results.push({ title, url, snippet, domain });
    }
  }
  return { results, source: 'bing' };
}

export async function performWebFetch(
  fetchImpl: typeof fetch,
  rawUrl: string,
  maxChars = 18000,
): Promise<{ url: string; title: string; contentType: string; text: string }> {
  const url = rawUrl.trim();
  if (!/^https?:\/\//i.test(url)) {
    throw new Error('仅支持 http:// 或 https:// URL');
  }
  const resp = await fetchImpl(url, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
      Accept: 'text/html,text/plain,application/json,application/xml;q=0.9,*/*;q=0.8',
    },
    signal: AbortSignal.timeout(20000),
  });
  if (!resp.ok) {
    throw new Error(`抓取失败 HTTP ${resp.status} ${resp.statusText}`);
  }
  const contentType = resp.headers.get('content-type') || 'text/plain';
  const raw = await resp.text();
  if (contentType.includes('json') || contentType.includes('text/plain') || contentType.includes('markdown')) {
    return {
      url: resp.url || url,
      title: url,
      contentType,
      text: raw.slice(0, maxChars),
    };
  }
  const titleMatch = raw.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? stripTags(titleMatch[1]) : url;
  const cleaned = raw
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<svg[\s\S]*?<\/svg>/gi, ' ')
    .replace(/<\/(p|div|li|h[1-6]|tr|section|article|blockquote|br|hr)[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');
  const lines = decodeHtmlEntities(cleaned)
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  return {
    url: resp.url || url,
    title,
    contentType,
    text: lines.join('\n').slice(0, maxChars),
  };
}

export async function performImageGeneration(
  fetchImpl: typeof fetch,
  settings: PluginSettings,
  prompt: string,
  size: '1024x1024' | '1024x1536' | '1536x1024',
): Promise<{ b64: string; mimeType: string; revisedPrompt?: string }> {
  const target = resolveImageTarget(settings);
  if (!target.endpoint) throw new Error('未配置生图 API Endpoint');
  if (!target.apiKey) throw new Error('未配置 API Key，请先在插件设置中填写');

  const url = imagesGenerationsUrl(target.endpoint);
  const resp = await fetchImpl(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${target.apiKey}`,
    },
    body: JSON.stringify({
      model: target.model,
      prompt,
      size,
      n: 1,
      response_format: 'b64_json',
    }),
    signal: AbortSignal.timeout(90000),
  });

  if (!resp.ok) {
    const errText = await resp.text().catch(() => '');
    throw new Error(`生图请求失败 HTTP ${resp.status}: ${errText.slice(0, 400)}`);
  }

  const json = (await resp.json()) as {
    data?: Array<{ b64_json?: string; url?: string; revised_prompt?: string }>;
  };
  const first = json?.data?.[0];
  if (!first) throw new Error('生图接口未返回图像数据');
  if (first.b64_json) {
    return {
      b64: first.b64_json,
      mimeType: 'image/png',
      revisedPrompt: first.revised_prompt,
    };
  }
  if (first.url) {
    const imgResp = await fetchImpl(first.url, { signal: AbortSignal.timeout(30000) });
    if (!imgResp.ok) throw new Error(`下载生成图片失败 HTTP ${imgResp.status}`);
    const mimeType = imgResp.headers.get('content-type')?.split(';')[0] || 'image/png';
    const bytes = new Uint8Array(await imgResp.arrayBuffer());
    let binary = '';
    const chunkSize = 0x8000;
    for (let i = 0; i < bytes.length; i += chunkSize) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
    }
    return {
      b64: btoa(binary),
      mimeType,
      revisedPrompt: first.revised_prompt,
    };
  }
  throw new Error('生图响应缺少 b64_json 或 url');
}

export async function testLlmConnection(
  fetchImpl: typeof fetch,
  settings: PluginSettings,
  overrides?: { profileId?: string; apiType?: LlmApiType; endpoint?: string; apiKey?: string; model?: string },
): Promise<{ ok: boolean; latencyMs: number; model: string; replyPreview?: string; error?: string }> {
  const matched =
    (overrides?.profileId ? findModelProfile(settings.models, overrides.profileId) : undefined) ||
    (overrides?.model ? findModelProfile(settings.models, overrides.model) : undefined);

  const apiType = normalizeApiType(overrides?.apiType ?? matched?.apiType ?? settings.apiType);
  const endpoint = normalizeBaseUrl(overrides?.endpoint || matched?.endpoint || settings.endpoint);
  const apiKey = (overrides?.apiKey?.trim() || matched?.apiKey || settings.apiKey || '').trim();
  const model = (overrides?.model?.trim() || matched?.model || matched?.id || settings.model || 'deepseek-chat').trim();

  if (!endpoint) return { ok: false, latencyMs: 0, model, error: '未配置 Endpoint' };
  if (!apiKey) return { ok: false, latencyMs: 0, model, error: '未配置 API Key' };

  const startedAt = Date.now();
  try {
    let url: string;
    let headers: Record<string, string>;
    let bodyObj: Record<string, unknown>;

    if (apiType === 'anthropic') {
      url = anthropicMessagesUrl(endpoint);
      headers = {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      };
      bodyObj = {
        model,
        max_tokens: 64,
        messages: [{ role: 'user', content: [{ type: 'text', text: 'Reply with OK' }] }],
        stream: false,
      };
    } else if (apiType === 'responses') {
      url = responsesApiUrl(endpoint);
      headers = {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      };
      bodyObj = {
        model,
        input: 'Reply with OK',
        max_output_tokens: 64,
        stream: false,
      };
    } else {
      url = chatCompletionsUrl(endpoint);
      headers = {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      };
      bodyObj = {
        model,
        messages: [{ role: 'user', content: 'Reply with OK' }],
        max_tokens: 64,
        stream: false,
      };
    }

    const resp = await fetchImpl(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(bodyObj),
      signal: AbortSignal.timeout(20000),
    });
    const latencyMs = Date.now() - startedAt;
    const text = await resp.text();
    if (!resp.ok) {
      return { ok: false, latencyMs, model, error: `HTTP ${resp.status}: ${text.slice(0, 300)}` };
    }

    let replyPreview = 'OK';
    try {
      const data = JSON.parse(text) as Record<string, any>;
      if (apiType === 'anthropic') {
        const txtBlock = Array.isArray(data?.content)
          ? data.content.find((c: any) => c?.type === 'text' && typeof c.text === 'string')
          : null;
        replyPreview = String(txtBlock?.text || data?.content?.[0]?.thinking || 'OK').trim().slice(0, 80);
      } else if (apiType === 'responses') {
        let extracted = '';
        if (typeof data?.output_text === 'string') extracted = data.output_text;
        else if (Array.isArray(data?.output)) {
          for (const item of data.output) {
            if (item?.type === 'message' && Array.isArray(item.content)) {
              const part = item.content.find((p: any) => typeof p?.text === 'string');
              if (part?.text) {
                extracted = part.text;
                break;
              }
            }
          }
        }
        replyPreview = String(extracted || 'OK').trim().slice(0, 80);
      } else {
        const msg = data?.choices?.[0]?.message;
        replyPreview = String(msg?.content || msg?.reasoning_content || 'OK').trim().slice(0, 80);
      }
    } catch {
      replyPreview = text.slice(0, 80);
    }

    return { ok: true, latencyMs, model, replyPreview: replyPreview || 'OK' };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Date.now() - startedAt,
      model,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function openChatStreamResponse(
  fetchImpl: typeof fetch,
  settings: PluginSettings,
  requestedModel: string,
  body: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<Response> {
  const target = resolveChatEndpoint(settings, requestedModel);
  if (!target.endpoint) {
    throw new Error('插件未配置模型接口地址（Endpoint）');
  }
  if (!target.apiKey) {
    throw new Error('插件未配置 API Key，请点击插件设置填写');
  }

  if (target.apiType === 'anthropic') {
    const url = anthropicMessagesUrl(target.endpoint);
    const payloadBody = buildAnthropicPayload(target.model, body, true);
    return await fetchImpl(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
        'x-api-key': target.apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify(payloadBody),
      signal,
    });
  }

  if (target.apiType === 'responses') {
    const url = responsesApiUrl(target.endpoint);
    const payloadBody = buildResponsesPayload(target.model, body, true);
    let resp = await fetchImpl(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
        Authorization: `Bearer ${target.apiKey}`,
      },
      body: JSON.stringify(payloadBody),
      signal,
    });
    if (!resp.ok && resp.status === 400 && payloadBody.reasoning !== undefined) {
      const errBody = await resp.clone().text().catch(() => '');
      if (/reasoning|unknown|unrecognized|unsupported/i.test(errBody)) {
        const retryBody = { ...payloadBody };
        delete retryBody.reasoning;
        resp = await fetchImpl(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'text/event-stream',
            Authorization: `Bearer ${target.apiKey}`,
          },
          body: JSON.stringify(retryBody),
          signal,
        });
      }
    }
    return resp;
  }

  const payloadBody: Record<string, unknown> = {
    ...body,
    model: target.model,
    stream: true,
  };

  const url = chatCompletionsUrl(target.endpoint);
  let resp = await fetchImpl(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
      Authorization: `Bearer ${target.apiKey}`,
    },
    body: JSON.stringify(payloadBody),
    signal,
  });

  if (!resp.ok && resp.status === 400 && (payloadBody.reasoning_effort !== undefined || payloadBody.stream_options !== undefined)) {
    const errBody = await resp.clone().text().catch(() => '');
    if (/reasoning_effort|stream_options|unknown|unrecognized|unsupported/i.test(errBody)) {
      const retryBody = { ...payloadBody };
      if (/reasoning_effort/i.test(errBody)) delete retryBody.reasoning_effort;
      if (/stream_options/i.test(errBody)) delete retryBody.stream_options;
      if (!/reasoning_effort|stream_options/i.test(errBody)) {
        delete retryBody.reasoning_effort;
      }
      resp = await fetchImpl(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'text/event-stream',
          Authorization: `Bearer ${target.apiKey}`,
        },
        body: JSON.stringify(retryBody),
        signal,
      });
    }
  }

  return resp;
}
