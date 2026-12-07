export interface RedactResult {
  text: string;
  applied: string[];
}

interface Rule {
  name: string;
  pattern: RegExp;
  replacement: string | ((...args: string[]) => string);
}

const RULES: Rule[] = [
  { name: 'bearer_token', pattern: /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, replacement: 'Bearer [REDACTED]' },
  {
    name: 'cookie_header',
    pattern: /(?:^|\n)\s*(?:cookie|set-cookie)\s*:\s*[^\n]*/gi,
    replacement: (_m: string) => (_m.trim().toLowerCase().startsWith('set-cookie') ? 'Set-Cookie: [REDACTED]' : 'Cookie: [REDACTED]'),
  },
  {
    name: 'cookie_pair',
    pattern: /\b(sessionid|session|token|jwt|auth|access_token|refresh_token)=([^\s;&"']+)/gi,
    replacement: (_m: string, name: string) => `${name}=[REDACTED]`,
  },
  {
    name: 'api_key',
    pattern: /\b(api[_-]?key|secret|password|passwd|access[_-]?token|refresh[_-]?token)\b\s*[:=]\s*["']?[A-Za-z0-9._~+/=-]{8,}["']?/gi,
    replacement: (_m: string, name: string) => `${name}=[REDACTED]`,
  },
  { name: 'email', pattern: /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, replacement: '[REDACTED_EMAIL]' },
  { name: 'cn_id_card', pattern: /(?<!\d)\d{17}[\dXx](?!\d)/g, replacement: '[REDACTED_ID]' },
  { name: 'cn_phone', pattern: /(?<!\d)(?:\+?86[-\s]?)?1[3-9]\d{9}(?!\d)/g, replacement: '[REDACTED_PHONE]' },
  {
    name: 'windows_user_path',
    pattern: /\b([A-Za-z]:[\\/]+Users[\\/]+)([^\\/\s"'<>|]+)/gi,
    replacement: (_m: string, prefix: string) => `${prefix}[REDACTED_USER]`,
  },
  {
    name: 'posix_user_home',
    pattern: /\b(\/(?:home|Users)\/)([^/\s"'<>|]+)/g,
    replacement: (_m: string, prefix: string) => `${prefix}[REDACTED_USER]`,
  },
  {
    name: 'generic_secret_assignment',
    pattern: /\b([A-Z0-9_]*(?:SECRET|TOKEN|PASSWORD|API_KEY)[A-Z0-9_]*)\s*=\s*\S{8,}/gi,
    replacement: (_m: string, name: string) => `${name}=[REDACTED]`,
  },
];

export function redactText(input: string | null | undefined): RedactResult {
  if (!input) return { text: input ?? '', applied: [] };
  let text = input;
  const applied = new Set<string>();
  for (const rule of RULES) {
    rule.pattern.lastIndex = 0;
    if (!rule.pattern.test(text)) continue;
    rule.pattern.lastIndex = 0;
    text = text.replace(rule.pattern, rule.replacement as string);
    applied.add(rule.name);
  }
  return { text, applied: [...applied] };
}

export interface RedactedBreadcrumb {
  ts: string;
  type: string;
  message: string;
}

export function redactBreadcrumbs(
  items: Array<{ ts: string; type: string; message: string }> | undefined,
): { items: RedactedBreadcrumb[]; applied: string[] } {
  const applied = new Set<string>();
  const out: RedactedBreadcrumb[] = [];
  for (const item of items ?? []) {
    const r = redactText(item.message);
    for (const a of r.applied) applied.add(a);
    out.push({ ts: item.ts, type: item.type, message: r.text });
  }
  return { items: out, applied: [...applied] };
}
