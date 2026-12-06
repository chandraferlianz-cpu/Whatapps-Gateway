/**
 * Normalizes a phone number or group JID into a valid WhatsApp JID.
 * - Preserves existing JIDs (`@s.whatsapp.net`, `@g.us`, `@lid`)
 * - Converts local Indonesian `08...` numbers to `628...`
 * - Strips non-digit characters (`+`, spaces, hyphens)
 */
export function normalizeToJid(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) {
    throw new Error('Recipient phone number or JID is required');
  }

  if (
    trimmed.endsWith('@s.whatsapp.net') ||
    trimmed.endsWith('@g.us') ||
    trimmed.endsWith('@lid')
  ) {
    return trimmed;
  }

  let digits = trimmed.replace(/\D/g, '');
  if (!digits || digits.length < 7) {
    throw new Error(`Invalid phone number: ${input}`);
  }

  if (digits.startsWith('0')) {
    digits = `62${digits.slice(1)}`;
  }

  return `${digits}@s.whatsapp.net`;
}

export function extractPhoneFromJid(jid: string): string {
  return jid.split('@')[0].split(':')[0];
}

export function isGroupJid(jid: string): boolean {
  return jid.endsWith('@g.us');
}

export function renderTemplate(
  template: string,
  variables: Record<string, unknown> = {}
): string {
  return template.replace(/\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g, (_match, key: string) => {
    const val = variables[key];
    return val === undefined || val === null ? '' : String(val);
  });
}

export function computeRandomDelayMs(minMs: number, maxMs: number): number {
  const safeMin = Math.max(500, Math.min(minMs, maxMs));
  const safeMax = Math.max(safeMin, maxMs);
  return Math.floor(Math.random() * (safeMax - safeMin + 1)) + safeMin;
}
