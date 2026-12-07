import Ajv2020, { type ErrorObject } from 'ajv/dist/2020';
import type { Document } from 'yaml';
import { LineCounter } from 'yaml';
import schemaJson from './role-manifest.schema.json';
import type { ManifestIssue, ValidationResult } from './types';

const ajv = new Ajv2020({ allErrors: true, strict: false, allowUnionTypes: true });
const validateFn = ajv.compile(schemaJson);

export const roleManifestSchema = schemaJson;

export interface LineLookup {
  doc?: Document;
  lineCounter?: LineCounter;
}

/** Convert an ajv instancePath (`/process/0/skill`) into a YAML document path. */
export function instancePathToArray(instancePath: string): Array<string | number> {
  if (!instancePath) return [];
  return instancePath
    .split('/')
    .slice(1)
    .map((part) => part.replace(/~1/g, '/').replace(/~0/g, '~'))
    .map((part) => (/^\d+$/.test(part) ? Number(part) : part));
}

export function locateYamlPath(
  lookup: LineLookup | undefined,
  path: Array<string | number>
): { line?: number; column?: number } {
  const { doc, lineCounter } = lookup ?? {};
  if (!doc || !lineCounter) return {};
  try {
    const node = doc.getIn(path, true) as { range?: [number, number, number] } | undefined;
    if (node && node.range) {
      const pos = lineCounter.linePos(node.range[0]);
      return { line: pos.line, column: pos.col };
    }
  } catch {
    // best effort only
  }
  return {};
}

function toIssue(err: ErrorObject, lookup?: LineLookup): ManifestIssue {
  const path = instancePathToArray(err.instancePath);
  const located = locateYamlPath(lookup, path);
  const missing =
    err.keyword === 'required' && typeof (err.params as { missingProperty?: string }).missingProperty === 'string'
      ? (err.params as { missingProperty: string }).missingProperty
      : null;
  const displayPath = err.instancePath || '/';
  return {
    message: missing ? `缺少必填字段：${missing}` : `${displayPath} ${err.message ?? '不符合 Schema'}`,
    path: missing ? `${err.instancePath}/${missing}` : err.instancePath || '/',
    keyword: err.keyword,
    line: located.line,
    column: located.column,
    source: 'schema'
  };
}

/**
 * Validate a plain JS object against the canonical role-manifest JSON Schema.
 * When a YAML document + LineCounter are supplied, schema errors are mapped back to source lines.
 */
export function validateManifest(input: unknown, lookup?: LineLookup): ValidationResult {
  const valid = validateFn(input) as boolean;
  if (valid) return { valid: true, errors: [] };
  const errors = (validateFn.errors ?? []).map((err) => toIssue(err, lookup));
  return { valid: false, errors };
}

/** Exposed for tests / diagnostics. */
export function schemaErrorsFor(input: unknown): ErrorObject[] {
  validateFn(input);
  return validateFn.errors ?? [];
}
