import { createHash } from 'node:crypto';

function normalizeFrame(frame: string): string {
  let s = frame.trim();
  s = s.replace(/^at\s+/i, '');
  // Drop file:// scheme and Windows device prefixes.
  s = s.replace(/file:\/\/\//gi, '');
  s = s.replace(/\\\\\?\\/g, '');
  // Normalize absolute paths inside parenthesis or bare frames to their basename.
  s = s.replace(/([A-Za-z]:[\\/][^:\s()]+|\/[^:\s()]+)(:\d+){1,2}/g, (m) => {
    const base = m.replace(/(:\d+){1,2}$/, '');
    const name = base.split(/[\\/]/).filter(Boolean).pop() ?? base;
    return name;
  });
  // Remaining absolute paths without line info.
  s = s.replace(/([A-Za-z]:[\\/][^\s()]+|\/[^\s():]+)/g, (m) =>
    m.split(/[\\/]/).filter(Boolean).pop() ?? m,
  );
  // Strip line/column suffixes and absolute dirs conservatively.
  s = s.replace(/:\d+:\d+/g, '');
  s = s.replace(/:\d+/g, '');
  // Collapse dynamic numeric addresses / ids that would otherwise split groups.
  s = s.replace(/\b(0x)?[0-9a-f]{8,}\b/gi, '<hex>');
  s = s.replace(/\b\d{4,}\b/g, '<num>');
  return s.replace(/\s+/g, ' ').trim();
}

export function normalizeStackFrames(stackTrace: string | null | undefined, limit = 3): string[] {
  if (!stackTrace) return [];
  const lines = stackTrace.split(/\r?\n/);
  const frameLike = lines.filter(
    (line) =>
      /\bat\s+/i.test(line) ||
      /\(?[^()\s]+:\d+(?::\d+)?\)?\s*$/.test(line.trim()) ||
      /^[A-Za-z0-9_$.<>[\]]+\s*\(/.test(line.trim()),
  );
  const chosen = (frameLike.length ? frameLike : lines).slice(0, limit);
  return chosen.map(normalizeFrame);
}

/** fingerprint = sha256(errorCode + normalized first three frames) */
export function computeFingerprint(errorCode: string, stackTrace?: string | null): string {
  const frames = normalizeStackFrames(stackTrace, 3);
  return createHash('sha256').update(`${errorCode}\n${frames.join('\n')}`).digest('hex');
}
