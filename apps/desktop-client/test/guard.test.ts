import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { authorizeLocalTool, authorizeLocalToolCall, verifyMandateSignature } from '../src/main/security/guard';
import type { MandateScope } from '@agentdesk/shared-types';

let root: string;
let outside: string;

const future = () => new Date(Date.now() + 3_600_000).toISOString();

function scope(overrides: Partial<MandateScope> = {}): MandateScope {
  return {
    mandateId: 'm-1',
    taskId: 't-1',
    employeeKey: 'sfdx-project-reviewer',
    allowTools: [
      'local-filesystem.list',
      'local-filesystem.read',
      'local-filesystem.write_output'
    ],
    denyTools: [],
    dataScope: ['员工授权本地目录'],
    writePolicy: 'workspace_output_only',
    budgetCny: 3,
    expiresAt: future(),
    ...overrides
  };
}

beforeEach(() => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'agentdesk-guard-'));
  root = path.join(base, 'Authorized');
  outside = path.join(base, 'Outside');
  fs.mkdirSync(root, { recursive: true });
  fs.mkdirSync(outside, { recursive: true });
  fs.writeFileSync(path.join(root, 'report.docx'), 'doc');
  fs.writeFileSync(path.join(outside, 'secret.txt'), 'secret');
});

afterEach(() => {
  fs.rmSync(path.dirname(root), { recursive: true, force: true });
});

describe('Local Guard', () => {
  it('verifies a present, well-formed signature', () => {
    expect(verifyMandateSignature('a'.repeat(40)).ok).toBe(true);
    expect(verifyMandateSignature('').ok).toBe(false);
    expect(verifyMandateSignature(undefined).ok).toBe(false);
    expect(verifyMandateSignature('short').ok).toBe(false);
    expect(verifyMandateSignature('has spaces and !!!').ok).toBe(false);
  });

  it('rejects a local_tool_call with no mandate signature', () => {
    const decision = authorizeLocalToolCall(
      {
        tool: 'local-filesystem.read',
        args: { path: path.join(root, 'report.docx') },
        mandateSignature: '',
        mandateScope: scope()
      },
      { roots: [root] }
    );
    expect(decision.ok).toBe(false);
    expect(decision.code).toBe('SIGNATURE_MISSING');
  });

  it('rejects a tool explicitly denied by the mandate', () => {
    const decision = authorizeLocalTool('local-filesystem.read', { path: path.join(root, 'report.docx') }, scope({ denyTools: ['local-filesystem.read'] }), { roots: [root] });
    expect(decision.ok).toBe(false);
    expect(decision.code).toBe('TOOL_DENIED');
  });

  it('rejects a tool that is not in the allow list', () => {
    const decision = authorizeLocalTool('local-filesystem.write_output', { path: path.join(root, '_agent_output', 'x.md') }, scope({ allowTools: ['local-filesystem.read'] }), { roots: [root] });
    expect(decision.ok).toBe(false);
    expect(decision.code).toBe('TOOL_NOT_ALLOWED');
  });

  it('rejects an expired mandate', () => {
    const decision = authorizeLocalTool(
      'local-filesystem.read',
      { path: path.join(root, 'report.docx') },
      scope({ expiresAt: new Date(Date.now() - 120_000).toISOString() }),
      { roots: [root] }
    );
    expect(decision.ok).toBe(false);
    expect(decision.code).toBe('MANDATE_EXPIRED');
  });

  it('allows an authorized read inside the root', () => {
    const decision = authorizeLocalTool('local-filesystem.read', { path: path.join(root, 'report.docx') }, scope(), { roots: [root] });
    expect(decision.ok).toBe(true);
    expect(decision.resolved?.relativePath).toBe('report.docx');
  });

  it('rejects a ../ traversal read', () => {
    const decision = authorizeLocalTool('local-filesystem.read', { path: path.join(root, '..', 'Outside', 'secret.txt') }, scope(), { roots: [root] });
    expect(decision.ok).toBe(false);
    expect(decision.code).toBe('PATH_OUTSIDE');
  });

  it('rejects a symlink/junction escape', () => {
    const link = path.join(root, 'escape');
    try {
      fs.symlinkSync(outside, link, 'junction');
    } catch {
      return;
    }
    const decision = authorizeLocalTool('local-filesystem.read', { path: path.join(link, 'secret.txt') }, scope(), { roots: [root] });
    expect(decision.ok).toBe(false);
    expect(decision.code).toBe('PATH_OUTSIDE');
  });

  it('rejects any write when write_policy is none', () => {
    const decision = authorizeLocalTool('local-filesystem.write_output', { path: path.join(root, '_agent_output', 'x.md') }, scope({ writePolicy: 'none' }), { roots: [root] });
    expect(decision.ok).toBe(false);
    expect(decision.code).toBe('WRITE_POLICY');
  });

  it('rejects a write outside _agent_output/', () => {
    const decision = authorizeLocalTool('local-filesystem.write_output', { path: path.join(root, 'report.docx') }, scope(), { roots: [root] });
    expect(decision.ok).toBe(false);
    expect(decision.code).toBe('PATH_OUTSIDE');
  });

  it('allows a write inside _agent_output/', () => {
    const decision = authorizeLocalTool('local-filesystem.write_output', { path: path.join(root, '_agent_output', 'report.md') }, scope(), { roots: [root] });
    expect(decision.ok).toBe(true);
  });

  it('accepts {folder,name} for write_output and targets _agent_output/', () => {
    const decision = authorizeLocalTool(
      'local-filesystem.write_output',
      { folder: root, name: 'dashboard.html', content: '<html></html>' },
      scope(),
      { roots: [root] }
    );
    expect(decision.ok).toBe(true);
    expect(decision.resolved?.resolvedPath).toBe(path.join(fs.realpathSync.native(root), '_agent_output', 'dashboard.html'));
  });

  it('sanitizes traversal in write_output filename instead of escaping the sandbox', () => {
    const decision = authorizeLocalTool(
      'local-filesystem.write_output',
      { folder: root, name: '..\\..\\evil.md', content: 'x' },
      scope(),
      { roots: [root] }
    );
    expect(decision.ok).toBe(true);
    expect(decision.resolved?.resolvedPath).toBe(path.join(fs.realpathSync.native(root), '_agent_output', 'evil.md'));
  });

  it('rejects {folder,name} when the folder is not an authorized root', () => {
    const decision = authorizeLocalTool(
      'local-filesystem.write_output',
      { folder: outside, name: 'x.md', content: 'x' },
      scope(),
      { roots: [root] }
    );
    expect(decision.ok).toBe(false);
    expect(decision.code).toBe('PATH_OUTSIDE');
  });

  it('rejects missing path arguments', () => {
    const decision = authorizeLocalTool('local-filesystem.read', {}, scope(), { roots: [root] });
    expect(decision.ok).toBe(false);
    expect(decision.code).toBe('INVALID_ARGS');
  });

  it('rejects any path when no folder is authorized', () => {
    const decision = authorizeLocalTool('local-filesystem.read', { path: path.join(root, 'report.docx') }, scope(), { roots: [] });
    expect(decision.ok).toBe(false);
    expect(decision.code).toBe('PATH_OUTSIDE');
  });
});
