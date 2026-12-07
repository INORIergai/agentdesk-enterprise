import fs from 'node:fs';
import path from 'node:path';

export type SandboxErrorCode =
  | 'ROOT_MISSING'
  | 'ROOT_NOT_DIRECTORY'
  | 'PATH_OUTSIDE_ROOT'
  | 'WRITE_OUTSIDE_OUTPUT'
  | 'INVALID_PATH';

export class SandboxViolation extends Error {
  readonly code: SandboxErrorCode;

  constructor(code: SandboxErrorCode, message: string) {
    super(message);
    this.name = 'SandboxViolation';
    this.code = code;
  }
}

const IS_WIN = process.platform === 'win32';

/** Lower-case only on Windows so comparisons are case-insensitive but POSIX stays exact. */
export function canonicalForCompare(input: string): string {
  const resolved = path.resolve(input);
  return IS_WIN ? resolved.toLowerCase() : resolved;
}

/** True when `target` is `root` itself or lives underneath it. Cross-drive paths are never inside. */
export function isPathInside(root: string, target: string): boolean {
  const rel = path.relative(canonicalForCompare(root), canonicalForCompare(target));
  if (rel === '') return true;
  if (path.isAbsolute(rel)) return false;
  return !rel.startsWith(`..${path.sep}`) && rel !== '..';
}

function realpathIfExists(input: string): string | null {
  try {
    return fs.realpathSync.native(input);
  } catch {
    return null;
  }
}

/**
 * Resolve symlinks for the deepest existing ancestor and re-attach the non-existing tail.
 * This is what defeats symlink/junction escapes even for a write target that does not exist yet.
 */
export function resolveRealPath(input: string): string {
  let current = path.resolve(input);
  const tail: string[] = [];
  for (;;) {
    const real = realpathIfExists(current);
    if (real) {
      return tail.length ? path.join(real, ...tail.reverse()) : real;
    }
    const parent = path.dirname(current);
    if (parent === current) return path.resolve(input);
    tail.push(path.basename(current));
    current = parent;
  }
}

export interface ResolvedSandboxPath {
  /** Absolute, symlink-resolved path that is safe to use for I/O. */
  resolvedPath: string;
  /** Canonical authorized root. */
  root: string;
  relativePath: string;
}

function assertRoot(root: string): string {
  let stat: fs.Stats;
  try {
    stat = fs.statSync(root);
  } catch {
    throw new SandboxViolation('ROOT_MISSING', `授权目录不存在：${root}`);
  }
  if (!stat.isDirectory()) {
    throw new SandboxViolation('ROOT_NOT_DIRECTORY', `授权目录不是文件夹：${root}`);
  }
  return resolveRealPath(root);
}

/**
 * Normalize + realpath-check a read/write target against one authorized root.
 * Write mode additionally requires the target to live under `<root>/_agent_output/`.
 */
export function assertWithinRoot(
  root: string,
  target: string,
  mode: 'read' | 'write' = 'read'
): ResolvedSandboxPath {
  if (typeof target !== 'string' || target.trim() === '' || target.includes('\0')) {
    throw new SandboxViolation('INVALID_PATH', '路径为空或包含非法字符');
  }
  const canonicalRoot = assertRoot(root);
  const resolvedPath = resolveRealPath(target);

  if (!isPathInside(canonicalRoot, resolvedPath)) {
    throw new SandboxViolation('PATH_OUTSIDE_ROOT', `路径越界（含符号链接逃逸）：${target}`);
  }

  if (mode === 'write') {
    const outputRoot = path.join(canonicalRoot, '_agent_output');
    if (!isPathInside(outputRoot, resolvedPath)) {
      throw new SandboxViolation('WRITE_OUTSIDE_OUTPUT', `写操作仅允许 _agent_output/ 子目录：${target}`);
    }
  }

  return {
    resolvedPath,
    root: canonicalRoot,
    relativePath: path.relative(canonicalRoot, resolvedPath)
  };
}

/** Try every authorized root; return the first safe match. */
export function resolveInsideAnyRoot(
  roots: string[],
  target: string,
  mode: 'read' | 'write' = 'read'
): ResolvedSandboxPath {
  if (!roots.length) {
    throw new SandboxViolation('ROOT_MISSING', '尚未授权任何本地工作目录');
  }
  let lastError: unknown;
  for (const root of roots) {
    try {
      return assertWithinRoot(root, target, mode);
    } catch (error) {
      lastError = error;
    }
  }
  if (lastError instanceof SandboxViolation) throw lastError;
  throw new SandboxViolation('PATH_OUTSIDE_ROOT', `路径不在任何授权目录内：${target}`);
}

/** Compute the isolated output path for a deliverable filename (basename only, no traversal). */
export function outputPathFor(root: string, fileName: string): string {
  const safeName = path.basename(fileName).replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_');
  if (!safeName || safeName === '.' || safeName === '..') {
    throw new SandboxViolation('INVALID_PATH', '非法的输出文件名');
  }
  return path.join(resolveRealPath(root), '_agent_output', safeName);
}
