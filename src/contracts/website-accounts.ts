/**
 * 第三方站点账号绑定（B 站 / YouTube 登录态），对应 /api/website-accounts。
 * 纯类型；形状按 website-accounts-api.ts 与 components/WebsiteAccounts.tsx 的用法反推。
 */
export type WebsiteAccountSite = 'bilibili' | 'youtube';

export interface WebsiteAccount {
  site: WebsiteAccountSite;
  /** 站点上显示的名字；未连接时为 null。 */
  accountName: string | null;
  status: 'connected' | 'expired' | 'disconnected';
  /** 最近一次登录态校验时间。 */
  verifiedAt: string | null;
  [key: string]: unknown;
}

export interface WebsiteAccountsResponse { accounts: WebsiteAccount[] }
export interface WebsiteAccountResponse { account: WebsiteAccount }

/**
 * B 站扫码登录会话；url 是二维码内容，id 用于轮询。
 * 轮询到 connected 时服务端一并返回绑定好的账号，前端据此直接更新列表。
 */
export interface WebsiteAccountQrSession {
  id: string;
  site: 'bilibili';
  url: string;
  status: 'pending' | 'scanned' | 'confirmed' | 'connected' | 'expired' | 'cancelled';
  expiresAt: string;
  account?: WebsiteAccount;
  [key: string]: unknown;
}
