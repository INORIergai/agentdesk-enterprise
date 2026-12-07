/**
 * Main-process log redaction. Runs before electron-log writes and before BugReportInput is POSTed.
 * Never include the original value in the result: only `[REDACTED]` markers + an audit trace.
 */
export interface RedactionResult {
  text: string;
  hits: string[];
}

interface Rule {
  name: string;
  pattern: RegExp;
  replace: string | ((substring: string, ...args: string[]) => string);
}

const RULES: Rule[] = [
  {
    name: 'private-key',
    pattern: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
    replace: '[REDACTED_PRIVATE_KEY]'
  },
  {
    name: 'authorization-header',
    pattern: /(authorization\s*[:=]\s*)[^\r\n,}]+/gi,
    replace: '$1[REDACTED]'
  },
  {
    name: 'api-key-header',
    pattern: /((?:x-api-key|api-key)\s*[:=]\s*)(?:bearer\s+)?[^\s,;"']+/gi,
    replace: '$1[REDACTED]'
  },
  {
    name: 'cookie-header',
    pattern: /((?:set-)?cookie\s*:\s*)[^\r\n]+/gi,
    replace: '$1[REDACTED]'
  },
  {
    name: 'json-or-query-secret',
    pattern:
      /("?(?:access[_-]?token|refresh[_-]?token|id[_-]?token|session[_-]?id|sessionid|token|password|passwd|pwd|secret|client[_-]?secret|api[_-]?key)"?\s*[:=]\s*"?)([^"&\s,;}]+)/gi,
    replace: '$1[REDACTED]'
  },
  {
    name: 'cli-secret-flag',
    pattern: /(--?(?:token|password|passwd|secret|api-key|apikey)\s+)(\S+)/gi,
    replace: '$1[REDACTED]'
  },
  {
    name: 'bearer-token',
    pattern: /\bBearer\s+[A-Za-z0-9\-._~+/]{8,}=*/g,
    replace: 'Bearer [REDACTED]'
  },
  {
    name: 'jwt',
    pattern: /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g,
    replace: '[REDACTED_JWT]'
  },
  {
    name: 'api-key-sk',
    pattern: /\bsk-[A-Za-z0-9_-]{16,}\b/g,
    replace: 'sk-[REDACTED]'
  },
  {
    name: 'oauth-code',
    pattern: /\b(code=)[A-Za-z0-9._~-]{16,}/g,
    replace: '$1[REDACTED]'
  },
  {
    name: 'url-userinfo',
    pattern: /\b(https?:\/\/)[^/\s:@]+:[^/\s@]+@/gi,
    replace: '$1[REDACTED]@'
  },
  {
    name: 'windows-user-path',
    pattern: /\b([A-Za-z]):\\Users\\[^\\\s"',;]+/g,
    replace: '$1:\\Users\\[REDACTED]'
  },
  {
    name: 'windows-user-path-escaped',
    pattern: /\b([A-Za-z]):\\\\Users\\\\[^\\\s"',;]+/g,
    replace: '$1:\\\\Users\\\\[REDACTED]'
  },
  {
    name: 'id-card-18',
    pattern: /\b[1-9]\d{5}(?:18|19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[\dXx]\b/g,
    replace: '[REDACTED_ID]'
  },
  {
    name: 'mobile-cn',
    pattern: /(?<!\d)(?:\+?86[- ]?)?1[3-9]\d{9}(?!\d)/g,
    replace: '[REDACTED_PHONE]'
  },
  {
    name: 'email',
    pattern: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
    replace: '[REDACTED_EMAIL]'
  },
  {
    name: 'unc-share',
    pattern: /\\\\[A-Za-z0-9._-]+\\[A-Za-z0-9$._-]+/g,
    replace: '\\\\[REDACTED_HOST]\\[REDACTED_SHARE]'
  },
  {
    name: 'bank-card',
    pattern: /(?<!\d)(?:\d[ -]?){15,18}\d(?!\d)/g,
    replace: '[REDACTED_CARD]'
  }
];

export function redact(input: unknown): RedactionResult {
  let text = typeof input === 'string' ? input : input instanceof Error ? `${input.name}: ${input.message}` : String(input);
  const hits: string[] = [];
  for (const rule of RULES) {
    const before = text;
    text = text.replace(rule.pattern, rule.replace as string);
    if (text !== before) hits.push(rule.name);
  }
  return { text, hits };
}

export function redactText(input: unknown): string {
  return redact(input).text;
}

/** Redact every string inside a structured bug payload (stack, breadcrumbs, message). */
export function redactObject<T>(value: T): { value: T; hits: string[] } {
  const hits = new Set<string>();
  const walk = (node: unknown): unknown => {
    if (typeof node === 'string') {
      const result = redact(node);
      result.hits.forEach((hit) => hits.add(hit));
      return result.text;
    }
    if (Array.isArray(node)) return node.map(walk);
    if (node && typeof node === 'object') {
      const out: Record<string, unknown> = {};
      for (const [key, child] of Object.entries(node as Record<string, unknown>)) out[key] = walk(child);
      return out;
    }
    return node;
  };
  return { value: walk(value) as T, hits: [...hits] };
}

export const redactionRuleNames = RULES.map((rule) => rule.name);
