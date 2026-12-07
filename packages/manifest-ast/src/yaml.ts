import { LineCounter, parseDocument, stringify, type Document } from 'yaml';
import { validateManifest } from './schema';
import type { ManifestIssue, ParseYamlResult, RoleManifest } from './types';

function yamlErrorToIssue(
  err: { message: string; pos?: [number, number]; linePos?: Array<{ line: number; col: number }> },
  lineCounter: LineCounter
): ManifestIssue {
  const pos = err.linePos?.[0] ?? (err.pos ? lineCounter.linePos(err.pos[0]) : undefined);
  return {
    message: err.message,
    line: pos?.line,
    column: pos?.col,
    source: 'yaml'
  };
}

/**
 * Parse a YAML manifest with syntax + JSON Schema validation.
 * `syntaxOk === false` is the hard gate that must block switching back to the form view.
 */
export function parseYaml(text: string, options: { validate?: boolean } = {}): ParseYamlResult {
  const lineCounter = new LineCounter();
  let doc: Document.Parsed;
  try {
    doc = parseDocument(text, {
      lineCounter,
      prettyErrors: false,
      uniqueKeys: true,
      strict: true
    });
  } catch (error) {
    return {
      ok: false,
      syntaxOk: false,
      valid: false,
      data: null,
      errors: [{ message: (error as Error).message, source: 'yaml' }],
      text
    };
  }

  if (doc.errors.length > 0) {
    return {
      ok: false,
      syntaxOk: false,
      valid: false,
      data: null,
      errors: doc.errors.map((err) => yamlErrorToIssue(err, lineCounter)),
      text
    };
  }

  let data: unknown;
  try {
    data = doc.toJS({ maxAliasCount: 100 });
  } catch (error) {
    return {
      ok: false,
      syntaxOk: false,
      valid: false,
      data: null,
      errors: [{ message: (error as Error).message, source: 'yaml' }],
      text
    };
  }

  if (options.validate === false) {
    return { ok: true, syntaxOk: true, valid: true, data, errors: [], text };
  }

  const validation = validateManifest(data, { doc, lineCounter });
  return {
    ok: validation.valid,
    syntaxOk: true,
    valid: validation.valid,
    data,
    errors: validation.errors,
    text
  };
}

function stripUndefined<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => stripUndefined(item)).filter((item) => item !== undefined) as unknown as T;
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      if (child === undefined) continue;
      out[key] = stripUndefined(child);
    }
    return out as T;
  }
  return value;
}

/** Serialize a manifest to readable, non-folded YAML (stable key order = object insertion order). */
export function stringifyYaml(manifest: RoleManifest | Record<string, unknown>): string {
  const cleaned = stripUndefined(manifest);
  const text = stringify(cleaned, {
    lineWidth: 0,
    indent: 2,
    aliasDuplicateObjects: false,
    defaultKeyType: 'PLAIN',
    defaultStringType: 'PLAIN'
  });
  return text.endsWith('\n') ? text : `${text}\n`;
}

/** Parse + stringify + re-parse in order to confirm the document has no semantics-changing roundtrip. */
export function isRoundTripStable(text: string): boolean {
  const first = parseYaml(text);
  if (!first.syntaxOk) return false;
  const second = parseYaml(stringifyYaml(first.data as RoleManifest));
  return second.syntaxOk && JSON.stringify(second.data) === JSON.stringify(first.data);
}
