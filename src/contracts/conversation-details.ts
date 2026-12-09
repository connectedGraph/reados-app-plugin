export interface QuickChatSummary {
  mode?: 'quick' | 'detail' | string;
  sourceKind?: 'conversation' | 'markdown' | string;
  parentThreadId?: string;
  sourceThreadId?: string;
  sourceMessageId?: string;
  sourceFileId?: string;
  selectionPreview?: string;
  selectedText?: string;
  prompt?: string;
  [key: string]: unknown;
}

export interface ConversationSourceInfo {
  threadId: string;
  title: string;
  available: boolean;
  [key: string]: unknown;
}

export interface ConversationSourceFileInfo {
  fileId?: string;
  path?: string;
  contentRevision?: string;
  title: string;
  available: boolean;
  [key: string]: unknown;
}

export interface ConversationDetails {
  threadId: string;
  createdAt: string;
  lastConversationAt?: string | null;
  source?: ConversationSourceInfo | null;
  sourceFile?: ConversationSourceFileInfo | null;
  quickChat?: QuickChatSummary | null;
  preview?: string | null;
  [key: string]: unknown;
}
