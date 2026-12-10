import { describe, expect, it } from 'vitest';
import { isOriginAllowed } from '../src/lib/cors.js';

const dev = { nodeEnv: 'development', corsOrigins: [] };
const prod = { nodeEnv: 'production', corsOrigins: [] };
const prodWithList = { nodeEnv: 'production', corsOrigins: ['http://portal.corp.internal'] };

describe('isOriginAllowed', () => {
  it('allows same-origin / non-browser clients without an Origin header', () => {
    expect(isOriginAllowed(undefined, prod)).toBe(true);
    expect(isOriginAllowed(null, prod)).toBe(true);
  });

  it('allows the packaged desktop origins', () => {
    expect(isOriginAllowed('null', prod)).toBe(true);
    expect(isOriginAllowed('app://agentdesk', prod)).toBe(true);
  });

  it('allows Vite renderer origins only outside production', () => {
    expect(isOriginAllowed('http://localhost:5173', dev)).toBe(true);
    expect(isOriginAllowed('http://127.0.0.1:5273', dev)).toBe(true);
    expect(isOriginAllowed('http://localhost:5173', prod)).toBe(false);
  });

  it('honours an explicit allow list in production', () => {
    expect(isOriginAllowed('http://portal.corp.internal', prodWithList)).toBe(true);
    expect(isOriginAllowed('http://evil.example', prodWithList)).toBe(false);
    expect(isOriginAllowed('http://evil.example', prod)).toBe(false);
  });

  it('does not treat https or lookalike hosts as local dev origins', () => {
    expect(isOriginAllowed('https://localhost:5173', dev)).toBe(false);
    expect(isOriginAllowed('http://localhost.evil.com:5173', dev)).toBe(false);
  });
});
