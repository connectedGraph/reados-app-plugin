export type ThreadMemoryMode = 'read_only' | 'read_write' | 'disabled' | (string & {});

export interface ThreadMemoryState {
  mode: ThreadMemoryMode;
  [key: string]: any;
}

export interface MemoryFile {
  id?: string;
  name?: string;
  content: string;
  [key: string]: any;
}

export interface MemorySnapshot {
  enabled: boolean;
  useMemories: boolean;
  generateMemories: boolean;
  files: MemoryFile[];
  [key: string]: any;
}

export interface EnhancedMemoryRecord {
  conversationId: string;
  title?: string;
  summaryMarkdown: string;
  lastUpdatedAt: string;
  turnCount: number;
  [key: string]: unknown;
}

export interface EnhancedMemorySnapshot {
  enabled: boolean;
  pending?: number;
  records: EnhancedMemoryRecord[];
  [key: string]: unknown;
}
