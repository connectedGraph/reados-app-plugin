import type { ChatMessage, CodexNotification, ThreadRecord, User } from './index.ts';

export interface AdminInspectionSession {
  id: string;
  user: User;
  expiresAt: string;
  createdAt?: string;
  [key: string]: unknown;
}

export interface AdminInspectionThread {
  thread: ThreadRecord;
  messages: ChatMessage[];
  events: CodexNotification[];
  [key: string]: unknown;
}
