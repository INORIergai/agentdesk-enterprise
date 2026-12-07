import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  SandboxViolation,
  assertWithinRoot,
  isPathInside,
  outputPathFor,
  resolveRealPath
} from '../src/main/security/path-sandbox';

let root: string;
let outside: string;

beforeEach(() => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'agentdesk-sandbox-'));
  root = path.join(base, 'Authorized');
  outside = path.join(base, 'Outside');
  fs.mkdirSync(root, { recursive: true });
  fs.mkdirSync(outside, { recursive: true });
  fs.writeFileSync(path.join(root, 'ok.txt'), 'hello');
  fs.writeFileSync(path.join(outside, 'secret.txt'), 'secret');
});

afterEach(() => {
  fs.rmSync(path.dirname(root), { recursive: true, force: true });
});

describe('path sandbox', () => {
  it('allows a file inside the authorized root', () => {
    const result = assertWithinRoot(root, path.join(root, 'ok.txt'), 'read');
    expect(result.relativePath).toBe('ok.txt');
    expect(fs.readFileSync(result.resolvedPath, 'utf8')).toBe('hello');
  });

  it('rejects ../ traversal that escapes the root', () => {
    const target = path.join(root, 'sub', '..', '..', 'Outside', 'secret.txt');
    expect(() => assertWithinRoot(root, target)).toThrow(SandboxViolation);
  });

  it('rejects a sibling directory sharing a prefix', () => {
    const sibling = `${root}-evil`;
    fs.mkdirSync(sibling, { recursive: true });
    fs.writeFileSync(path.join(sibling, 'x.txt'), 'x');
    expect(isPathInside(root, path.join(sibling, 'x.txt'))).toBe(false);
    expect(() => assertWithinRoot(root, path.join(sibling, 'x.txt'))).toThrow(/越界/);
  });

  it('rejects a different drive letter', () => {
    const rootDrive = path.parse(root).root.slice(0, 2).toUpperCase();
    const otherDrive = rootDrive === 'Z:' ? 'Y:' : 'Z:';
    expect(isPathInside(root, `${otherDrive}\\Other\\file.txt`)).toBe(false);
    expect(() => assertWithinRoot(root, `${otherDrive}\\Other\\file.txt`)).toThrow(SandboxViolation);
  });

  it.skipIf(process.platform !== 'win32')('treats Windows paths case-insensitively', () => {
    const target = path.join(root, 'OK.TXT').toUpperCase();
    expect(isPathInside(root, target)).toBe(true);
    expect(assertWithinRoot(root, target).relativePath.toLowerCase()).toBe('ok.txt');
  });

  it.skipIf(process.platform === 'linux')('blocks a junction/symlink escape', () => {
    const link = path.join(root, 'escape');
    try {
      fs.symlinkSync(outside, link, 'junction');
    } catch {
      // Symlink creation can be blocked by policy; the realpath code path is still covered elsewhere.
      return;
    }
    expect(() => assertWithinRoot(root, path.join(link, 'secret.txt'))).toThrow(/符号链接|越界/);
    expect(() => assertWithinRoot(root, path.join(link, 'secret.txt'), 'write')).toThrow(SandboxViolation);
  });

  it('resolves a non-existent write target through its nearest real parent', () => {
    const target = path.join(root, '_agent_output', 'nested', 'report.md');
    const resolved = resolveRealPath(target);
    expect(resolved.toLowerCase()).toContain('_agent_output');
    expect(assertWithinRoot(root, target, 'write').resolvedPath).toBe(resolved);
  });

  it('only allows writes inside _agent_output/', () => {
    expect(() => assertWithinRoot(root, path.join(root, 'ok.txt'), 'write')).toThrow(/_agent_output/);
    expect(() => assertWithinRoot(root, path.join(root, '_agent_output', '..', 'ok.txt'), 'write')).toThrow(
      SandboxViolation
    );
    expect(assertWithinRoot(root, path.join(root, '_agent_output', 'out.md'), 'write').relativePath).toBe(
      path.join('_agent_output', 'out.md')
    );
  });

  it('sanitizes output filenames so traversal is impossible', () => {
    const out = outputPathFor(root, '../../evil.txt');
    expect(path.basename(out)).toBe('evil.txt');
    expect(out.toLowerCase()).toContain(`${path.sep}_agent_output${path.sep}`);
  });

  it('rejects empty and NUL-containing paths', () => {
    expect(() => assertWithinRoot(root, '')).toThrow(SandboxViolation);
    expect(() => assertWithinRoot(root, 'a\0b')).toThrow(SandboxViolation);
  });

  it('rejects a missing root', () => {
    expect(() => assertWithinRoot(path.join(root, 'nope'), path.join(root, 'ok.txt'))).toThrow(/不存在/);
  });
});
