import { describe, expect, it } from 'vitest';
import { redact, redactObject, redactText, redactionRuleNames } from '../src/main/security/redact';

const SECRET = 'SUPER_SECRET_abc123xyz';

function expectRedacted(input: string, mustContain = '[REDACTED]') {
  const output = redactText(input);
  expect(output).not.toContain(SECRET);
  expect(output).toContain(mustContain);
}

const PRIVATE_KEY_BODY = 'MIIEowIBAAKCAQEA7ExampleKeyMaterial';
const PRIVATE_KEY = ["-----BEGIN RSA PRIVATE KEY-----", PRIVATE_KEY_BODY, "-----END RSA PRIVATE KEY-----"].join(String.fromCharCode(10));

describe('redaction (15+ cases)', () => {
  it('1. redacts Authorization Bearer headers', () => {
    expectRedacted(`Authorization: Bearer ${SECRET}`);
  });

  it('2. redacts Authorization Basic headers', () => {
    expectRedacted(`authorization=Basic ${SECRET}`);
  });

  it('3. redacts bare Bearer tokens', () => {
    expectRedacted(`call failed with Bearer ${SECRET}`);
  });

  it('4. redacts Cookie headers', () => {
    expectRedacted(`Cookie: sessionid=${SECRET}; theme=dark`);
  });

  it('5. redacts Set-Cookie headers', () => {
    expectRedacted(`Set-Cookie: agentdesk_token=${SECRET}; HttpOnly`);
  });

  it('6. redacts email addresses', () => {
    const out = redactText(`contact ${SECRET}@example.com now`);
    expect(out).not.toContain(`${SECRET}@example.com`);
    expect(out).toContain('[REDACTED_EMAIL]');
  });

  it('7. redacts Chinese mobile numbers', () => {
    const out = redactText('手机号 13800138000 已登记');
    expect(out).not.toContain('13800138000');
    expect(out).toContain('[REDACTED_PHONE]');
  });

  it('8. redacts +86 prefixed phone numbers', () => {
    const out = redactText('phone +86 13900139000');
    expect(out).not.toContain('13900139000');
  });

  it('9. redacts 18-digit citizen ID numbers', () => {
    const out = redactText('身份证 11010519491231002X');
    expect(out).not.toContain('11010519491231002X');
    expect(out).toContain('[REDACTED_ID]');
  });

  it('10. redacts JWTs', () => {
    const jwt = `eyJ${'a'.repeat(20)}.${'b'.repeat(20)}.${'c'.repeat(20)}`;
    const out = redactText(`token ${jwt}`);
    expect(out).not.toContain(jwt);
    expect(out).toContain('[REDACTED_JWT]');
  });

  it('11. redacts sk- API keys', () => {
    const key = `sk-${SECRET.replace(/_/g, '-')}`;
    const out = redactText(`key=${key}`);
    expect(out).not.toContain(key);
  });

  it('12. redacts JSON accessToken fields', () => {
    expectRedacted(`{"accessToken":"${SECRET}","ok":true}`);
  });

  it('13. redacts refresh_token / client_secret fields', () => {
    expectRedacted(`{"refresh_token":"${SECRET}"}`);
    expectRedacted(`client_secret=${SECRET}`);
  });

  it('14. redacts password fields', () => {
    expectRedacted(`{"password":"${SECRET}"}`);
    expectRedacted(`password=${SECRET}`);
  });

  it('15. redacts token query parameters', () => {
    expectRedacted(`https://api.internal/ws?token=${SECRET}&x=1`);
  });

  it('16. redacts C:\\Users\\<name> paths', () => {
    const out = redactText('at C:\\Users\\alice\\Documents\\secret.docx failed');
    expect(out).not.toContain('alice');
    expect(out).toContain('C:\\Users\\[REDACTED]');
  });

  it('17. redacts JSON-escaped C:\\\\Users\\\\<name> paths', () => {
    const out = redactText('{"file":"C:\\\\Users\\\\alice\\\\a.xlsx"}');
    expect(out).not.toContain('alice');
  });

  it('18. redacts PEM private key blocks', () => {
    const out = redactText(`dump: ${PRIVATE_KEY}`);
    expect(out).not.toContain(PRIVATE_KEY_BODY);
    expect(out).toContain('[REDACTED_PRIVATE_KEY]');
  });

  it('19. redacts OAuth authorization codes', () => {
    expectRedacted(`agentdesk://auth/callback?code=${SECRET}abc&state=x`);
  });

  it('20. redacts URL userinfo credentials', () => {
    const out = redactText(`https://admin:${SECRET}@erp.corp.local/x`);
    expect(out).not.toContain(SECRET);
  });

  it('21. redacts CLI secret flags', () => {
    expectRedacted(`python tool.py --token ${SECRET}`);
  });

  it('22. redacts UNC shares', () => {
    const out = redactText('open \\\\fileserver01\\finance\\2026.xlsx');
    expect(out).not.toContain('fileserver01');
    expect(out).not.toContain('finance');
  });

  it('23. redacts long bank-card-like digit runs', () => {
    const out = redactText('card 6222021234567890123');
    expect(out).toContain('[REDACTED_CARD]');
    expect(out).not.toContain('6222021234567890123');
  });

  it('24. keeps ordinary stack traces readable', () => {
    const stack = 'Error: boom\n    at handler (app.js:10:5)\n    at process (node:internal:1:1)';
    expect(redactText(stack)).toBe(stack);
  });

  it('25. reports an audit trace of which rules fired', () => {
    const result = redact(`Bearer ${SECRET} for user a@b.com`);
    expect(result.hits).toContain('bearer-token');
    expect(result.hits).toContain('email');
    expect(result.text).not.toContain(SECRET);
  });

  it('26. redacts nested bug-report objects', () => {
    const { value, hits } = redactObject({
      message: `Bearer ${SECRET}`,
      breadcrumbs: [{ message: 'C:\\Users\\alice\\a.xlsx', ts: 't', type: 'file' }]
    });
    expect(JSON.stringify(value)).not.toContain(SECRET);
    expect(JSON.stringify(value)).not.toContain('alice');
    expect(hits.length).toBeGreaterThan(0);
  });

  it('exposes a named rule set for audit', () => {
    expect(redactionRuleNames.length).toBeGreaterThanOrEqual(15);
  });
});
