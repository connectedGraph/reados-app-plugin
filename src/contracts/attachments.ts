import type { FileKind } from './index.ts';
import type { ReadexPromptPDFOutlineContext } from './pdf-outline-prompt.ts';

/** Per-draft instance identity prevents a successful send consuming a later re-add. */
export interface ConversationAttachment {
  id: string;
  kind: 'file' | 'folder' | 'pdf_outline_context';
  resourceId: string;
  /** Required only for a virtual PDF outline attachment; resolved by the server. */
  outlineEntryId?: string;
}

/** Server-resolved, immutable snapshot of an attachment accepted for one turn. */
export interface AcceptedConversationAttachment extends ConversationAttachment {
  name: string;
  sandboxPath?: string;
  mimeType?: string;
  fileKind?: FileKind;
  size?: number;
  contentRevision?: string;
  pdfOutlineContext?: ReadexPromptPDFOutlineContext;
}

/** Display metadata is separate from the complete native model input. */
export interface ConversationInputPresentation {
  submissionId: string;
  userPrompt: string;
  attachments: AcceptedConversationAttachment[];
  /** Server receipt for complete native text input, including user annotations.
   * Display restoration also requires the exact native thread/turn/item join. */
  nativeInputSha256?: string;
}

export const LIBRARY_ROOT = '/workspace/library' as const;
export const MAX_CONVERSATION_ATTACHMENTS = 20;
