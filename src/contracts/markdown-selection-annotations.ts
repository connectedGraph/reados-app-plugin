import type { RenderedSelectionContext } from './quick-chat.ts';

export const MAX_TURN_ANNOTATIONS = 20;
export const MAX_ANNOTATION_SELECTED_UTF16 = 32_000;
export const MAX_TURN_ANNOTATION_SELECTED_UTF16 = 128_000;
export const MAX_TURN_ANNOTATION_COMMENTS_UTF16 = 64_000;

/** Browser capture. Its file revision and any Markdown offsets are verified by the API. */
export interface MarkdownSelectionAnnotation {
  id: string;
  groupId?: string;
  fileId: string;
  contentRevision: string;
  selectedText: string;
  comment?: string;
  sourceRanges?: Array<{ start: number; end: number }>;
  /** Exact original Markdown from the start of the first range to the end of the last.
   * Sent only as a witness for the range; the server reads its own source bytes. */
  sourceMarkdown?: string;
  renderedSelectionContext?: RenderedSelectionContext;
}

/** Immutable metadata accepted for a turn; file name/path and line locations are server-resolved. */
export interface AcceptedMarkdownSelectionAnnotation extends Omit<MarkdownSelectionAnnotation, 'sourceMarkdown'> {
  name: string;
  path: string;
  lineStart?: number;
  lineEnd?: number;
}
