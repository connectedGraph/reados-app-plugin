import type {
  ChatMessage,
  CodexItem,
  ModelReasoningEffort,
  ThreadRecord,
} from '../contracts/index.ts';

export type ReasoningEffort = ModelReasoningEffort;
export type ServiceTier = 'fast' | 'flex' | 'default' | (string & {});

export interface ThreadGoal {
  objective: string;
  status: string;
  tokenBudget?: number | null;
  tokensUsed?: number;
  timeUsedSeconds?: number;
  [key: string]: unknown;
}

export interface ThreadStatus {
  type: 'idle' | 'active' | 'notLoaded' | 'systemError';
  activeFlags?: string[];
  [key: string]: unknown;
}

export interface AgentTurn {
  id: string;
  status: 'inProgress' | 'completed' | 'interrupted' | 'failed';
  error: string | null;
  items: CodexItem[];
  messages: ChatMessage[];
}

export interface ThreadDetail {
  thread: ThreadRecord;
  turns: AgentTurn[];
  goal: ThreadGoal | null;
  status: ThreadStatus;
  cwd: string;
  lastTurnDurationMs: number | null;
  model?: string;
  modelSelection?: string;
  effort?: ReasoningEffort | null;
  serviceTier?: ServiceTier | null;
  fastMode?: boolean;
  isAutoGeneratingName?: boolean;
}

export interface DesktopEntitlementsResponse {
  catalogRevision: number;
  license: unknown;
  devices: unknown[];
  maxDevices: number;
  desktop: {
    deviceActivated: boolean;
    allLocalFeatures: boolean;
    byok: boolean;
    features: Record<string, boolean>;
  };
  web: {
    features: Record<string, boolean>;
  };
  platformModels: {
    subscriberAccess: boolean;
  };
  subscription: Record<string, unknown>;
}
