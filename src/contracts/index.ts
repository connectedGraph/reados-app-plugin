import type {ModelBrand} from './model-presentation.ts';
export * from './model-presentation.ts';
export * from './desktop.ts';
export * from './visualize.ts';
export * from './usage.ts';
export * from './library.ts';
export * from './memory.ts';
export * from './admin.ts';
export * from './admin-inspection.ts';
export * from './workspace-quota.ts';
export * from './compute-resources.ts';
export * from './platform-models.ts';
export * from './user-prompt.ts';
export * from './pdf-outline-prompt.ts';
export * from './attachments.ts';
export * from './pdf-extract.ts';
export * from './image-generation.ts';
export * from './capacity-retry.ts';
export * from './turn-terminal.ts';
export * from './pdf-outline.ts';
export * from './website-accounts.ts';
export * from './courses.ts';
export * from './office-viewer.ts';
export * from './file-preview.ts';
export * from './office-viewer.ts';
export * from './file-preview.ts';
export * from './office-viewer.ts';
export * from './file-preview.ts';
export * from './video-references.ts';
export * from './web-citations.ts';
export * from './conversation-details.ts';
export * from './quick-chat.ts';
export * from './markdown-selection-annotations.ts';
export * from './async-agent-message.ts';
export type FileKind = 'pdf' | 'text' | 'video' | 'image' | 'other';
export interface User { id: string; email: string; name: string; role?: import('./admin.ts').UserRole }
export interface WorkspaceStorageUsage { usedBytes:number; limitBytes:number; availableBytes:number; usedInodes:number; limitInodes:number; measuredAt:string }
export interface FileRecord { /** Application-owned chat original, outside the library catalog. */ storage?:'chat_attachment'|'course'; id: string; name: string; mimeType: string; size: number; kind: FileKind; createdAt: string; updatedAt: string; relativePath: string; contentRevision: string; sandboxPath: string; parentId?: string | null; /** Server-verified prior canonical paths for this exact content revision. Never inferred from a filename or path UUID. */ referencePaths?: string[] }
export const CONVERSATIONS_DIRECTORY = '/Conversations' as const;
export type LibraryDirectoryPath = '/' | typeof CONVERSATIONS_DIRECTORY;
/** Creation intent persisted by the server; legacy records without it remain unclassified. */
export type ConversationForkKind = 'fork' | 'side-chat';
export interface ThreadRecord {
  /** Read-only catalog projection from accepted selection-chat evidence. */
  quickChat?: import('./conversation-details.ts').QuickChatSummary;
  /** Recorded conversation activity, independent of metadata edits. */
  lastConversationAt?: string;
}
// Missing directoryPath on a legacy thread means the library root. This is a catalog path, not a sandbox file path.
export interface ThreadRecord { id: string; title: string; /** Server-authored explicit title; automatic naming must preserve it. */ titleCustomized?: boolean; /** Durable first accepted turn claim; failed background generation is not retried. */ titleGenerationAttempted?: boolean; /** Background title generation already succeeded for this thread. */ titleGenerated?: boolean; createdAt: string; updatedAt: string; codexThreadId?: string; /** Server-verified direct source Web conversation of an upstream fork. */ forkedFromThreadId?: string; /** Verified creation intent; absent on historical forks without authoritative type metadata. */ forkKind?: ConversationForkKind; /** Server-verified inherited turn boundaries for the original derived-conversation notice. */ forkNotices?: {turnId:string}[]; status?: string; verbosity?: 'low'|'medium'|'high'; memoryMode?: import('./memory.ts').ThreadMemoryMode; /** Last confirmed platform model and native policy. No provider credentials. */ model?: string; /** Current picker selection, independent of the last native request. */ modelSelection?: string; modelPolicyKey?: string; directoryPath?: LibraryDirectoryPath; /** Bounded display text from recent saved conversation turns; omitted when empty. */ preview?: string }
export interface ReaderPosition { pageNumber?: number; pageLabel?: string; time?: number; selection?: string; duration?: number; metadata?: {hasBookPageLabelConfiguration:boolean;hasClickableOutline:boolean;hasKnowledgeMap:boolean}; visualizations?:import('./visualize.ts').ReaderVisualizationState[] }
export interface WorkspaceContentItem { tabId:string; fileId?:string; artifactPath?:string; kind:string; position?:ReaderPosition; lastKnownPosition?:ReaderPosition; sandboxPath?:string; name?:string }
export interface WorkspaceChatItem { tabId:string; threadId:string }
export interface WorkspaceSnapshot { version:1; content:{focused:WorkspaceContentItem|null;visible:WorkspaceContentItem[];open_but_not_visible:WorkspaceContentItem[]};chat:{current:WorkspaceChatItem|null;focused:WorkspaceChatItem|null;visible:WorkspaceChatItem[];open_but_not_visible:WorkspaceChatItem[]} }
export interface ReaderContext extends ReaderPosition { fileId?: string; workspace?:WorkspaceSnapshot }
/** User-selected response context. Sources are resolved against the owned transcript by the API. */
export interface ResponseAnnotation {id?:string;sourceThreadId:string;sourceMessageId:string;selectedText:string;sourceRanges?:Array<{start:number;end:number}>;renderedSelectionContext?:import('./quick-chat.ts').RenderedSelectionContext;groupId?:string;comment?:string}
export interface CitationTarget { fileId?: string; /** Exact source bytes required by durable lecture references. */ contentRevision?: string; folderId?: string; path?: string; pageLabel?: string; pageNumber?: number; pageLocations?: string[]; lineStart?: number; lineEnd?: number; start?: number; end?: number; timeLocations?: Array<{start:number;end?:number}>; imagePath?: string; imageGenerationReceiptId?: string; imageGenerationOutputId?: string }
export interface CodexItem { id: string; type: string; [key: string]: unknown }
export interface ChatMessage { id: string; role: 'user'|'assistant'|'system'; text: string; status?: 'streaming'|'complete'|'error'; items?: CodexItem[]; attachments?: import('./attachments.ts').AcceptedConversationAttachment[]; submissionId?: string; readexWebMarkdownAnnotations?: import('./markdown-selection-annotations.ts').AcceptedMarkdownSelectionAnnotation[]; createdAt?: string; [key:string]: unknown }
export interface CodexNotification { method: string; params: Record<string, unknown> }
export interface GoalState { objective: string; status: string; tokenBudget?: number|null; tokensUsed?: number; timeUsedSeconds?: number; [key:string]:unknown }
export interface ModelInfo {
  id: string; name?: string; description?: string; brand?: ModelBrand;
  /** Server policy derived from the configured upstream model identity. */
  subscriptionRequired?: boolean;
  /** Current authenticated account entitlement; not a provider availability signal. */
  available?: boolean;
  accessReason?: 'subscription_required';
  [key:string]:unknown;
}
export interface PDFPageLabelRule { start: number; end: number; style: 'decimal'|'roman_lower'|'roman_upper'|'custom'; bookStart?: number|string; labels?: string[] }
export interface OutlineEntry { id: string; title: string; level: number; pageNumber: number; pageLabel?: string }
export interface KnowledgeNode { id: string; title: string; pages: string; parentId?: string|null; outlineEntryId?: string|null; answers?: Array<{id:string;title:string;text?:string;path?:string}> }
export interface KnowledgeMap { id: string; title: string; nodes: KnowledgeNode[] }
export interface PDFStructure { pageCount: number; labels: Array<{pageNumber:number;label:string}>; rules: PDFPageLabelRule[]; outline: OutlineEntry[]; maps: KnowledgeMap[]; selectedMapId?: string|null }
export * from './balance.ts';
export * from './auth.ts';
export * from './pdf-ink.ts';
export * from './feedback.ts';
export * from './text-document.ts';
export * from './image-command.ts';
export * from './input-preparation.ts';
export * from './pdf-source-storage.ts';
