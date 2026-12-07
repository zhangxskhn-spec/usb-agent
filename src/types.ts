export type PermissionMode = 'manual' | 'auto' | 'allow_all';

export interface ModelInfo {
  id: string;
  label: string;
  provider: 'deepseek' | 'mimo';
  supportsVision: boolean;
  thinkingBudget: number;
  maxTokens: number;
  badge: string;
  description: string;
}

export interface PublicConfig {
  deepseekKeySet: boolean;
  deepseekKeyMask: string;
  deepseekBaseUrl: string;
  mimoKeySet: boolean;
  mimoKeyMask: string;
  mimoBaseUrl: string;
  defaultModel: string;
  defaultPermissionMode: PermissionMode;
  autoFallbackToMimo: boolean;
  enableThinking: boolean;
  privacyModeDefault: boolean;
  models: ModelInfo[];
  legacyKeysAvailable: boolean;
  hostName: string;
  osRelease?: string;
  totalMemGb?: number;
  usbRoot: string;
  workspaceDir: string;
}

export interface SessionMeta {
  id: string;
  title: string;
  titleLocked: boolean;
  createdAt: number;
  updatedAt: number;
  hostName: string;
  cwd: string;
  model: string;
  permissionMode: PermissionMode;
  messageCount: number;
  snippet?: string;
}

export interface CwdInfo {
  path: string;
  originalPath?: string;
  isWorkspace: boolean;
  exists: boolean;
  label: string;
}

export interface ImageAttachment {
  name: string;
  mediaType: string;
  base64: string;
}

export interface DiffRow {
  kind: 'context' | 'add' | 'remove';
  text: string;
}

export interface DiffInfo {
  filePath: string;
  rows: DiffRow[];
  added: number;
  removed: number;
}

export interface RiskInfo {
  level: 'safe' | 'normal' | 'high';
  reason: string;
  isSafeReadOnly?: boolean;
}

export interface TurnStep {
  id: string;
  type: 'thinking' | 'tool' | 'notice';
  text?: string;
  name?: string;
  label?: string;
  category?: 'read' | 'write' | 'command';
  input?: Record<string, unknown>;
  output?: string;
  summary?: string;
  diff?: DiffInfo | null;
  risk?: RiskInfo;
  status: 'running' | 'waiting_approval' | 'done' | 'failed' | 'denied' | 'stopped';
  startedAt?: number;
  durationMs?: number;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  images?: ImageAttachment[];
  model?: string;
  steps?: TurnStep[];
  status?: 'running' | 'done' | 'failed' | 'stopped';
  error?: string;
  createdAt: number;
  durationMs?: number;
  usage?: { inputTokens: number; outputTokens: number };
}

export interface SessionDetail extends SessionMeta {
  messages: ChatMessage[];
  cwdInfo?: CwdInfo;
}

export interface PendingApproval {
  runId: string;
  approvalId: string;
  stepId: string;
  toolName: string;
  label: string;
  input: Record<string, unknown>;
  risk: RiskInfo;
}

export interface FsBrowseData {
  currentPath: string;
  realPath?: string;
  parentPath: string | null;
  quickLinks: Array<{ label: string; path: string; kind: string }>;
  drives: Array<{ drive: string; path: string; label: string; freeGb: number }>;
  entries: Array<{ name: string; path: string; isDirectory: boolean; freeGb?: number }>;
}

export interface BalanceWallet {
  currency: string;
  total: string;
  granted: string;
  toppedUp: string;
  frozen?: string;
  creditAvailable?: string;
}

export interface BalanceSnapshot {
  ok: boolean;
  provider?: 'deepseek' | 'mimo';
  now: number;
  balance: {
    status: 'ready' | 'unconfigured' | 'failed';
    fetchedAt: number | null;
    isAvailable: boolean | null;
    wallets: BalanceWallet[];
    error: string | null;
  };
  pricing: {
    state: 'peak' | 'off-peak' | 'standard';
    nextSwitchAt: number | null;
    nextState: 'peak' | 'off-peak' | 'standard' | null;
    utcDate: string;
    isWeekend: boolean;
    holiday: string | null;
    reason:
      | 'holiday'
      | 'weekend'
      | 'peak-window'
      | 'off-peak-window'
      | 'mimo-discount-window'
      | 'mimo-standard-window';
  };
  cost: {
    status: string;
    currency: string;
    total: number;
    attempts: number;
    tokens: { input: number; output: number };
    peakAttempts: number;
    offPeakAttempts: number;
    peakCost: number;
    offPeakCost: number;
    excludedAttempts: number;
    models: Array<{ model: string; attempts: number; cost: number; input: number; output: number }>;
  } | null;
  holidayData?: { status: 'ready' | 'partial' | 'unavailable' | 'not-applicable' };
}
