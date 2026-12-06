export type SessionStatus = 'DISCONNECTED' | 'QR' | 'CONNECTING' | 'CONNECTED';

export interface RateLimitConfig {
  delayMinMs: number;
  delayMaxMs: number;
  dailyLimit: number;
}

export interface AiConfigView {
  enabled: boolean;
  provider: 'gemini' | 'openai' | 'ollama';
  model: string;
  baseUrl: string;
  systemPrompt: string;
  handoffMinutes: number;
  temperature: number;
  maxHistoryMessages: number;
  hasApiKey: boolean;
}

export interface SessionItem {
  id: string;
  name: string;
  phoneNumber: string | null;
  status: SessionStatus;
  isOnline: boolean;
  webhookUrl: string | null;
  webhookSecret: string | null;
  rateLimitConfig: RateLimitConfig;
  aiConfig: AiConfigView;
  lastConnectedAt: string | null;
  createdAt: string;
}

export interface MessageItem {
  id: string;
  sessionId: string;
  waMessageId: string | null;
  direction: 'INBOUND' | 'OUTBOUND';
  remoteJid: string;
  pushName: string | null;
  type: 'TEXT' | 'IMAGE' | 'DOCUMENT' | 'AUDIO' | 'VIDEO';
  content: string | null;
  mediaUrl: string | null;
  fileName: string | null;
  status: 'PENDING' | 'QUEUED' | 'SENT' | 'DELIVERED' | 'READ' | 'FAILED';
  errorMessage: string | null;
  createdAt: string;
  session?: { id: string; name: string; phoneNumber: string | null };
}

export interface BroadcastItem {
  id: string;
  sessionId: string;
  name: string;
  template: string;
  mediaUrl: string | null;
  status: 'DRAFT' | 'SCHEDULED' | 'RUNNING' | 'PAUSED' | 'COMPLETED' | 'CANCELED';
  totalCount: number;
  sentCount: number;
  failedCount: number;
  scheduledAt: string | null;
  createdAt: string;
  session?: { id: string; name: string; phoneNumber: string | null };
}

export interface AutoReplyRuleItem {
  id: string;
  sessionId: string;
  name: string;
  triggerType: 'EXACT' | 'CONTAINS' | 'REGEX';
  keyword: string;
  responseText: string;
  mediaUrl: string | null;
  priority: number;
  isActive: boolean;
}

export interface ApiKeyItem {
  id: string;
  name: string;
  keyPrefix: string;
  sessionId: string | null;
  isActive: boolean;
  lastUsedAt: string | null;
  createdAt: string;
  session?: { id: string; name: string; phoneNumber: string | null } | null;
}

export interface WebhookLogItem {
  id: string;
  sessionId: string;
  event: string;
  url: string;
  statusCode: number | null;
  attempts: number;
  errorMessage: string | null;
  createdAt: string;
  session?: { id: string; name: string };
}

export interface OverviewStats {
  sessions: { total: number; connected: number };
  today: { outbound: number; inbound: number; failed: number };
  queues: {
    messages: Record<string, number>;
    webhooks: Record<string, number>;
  };
  dailyVolume: Array<{ date: string; outbound: number; inbound: number }>;
}
