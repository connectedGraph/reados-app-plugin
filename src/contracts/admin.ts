import type { User } from './index';
import type { UsageSummary, UsageRecord, UsageStatus } from './usage';

export type UserRole = 'admin' | 'super_admin' | 'user' | (string & {});

export interface AdminCreateUserInput {
  email: string;
  name: string;
  password: string;
  idempotencyKey: string;
}

export interface AdminCreateUserResult {
  user: User;
  createdAt: string;
  initialCreditNanoCny: string;
  workspaceReady: boolean;
  replayed: boolean;
  [key: string]: unknown;
}

export interface AdminUserUsage {
  id: string;
  user: User;
  summary?: UsageSummary;
  records?: UsageRecord[];
  requestCount?: number;
  succeededCount?: number;
  failedCount?: number;
  inputTokens?: number;
  cachedInputTokens?: number;
  outputTokens?: number;
  reasoningTokens?: number;
  amountNanoCny?: string;
  totalTokens?: number;
  createdAt: string;
  [key: string]: any;
}

export interface AdminUsersQuery {
  page?: number;
  pageSize?: number;
  q?: string;
  role?: string;
  from?: string;
  to?: string;
  model?: string;
  status?: UsageStatus;
  [key: string]: any;
}

export interface AdminUsersPage {
  users: AdminUserUsage[];
  total: number;
  page: number;
  pageSize: number;
  summary: UsageSummary;
  activeUserCount?: number;
  [key: string]: any;
}

export interface AdminUserUsagePage {
  items?: UsageRecord[];
  records: UsageRecord[];
  total: number;
  summary?: UsageSummary;
  page: number;
  pageSize: number;
  user?: User;
  balanceStatus?: string;
  balanceNanoCny?: string;
  [key: string]: any;
}
