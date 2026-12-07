import { readFileSync } from 'node:fs';
import path from 'node:path';
import { Ajv, type ErrorObject } from 'ajv';
import YAML from 'yaml';
import type { RoleManifest } from '@agentdesk/shared-types';
import { badRequest } from './errors.js';

let ajv: Ajv | null = null;
let schemaPath: string | null = null;

function loadSchema(specsDir: string): object {
  const p = path.join(specsDir, 'schemas', 'role-manifest.schema.json');
  if (schemaPath !== p) {
    const raw = JSON.parse(readFileSync(p, 'utf8')) as Record<string, unknown>;
    // Ajv 8's default meta-schema is draft-07; this schema does not use
    // 2020-12-only keywords so dropping $schema is safe and avoids a remote fetch.
    delete raw.$schema;
    schemaPath = p;
    ajv = new Ajv({ allErrors: true, strict: false });
    ajv.addSchema(raw, 'role-manifest');
  }
  return { schema: 'role-manifest' };
}

export interface ManifestValidation {
  valid: boolean;
  manifest?: RoleManifest;
  errors?: Array<{ path: string; message: string }>;
}

function formatErrors(errors: ErrorObject[] | null | undefined) {
  return (errors ?? []).map((e) => ({
    path: e.instancePath || '/',
    message: `${e.message ?? 'invalid'} ${JSON.stringify(e.params)}`,
  }));
}

export function validateManifestObject(
  candidate: unknown,
  specsDir: string,
): ManifestValidation {
  try {
    loadSchema(specsDir);
  } catch (err) {
    throw new Error(`role-manifest schema not available: ${(err as Error).message}`);
  }
  const validate = ajv!.getSchema<RoleManifest>('role-manifest')!;
  if (validate(candidate)) return { valid: true, manifest: candidate as RoleManifest };
  return { valid: false, errors: formatErrors(validate.errors) };
}

export function parseManifestYaml(yamlText: string): unknown {
  try {
    return YAML.parse(yamlText);
  } catch (err) {
    throw badRequest('MANIFEST_YAML_INVALID', `Manifest YAML 解析失败：${(err as Error).message}`);
  }
}

export interface NormalizedManifestInput {
  manifest: RoleManifest;
  manifestYaml: string;
}

export function normalizeManifestInput(
  body: { manifest?: unknown; manifestYaml?: string },
  specsDir: string,
): NormalizedManifestInput {
  let object: unknown;
  let yamlText: string;
  if (typeof body.manifestYaml === 'string' && body.manifestYaml.trim()) {
    object = parseManifestYaml(body.manifestYaml);
    yamlText = body.manifestYaml;
  } else if (body.manifest && typeof body.manifest === 'object') {
    object = body.manifest;
    yamlText = YAML.stringify(body.manifest);
  } else {
    throw badRequest('MANIFEST_REQUIRED', '必须提供 manifest 对象或 manifestYaml 字符串');
  }
  const result = validateManifestObject(object, specsDir);
  if (!result.valid || !result.manifest) {
    throw badRequest('MANIFEST_SCHEMA_INVALID', 'Manifest 未通过 role-manifest.schema.json 校验', result.errors);
  }
  return { manifest: result.manifest, manifestYaml: yamlText };
}
