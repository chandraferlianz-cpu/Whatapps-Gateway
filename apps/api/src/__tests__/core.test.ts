import { describe, expect, it } from 'vitest';
import { findMatchingRule } from '../services/autoreply/matcher.js';
import {
  decryptText,
  encryptText,
  generateApiKey,
  hashApiKey,
  signWebhookPayload,
} from '../utils/crypto.js';
import {
  computeRandomDelayMs,
  extractPhoneFromJid,
  isGroupJid,
  normalizeToJid,
  renderTemplate,
} from '../utils/jid.js';

describe('crypto utilities', () => {
  it('encrypts and decrypts payloads with AES-256-GCM', () => {
    const secret = 'test-secret-key-for-unit-tests-32b';
    const original = JSON.stringify({ creds: { noiseKey: 'abc123', signedPreKey: 42 } });
    const encrypted = encryptText(original, secret);
    expect(encrypted).not.toBe(original);
    expect(encrypted.split(':').length).toBe(3);
    expect(decryptText(encrypted, secret)).toBe(original);
  });

  it('generates and hashes API keys consistently', () => {
    const { rawKey, keyPrefix, keyHash } = generateApiKey();
    expect(rawKey.startsWith('wagw_live_')).toBe(true);
    expect(keyPrefix).toBe(rawKey.slice(0, 16));
    expect(hashApiKey(rawKey)).toBe(keyHash);
  });

  it('produces deterministic HMAC-SHA256 webhook signatures', () => {
    const sig1 = signWebhookPayload('whsec_123', '1700000000', '{"ok":true}');
    const sig2 = signWebhookPayload('whsec_123', '1700000000', '{"ok":true}');
    const sig3 = signWebhookPayload('whsec_999', '1700000000', '{"ok":true}');
    expect(sig1).toBe(sig2);
    expect(sig1.startsWith('sha256=')).toBe(true);
    expect(sig1).not.toBe(sig3);
  });
});

describe('JID & template utilities', () => {
  it('normalizes Indonesian and international numbers into WhatsApp JIDs', () => {
    expect(normalizeToJid('0812-3456-7890')).toBe('6281234567890@s.whatsapp.net');
    expect(normalizeToJid('+62 812 3456 7890')).toBe('6281234567890@s.whatsapp.net');
    expect(normalizeToJid('6281234567890@s.whatsapp.net')).toBe('6281234567890@s.whatsapp.net');
    expect(normalizeToJid('120363019888888@g.us')).toBe('120363019888888@g.us');
  });

  it('detects group JIDs and extracts phone numbers', () => {
    expect(isGroupJid('120363019888888@g.us')).toBe(true);
    expect(isGroupJid('6281234567890@s.whatsapp.net')).toBe(false);
    expect(extractPhoneFromJid('6281234567890:12@s.whatsapp.net')).toBe('6281234567890');
  });

  it('renders template variables cleanly', () => {
    const rendered = renderTemplate('Halo {{ nama }}, pesanan #{{order_id}} siap!', {
      nama: 'Budi',
      order_id: 1024,
    });
    expect(rendered).toBe('Halo Budi, pesanan #1024 siap!');
  });

  it('computes random anti-ban delay within bounds', () => {
    for (let i = 0; i < 20; i++) {
      const delay = computeRandomDelayMs(3000, 8000);
      expect(delay).toBeGreaterThanOrEqual(3000);
      expect(delay).toBeLessThanOrEqual(8000);
    }
  });
});

describe('auto-reply rule matcher', () => {
  const rules = [
    {
      id: '1',
      name: 'General greeting',
      triggerType: 'CONTAINS' as const,
      keyword: 'halo',
      responseText: 'Halo juga!',
      mediaUrl: null,
      priority: 10,
      isActive: true,
    },
    {
      id: '2',
      name: 'Exact Menu',
      triggerType: 'EXACT' as const,
      keyword: '!menu',
      responseText: 'Daftar menu: 1. Produk 2. CS',
      mediaUrl: null,
      priority: 20,
      isActive: true,
    },
    {
      id: '3',
      name: 'Order lookup',
      triggerType: 'REGEX' as const,
      keyword: 'cek\\s+pesanan\\s+#\\d+',
      responseText: 'Mohon tunggu, kami cek pesanan Anda.',
      mediaUrl: null,
      priority: 30,
      isActive: true,
    },
    {
      id: '4',
      name: 'Disabled rule',
      triggerType: 'EXACT' as const,
      keyword: 'halo',
      responseText: 'Should not fire',
      mediaUrl: null,
      priority: 100,
      isActive: false,
    },
  ];

  it('respects priority, active state, EXACT, CONTAINS, and REGEX rules', () => {
    expect(findMatchingRule('!MENU', rules)?.id).toBe('2');
    expect(findMatchingRule('Halo admin, mau tanya', rules)?.id).toBe('1');
    expect(findMatchingRule('Halo tolong cek pesanan #9812 ya', rules)?.id).toBe('3');
    expect(findMatchingRule('pesan random tidak cocok', rules)).toBeNull();
  });
});
