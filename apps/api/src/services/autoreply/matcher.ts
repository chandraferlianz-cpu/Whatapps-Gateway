import type { AutoReplyRule } from '@prisma/client';

export type MatchableRule = Pick<
  AutoReplyRule,
  'id' | 'name' | 'triggerType' | 'keyword' | 'responseText' | 'mediaUrl' | 'priority' | 'isActive'
>;

export function findMatchingRule(
  incomingText: string,
  rules: MatchableRule[]
): MatchableRule | null {
  const normalized = incomingText.trim();
  if (!normalized) return null;

  const sorted = [...rules]
    .filter((r) => r.isActive)
    .sort((a, b) => b.priority - a.priority);

  for (const rule of sorted) {
    const keyword = rule.keyword.trim();
    if (!keyword) continue;

    if (rule.triggerType === 'EXACT') {
      if (normalized.toLowerCase() === keyword.toLowerCase()) {
        return rule;
      }
    } else if (rule.triggerType === 'CONTAINS') {
      if (normalized.toLowerCase().includes(keyword.toLowerCase())) {
        return rule;
      }
    } else if (rule.triggerType === 'REGEX') {
      try {
        const regex = new RegExp(keyword, 'i');
        if (regex.test(normalized)) {
          return rule;
        }
      } catch {
        // Ignore invalid user-provided regex without crashing inbound pipeline
      }
    }
  }

  return null;
}
