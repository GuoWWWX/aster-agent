import type { UserQuestionPrompt } from "@agent/protocol";

const APPROVE_PATTERN = /^(?:同意|允许|批准|可以|行|好的|好|确认|没问题|执行吧|继续|yes|approve|ok|okay|sure)$/iu;
const REJECT_PATTERN = /^(?:拒绝|不同意|不允许|不批|不行|不要|停止|取消|别执行|reject|deny|no|cancel|stop)$/iu;

const ORDINAL_PATTERNS: readonly RegExp[] = [
  /^(?:选?第?\s*[1一]\s*[个项条]?|first)$/iu,
  /^(?:选?第?\s*[2二两]\s*[个项条]?|second)$/iu,
  /^(?:选?第?\s*[3三]\s*[个项条]?|third)$/iu,
  /^(?:选?第?\s*[4四]\s*[个项条]?|fourth)$/iu,
];

function stripPunctuation(text: string): string {
  return text.trim().replace(/[。！!？?，,\s.]+$/gu, "").trim();
}

export function matchSpokenApproval(text: string): boolean | null {
  const normalized = stripPunctuation(text);
  if (normalized.length === 0 || normalized.length > 16) return null;
  if (APPROVE_PATTERN.test(normalized)) return true;
  if (REJECT_PATTERN.test(normalized)) return false;
  return null;
}

export function matchSpokenQuestionAnswer(
  text: string,
  prompt: UserQuestionPrompt,
): string {
  const normalized = stripPunctuation(text);
  if (prompt.options.length > 0) {
    for (let i = 0; i < Math.min(prompt.options.length, ORDINAL_PATTERNS.length); i += 1) {
      if (ORDINAL_PATTERNS[i]!.test(normalized)) {
        return prompt.options[i]!.label;
      }
    }
    const lower = normalized.toLocaleLowerCase();
    const matched = prompt.options.find(
      (option) =>
        option.label.toLocaleLowerCase() === lower ||
        (lower.length >= 2 && option.label.toLocaleLowerCase().includes(lower)),
    );
    if (matched !== undefined) {
      return matched.label;
    }
  }
  return text.trim();
}
