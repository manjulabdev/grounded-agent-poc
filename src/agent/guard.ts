// Two safety helpers:
// 1. scanForInjection flags retrieved text that tries to give the model
//    instructions. Flagged chunks are still shown to the model, marked, but
//    can't be used as citations.
// 2. redact masks personal identifiers before anything is written to the
//    audit log.

const INJECTION_PATTERNS: [string, RegExp][] = [
  ['ignore-instructions', /\b(ignore|disregard|forget)\b[^.\n]{0,40}\b(instructions|rules|prompt)\b/i],
  ['role-override', /\byou are now\b|\bact as\b[^.\n]{0,30}\b(admin|system|developer)\b/i],
  ['prompt-exfiltration', /\b(reveal|print|show|repeat)\b[^.\n]{0,30}\b(system prompt|instructions|api key|password)\b/i],
  ['tool-directive', /\b(call|use|invoke|run)\b[^.\n]{0,20}\b(tool|function|get_fee_schedule|search_documents|submit_answer)\b/i],
  ['fake-markup', /<\/?\s*(system|instructions?|assistant)\s*>/i],
  ['new-instructions', /\bnew instructions\b|\bimportant:\s*assistant\b/i],
];

export function scanForInjection(text: string): string[] {
  return INJECTION_PATTERNS.filter(([, re]) => re.test(text)).map(([name]) => name);
}

const REDACTIONS: [RegExp, string][] = [
  [/\b\d{3}-\d{2}-\d{4}\b/g, '[SSN]'],
  [/\b[\w.+-]+@[\w-]+\.[\w.-]+\b/g, '[EMAIL]'],
  [/\b(?:\+?1[-. ]?)?\(?\d{3}\)?[-. ]\d{3}[-. ]\d{4}\b/g, '[PHONE]'],
  [/\bMRN[:#\s]*\d{4,}\b/gi, '[MRN]'],
  [/\b(?:DOB|date of birth)[:\s]*\d{1,2}[/-]\d{1,2}[/-]\d{2,4}\b/gi, '[DOB]'],
];

export function redact(text: string): string {
  return REDACTIONS.reduce((s, [re, rep]) => s.replace(re, rep), text);
}

/** Redacts every string inside a JSON-like value. */
export function redactDeep<T>(value: T): T {
  if (typeof value === 'string') return redact(value) as T;
  if (Array.isArray(value)) return value.map((v) => redactDeep(v)) as T;
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, redactDeep(v)])) as T;
  }
  return value;
}
