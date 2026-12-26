import type { LlmClient } from './llm.js';

export interface ModerationResult {
  allowed: boolean;
  reason?: string;
  source: 'rules' | 'llm';
}

/**
 * Deterministic fast abuse filter covering profanity, slurs, harassment, threats, and spam.
 * Ensures abusive messages are ALWAYS blocked with HTTP 422 even when LLM is offline or slow.
 */
const BLOCKED_PATTERNS: Array<{ re: RegExp; reason: string }> = [
  {
    re: /\b(f+u+c+k+\w*|s+h+i+t+\w*|b+i+t+c+h+\w*|a+s+s+h+o+l+e+\w*|b+a+s+t+a+r+d+\w*|d+i+c+k+h*e*a*d*|c+u+n+t+\w*|m+o+t+h+e+r+f+u+c+k+\w*|w+h+o+r+e+\w*|s+l+u+t+\w*|r+e+t+a+r+d+\w*)\b/i,
    reason: 'Profanity or abusive language is not allowed in fan chat.',
  },
  {
    re: /\b(b+e+h+e+n+c+h+o+d+|m+a+d+a+r+c+h+o+d+|c+h+u+t+i+y+a+|g+a+a+n+d+u*|b+h+o+s+d+i+k*e*|h+a+r+a+m+i+)\b/i,
    reason: 'Abusive language is not allowed in fan chat.',
  },
  {
    re: /\b(kill\s+yourself|kys|go\s+die|i\s+will\s+kill|hope\s+you\s+die|hang\s+yourself|shoot\s+you|bomb\s+the)\b/i,
    reason: 'Threats or self-harm encouragement are strictly prohibited.',
  },
  {
    re: /\b(n+i+g+g+e+r+|f+a+g+g*o*t+|k+i+k+e+|c+h+i+n+k+|p+a+k+i+)\b/i,
    reason: 'Hate speech or slurs are strictly prohibited.',
  },
  {
    re: /\b(stupid\s+idiot|you\s+(are|r)\s+(an?\s+)?(idiot|moron|loser|trash|scum|vermin)|shut\s+the\s+f+\s+up|stfu)\b/i,
    reason: 'Personal attacks and harassment are not allowed in fan chat.',
  },
];

function normalizeText(input: string): string {
  // Collapse obfuscated leetspeak & repeated separators (e.g. f*u*c*k or sh1t)
  return input
    .toLowerCase()
    .replace(/[@4]/g, 'a')
    .replace(/[1!]/g, 'i')
    .replace(/[3]/g, 'e')
    .replace(/[0]/g, 'o')
    .replace(/[$5]/g, 's')
    .replace(/([a-z])[*._-]+(?=[a-z])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

export async function moderateChatMessage(
  llm: LlmClient,
  text: string
): Promise<ModerationResult> {
  const normalized = normalizeText(text);

  for (const rule of BLOCKED_PATTERNS) {
    if (rule.re.test(text) || rule.re.test(normalized)) {
      return { allowed: false, reason: rule.reason, source: 'rules' };
    }
  }

  // Secondary LLM moderation for nuanced harassment/toxicity when configured
  if (llm.isEnabled) {
    const res = await llm.generate({
      system: [
        'You are a strict live sports fan chat moderator.',
        'Allow normal friendly banter and team cheering (e.g., "Come on India!", "Great bowling!", "That shot was awful lol").',
        'BLOCK hate speech, slurs, profanity, harassment targeting people, threats, sexual content, or doxxing.',
        'Reply ONLY with JSON: {"allowed":true} or {"allowed":false,"reason":"short reason"}.',
      ].join(' '),
      prompt: `Message: ${JSON.stringify(text)}`,
      maxTokens: 50,
      temperature: 0.0,
    });

    if (res) {
      try {
        const jsonMatch = /\{[\s\S]*\}/.exec(res.text);
        if (jsonMatch) {
          const parsed = JSON.parse(jsonMatch[0]) as { allowed?: boolean; reason?: string };
          if (parsed.allowed === false) {
            return {
              allowed: false,
              reason: parsed.reason || 'Message flagged as abusive by AI moderation.',
              source: 'llm',
            };
          }
          if (parsed.allowed === true) {
            return { allowed: true, source: 'llm' };
          }
        }
      } catch {
        // Fall through to rules result on unparseable LLM reply
      }
    }
  }

  return { allowed: true, source: 'rules' };
}
