import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import type { AiConfig } from '../../types/session.js';
import { decryptText } from '../../utils/crypto.js';
import { redis } from '../redis.js';

export interface ChatTurn {
  role: 'user' | 'assistant';
  content: string;
}

const CONTEXT_TTL_SECONDS = 60 * 60 * 24; // 24 hours

function getContextKey(sessionId: string, remoteJid: string): string {
  return `ai:ctx:${sessionId}:${remoteJid}`;
}

export async function getConversationHistory(
  sessionId: string,
  remoteJid: string,
  maxMessages: number
): Promise<ChatTurn[]> {
  try {
    const raw = await redis.lrange(getContextKey(sessionId, remoteJid), -maxMessages, -1);
    return raw
      .map((item) => {
        try {
          return JSON.parse(item) as ChatTurn;
        } catch {
          return null;
        }
      })
      .filter((item): item is ChatTurn => item !== null);
  } catch {
    return [];
  }
}

export async function appendConversationTurn(
  sessionId: string,
  remoteJid: string,
  turn: ChatTurn,
  maxMessages: number
): Promise<void> {
  const key = getContextKey(sessionId, remoteJid);
  try {
    await redis
      .multi()
      .rpush(key, JSON.stringify(turn))
      .ltrim(key, -maxMessages, -1)
      .expire(key, CONTEXT_TTL_SECONDS)
      .exec();
  } catch (err) {
    logger.warn({ err, sessionId, remoteJid }, 'Failed to save AI conversation turn');
  }
}

function resolveApiKey(config: AiConfig): string {
  if (config.apiKeyEncrypted) {
    try {
      return decryptText(config.apiKeyEncrypted);
    } catch {
      // Fallback to env if decryption fails
    }
  }
  if (config.provider === 'gemini') return env.GEMINI_API_KEY;
  if (config.provider === 'openai') return env.OPENAI_API_KEY;
  return '';
}

async function callGemini(
  config: AiConfig,
  apiKey: string,
  history: ChatTurn[],
  userMessage: string
): Promise<string> {
  if (!apiKey) {
    throw new Error('Gemini API key is not configured');
  }

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    config.model || 'gemini-2.0-flash'
  )}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const contents = [
    ...history.map((turn) => ({
      role: turn.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: turn.content }],
    })),
    { role: 'user', parts: [{ text: userMessage }] },
  ];

  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      systemInstruction: {
        parts: [{ text: config.systemPrompt }],
      },
      contents,
      generationConfig: {
        temperature: config.temperature ?? 0.7,
      },
    }),
    signal: AbortSignal.timeout(30000),
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`Gemini API error (${response.status}): ${errText.slice(0, 300)}`);
  }

  const json = (await response.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  };
  const reply = json.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
  if (!reply) {
    throw new Error('Gemini returned an empty response');
  }
  return reply;
}

async function callOpenAI(
  config: AiConfig,
  apiKey: string,
  history: ChatTurn[],
  userMessage: string
): Promise<string> {
  if (!apiKey) {
    throw new Error('OpenAI API key is not configured');
  }

  const baseUrl = (config.baseUrl || 'https://api.openai.com/v1').replace(/\/+$/, '');
  const response = await fetch(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: config.model || 'gpt-4o-mini',
      temperature: config.temperature ?? 0.7,
      messages: [
        { role: 'system', content: config.systemPrompt },
        ...history,
        { role: 'user', content: userMessage },
      ],
    }),
    signal: AbortSignal.timeout(30000),
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`OpenAI API error (${response.status}): ${errText.slice(0, 300)}`);
  }

  const json = (await response.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const reply = json.choices?.[0]?.message?.content?.trim();
  if (!reply) {
    throw new Error('OpenAI returned an empty response');
  }
  return reply;
}

async function callOllama(
  config: AiConfig,
  history: ChatTurn[],
  userMessage: string
): Promise<string> {
  const baseUrl = (config.baseUrl || env.OLLAMA_BASE_URL || 'http://localhost:11434').replace(
    /\/+$/,
    ''
  );
  const response = await fetch(`${baseUrl}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: config.model || 'llama3.2',
      stream: false,
      options: { temperature: config.temperature ?? 0.7 },
      messages: [
        { role: 'system', content: config.systemPrompt },
        ...history,
        { role: 'user', content: userMessage },
      ],
    }),
    signal: AbortSignal.timeout(45000),
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`Ollama API error (${response.status}): ${errText.slice(0, 300)}`);
  }

  const json = (await response.json()) as {
    message?: { content?: string };
  };
  const reply = json.message?.content?.trim();
  if (!reply) {
    throw new Error('Ollama returned an empty response');
  }
  return reply;
}

export async function generateAiReply(
  sessionId: string,
  remoteJid: string,
  userMessage: string,
  config: AiConfig
): Promise<string> {
  const maxHistory = config.maxHistoryMessages ?? 10;
  const history = await getConversationHistory(sessionId, remoteJid, maxHistory);
  const apiKey = resolveApiKey(config);

  let reply: string;
  if (config.provider === 'gemini') {
    reply = await callGemini(config, apiKey, history, userMessage);
  } else if (config.provider === 'openai') {
    reply = await callOpenAI(config, apiKey, history, userMessage);
  } else {
    reply = await callOllama(config, history, userMessage);
  }

  await appendConversationTurn(
    sessionId,
    remoteJid,
    { role: 'user', content: userMessage },
    maxHistory
  );
  await appendConversationTurn(
    sessionId,
    remoteJid,
    { role: 'assistant', content: reply },
    maxHistory
  );

  return reply;
}
