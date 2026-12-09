import type { ResponseAnnotation } from './index.ts';

/** Visible text captured with the actual selection, independent of Markdown/DIL coordinates. */
export interface RenderedSelectionContext {
  text: string;
  ranges: Array<{ startUTF16Offset: number; utf16Length: number }>;
}
export const RENDERED_SELECTION_MAX_UTF16 = 8_192;
export const RENDERED_SELECTION_MAX_RANGES = 64;

/** Reject malformed coordinates; never trim the text that the offsets address. */
export function parseRenderedSelectionContext(value: unknown): RenderedSelectionContext | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const input = value as Record<string, unknown>;
  if (Object.keys(input).some(key => key !== 'text' && key !== 'ranges')
    || typeof input.text !== 'string' || !input.text.length || input.text.length > RENDERED_SELECTION_MAX_UTF16
    || !Array.isArray(input.ranges) || !input.ranges.length || input.ranges.length > RENDERED_SELECTION_MAX_RANGES) return undefined;
  const text = input.text, ranges: RenderedSelectionContext['ranges'] = [];
  const splitsPair = (offset: number) => offset > 0 && offset < text.length
    && text.charCodeAt(offset - 1) >= 0xD800 && text.charCodeAt(offset - 1) <= 0xDBFF
    && text.charCodeAt(offset) >= 0xDC00 && text.charCodeAt(offset) <= 0xDFFF;
  let previousEnd = 0;
  for (const item of input.ranges) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return undefined;
    const range = item as Record<string, unknown>, start = range.startUTF16Offset, length = range.utf16Length;
    if (Object.keys(range).some(key => key !== 'startUTF16Offset' && key !== 'utf16Length')
      || typeof start !== 'number' || !Number.isSafeInteger(start) || start < previousEnd
      || typeof length !== 'number' || !Number.isSafeInteger(length) || length <= 0
      || start > text.length || length > text.length - start || splitsPair(start) || splitsPair(start + length)) return undefined;
    ranges.push({ startUTF16Offset: start, utf16Length: length }); previousEnd = start + length;
  }
  return { text, ranges };
}

export type QuickChatSource =
  | { kind: 'conversation'; annotation: ResponseAnnotation; additionalAnnotations?: ResponseAnnotation[] }
  | { kind: 'markdown'; fileId: string; contentRevision: string; selectedText: string;
      sourceRanges?: Array<{ start: number; end: number }>; renderedSelectionContext?: RenderedSelectionContext };

/** Captures a source without submitting the first model turn. Retries reuse requestId. */
export interface QuickChatOpenRequest { requestId: string; source: QuickChatSource; model?: string }
