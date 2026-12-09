import type { ComputeResourceTier } from './compute-resources.ts';

export type CommercialPlatform = 'web' | 'windows';

export interface CommercialSubscriptionPlan {
  id: string;
  name: string;
  priceCny: string;
  creditCny: string;
  storageLabel: string;
  storageLimitBytes: number;
  durationDays: number;
  computeTier: Exclude<ComputeResourceTier, 'free'>;
  enabled?: boolean;
  [key: string]: unknown;
}

export interface CommercialFeature {
  id: string;
  title: string;
  platforms: CommercialPlatform[];
  planIds: string[];
  defaultEnabled: boolean;
  [key: string]: unknown;
}

export interface CommercialWindowsProduct {
  productId: 'windows-perpetual';
  priceCny: '398';
  creditCny: '0';
  maxDevices: 3;
  includesFutureFeatures: true;
  productUrl?: string | null;
  [key: string]: unknown;
}

export interface CommercialCatalog {
  revision: number;
  subscriptionPlans: CommercialSubscriptionPlan[];
  features: CommercialFeature[];
  windows: CommercialWindowsProduct;
  [key: string]: unknown;
}
