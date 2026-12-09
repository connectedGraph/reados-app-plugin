/**
 * 反馈中心契约（对应线上 /feedback 与 /admin/feedback）。
 *
 * 纯类型，bundle 里被 tree-shake 掉；字段按 components/FeedbackCenter.tsx、
 * components/AdminFeedback.tsx、feedback-api.ts、feedback.ts 的实际用法反推。
 * 保留 index signature：服务端多给字段时不会让二次开发报类型错。
 */

export type FeedbackType = 'bug' | 'feature';
export type FeedbackStatus = 'pending' | 'planned' | 'in_progress' | 'completed' | 'declined' | 'duplicate';
export type FeedbackPriority = 'low' | 'normal' | 'high' | 'urgent';
export type FeedbackVisibility = 'public' | 'private';

export interface FeedbackAuthor { id: string; name?: string; email?: string; role?: string; [key: string]: unknown }

export interface FeedbackAttachment {
  id: string; name: string; mimeType: string; size: number; createdAt: string; url?: string;
  [key: string]: unknown;
}

export interface FeedbackComment { id: string; body: string; author: FeedbackAuthor; createdAt: string; [key: string]: unknown }

/** 一条反馈的进展记录（状态变更、合并、支持等）。 */
export interface FeedbackActivity { id: string; kind: string; message?: string; author?: FeedbackAuthor; createdAt: string; [key: string]: unknown }

export interface FeedbackIssue {
  id: string;
  /** 面向用户的编号，界面显示为 #number。 */
  number: number;
  title: string;
  body: string;
  type: FeedbackType;
  status: FeedbackStatus;
  priority: FeedbackPriority;
  visibility: FeedbackVisibility;
  author: FeedbackAuthor;
  supportCount: number;
  commentCount: number;
  attachmentCount?: number;
  attachments: FeedbackAttachment[];
  labels: string[];
  hidden: boolean;
  /** 乐观并发控制：管理端提交时必须回传，服务端据此判冲突。 */
  revision: number;
  createdAt: string;
  updatedAt: string;
  supported?: boolean;
  following?: boolean;
  /** 已归入另一条反馈时的目标（编号 + 标题），用于展示跳转链接。 */
  mergedInto?: { id: string; number: number; title: string } | null;
  [key: string]: unknown;
}

export interface FeedbackDetail { issue: FeedbackIssue; comments: FeedbackComment[]; activities: FeedbackActivity[]; [key: string]: unknown }

export interface FeedbackQuery {
  page?: number;
  pageSize?: number;
  /** 关键词搜索（界面参数名是 q，不是 search）。 */
  q?: string;
  type?: FeedbackType;
  status?: FeedbackStatus;
  priority?: FeedbackPriority;
  visibility?: FeedbackVisibility;
  label?: string;
  view?: 'all' | 'mine' | string;
  sort?: 'newest' | 'oldest' | 'supporters' | 'updated' | string;
  includeHidden?: boolean;
  authorId?: string;
  [key: string]: string | number | boolean | undefined;
}

export interface FeedbackPage { issues: FeedbackIssue[]; total: number; page: number; pageSize: number; [key: string]: unknown }

export interface FeedbackSummary {
  byType: Record<FeedbackType, number>;
  byStatus: Record<FeedbackStatus, number>;
  topIssues: FeedbackIssue[];
  total: number;
  [key: string]: unknown;
}

export interface FeedbackNotification {
  id: string; issueId: string; issueNumber: number; issueTitle: string; message: string;
  user?: FeedbackAuthor; readAt: string | null; createdAt: string;
  [key: string]: unknown;
}

export interface FeedbackNotifications {
  notifications: FeedbackNotification[];
  unreadCount: number;
  page: number;
  pageSize: number;
  total: number;
  [key: string]: unknown;
}

export interface FeedbackCreate { title: string; body: string; type: FeedbackType; visibility: FeedbackVisibility; requestId: string; [key: string]: unknown }

export interface FeedbackEdit { title?: string; body?: string; type?: FeedbackType; visibility?: FeedbackVisibility; revision?: number; [key: string]: unknown }

export interface FeedbackMerge { revision: number; targetId: string; targetRevision: number; note?: string }

export interface FeedbackAdminUpdate {
  revision: number;
  type?: FeedbackType;
  /** duplicate 不能由管理端直接设置，只能通过 merge 产生。 */
  status?: Exclude<FeedbackStatus, 'duplicate'>;
  priority?: FeedbackPriority;
  labels?: string[];
  hidden?: boolean;
  note?: string;
}
