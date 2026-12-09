import type { ModelBrand } from './model-presentation.ts';

/** Platform policy; membership never implies that a provider successfully served a model. */
export const ALLOWED_MODEL_IDS = ['gpt-5.6-sol', 'gpt-6-astra', 'gpt-6.1-sol'] as const;
export type AllowedModelId = typeof ALLOWED_MODEL_IDS[number] | (string & {});
export const DEFAULT_MODEL_ID: AllowedModelId = 'gpt-6.1-sol';
export function isAllowedModelId(value: unknown): value is AllowedModelId {
  return typeof value === 'string' && (ALLOWED_MODEL_IDS as readonly string[]).includes(value);
}

export type UsageStatus = 'running' | 'succeeded' | 'failed' | 'cancelled' | 'interrupted';
export type UsageRoute = '/v1/responses' | '/v1/responses/compact' | '/v1/chat/completions' | (string & {});
export type UsagePricingStatus = 'calculated' | 'estimated' | 'pending' | 'unavailable';

export interface UsageModelIdentity {
  displayName?: string;
  configurationId?: string;
  revision?: string;
  upstreamModel?: string;
  brand?: ModelBrand;
  purpose?: string;
  [key: string]: unknown;
}

export interface UsageCostBreakdown {
  uncachedInputTokens: number;
  cachedInputTokens: number;
  cacheWriteInputTokens?: number;
  outputTokens: number;
  inputAmountNanoCny: string;
  cachedInputAmountNanoCny: string;
  cacheWriteInputAmountNanoCny?: string;
  outputAmountNanoCny: string;
  imagePriceNanoCny?: string | null;
  imageAmountNanoCny?: string | null;
  [key: string]: unknown;
}

export interface UsageRecord {
  id: string;
  startedAt: string;
  completedAt: string | null;
  model: AllowedModelId;
  reportedModel: string | null;
  modelIdentity?: UsageModelIdentity | null;
  modelRevision?: string | null;
  parentRequestId?: string | null;
  billingUnit?: 'tokens' | 'image' | (string & {});
  imageCount?: number | null;
  route: UsageRoute;
  streaming: boolean;
  status: UsageStatus;
  httpStatus: number | null;
  upstreamRequestId: string | null;
  durationMs: number | null;
  firstContentLatencyMs: number | null;
  inputTokens: number | null;
  outputTokens: number | null;
  cachedInputTokens: number | null;
  cacheWriteInputTokens: number | null;
  reasoningTokens: number | null;
  totalTokens: number | null;
  usageStatus: 'available' | 'partial' | 'unknown';
  amount: number | null;
  amountNanoCny: string | null;
  currency: 'CNY';
  pricingStatus: UsagePricingStatus;
  pricing: ModelPricing | null;
  costBreakdown: UsageCostBreakdown | null;
  errorCode: string | null;
  billingStatus?: 'not_billed' | 'pending' | 'debited' | 'unpriced';
  chargedAmountNanoCny?: string | null;
  [key: string]: unknown;
}

export interface UsageSummary {
  requestCount: number;
  succeededCount: number;
  failedCount: number;
  cancelledCount: number;
  runningCount: number;
  interruptedCount: number;
  unknownUsageCount: number;
  partialUsageCount: number;
  inputTokens: number | null;
  outputTokens: number | null;
  cachedInputTokens: number | null;
  cacheWriteInputTokens: number | null;
  reasoningTokens: number | null;
  totalTokens: number | null;
  imageCount?: number | null;
  amount: number | null;
  amountNanoCny: string | null;
  currency: 'CNY';
  pricingStatus: 'calculated' | 'estimated' | 'partial' | 'unavailable';
  pricedRequestCount: number;
  estimatedRequestCount: number;
  unpricedRequestCount: number;
  [key: string]: unknown;
}

export interface UsagePage {
  records: UsageRecord[];
  page: number;
  pageSize: number;
  total: number;
  summary: UsageSummary;
}

export interface UsageQuery {
  model?: string;
  status?: UsageStatus;
  from?: string;
  to?: string;
  page?: number;
  pageSize?: number;
}

export interface ModelPricing {
  model: AllowedModelId;
  version: string;
  inputPerMillion: number;
  cachedInputPerMillion: number;
  cacheWriteInputPerMillion: number;
  cacheWritePolicy: 'included_in_input' | 'separate';
  outputPerMillion: number;
  imagePriceNanoCny?: string | null;
  currency: 'CNY';
  status: 'active';
  [key: string]: unknown;
}

export interface UsagePricing {
  models: ModelPricing[];
  updatedAt: string;
  modelIds?: string[];
  modelDisplayNames?: Record<string, string>;
  modelBrands?: Record<string, ModelBrand>;
  modelPurposes?: Record<string, string>;
  [key: string]: unknown;
}
