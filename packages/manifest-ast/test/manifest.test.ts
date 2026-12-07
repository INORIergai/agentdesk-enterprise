import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  formToManifest,
  manifestToForm,
  manifestToYaml,
  parseYaml,
  roleManifestSchema,
  stringifyYaml,
  validateForm,
  validateFormAsManifest,
  validateManifest,
  type ManifestForm,
  type RoleManifest
} from '../src/index';
import schemaCopy from '../schema/role-manifest.schema.json';
import bundledSchema from '../src/role-manifest.schema.json';

const specSchemaUrl = new URL('../../../specs/schemas/role-manifest.schema.json', import.meta.url);
const sampleUrl = new URL('../../../specs/ai-employees/sfdx-project-reviewer.manifest.yaml', import.meta.url);

const specSchemaText = readFileSync(specSchemaUrl, 'utf8');
const sampleYaml = readFileSync(sampleUrl, 'utf8');

describe('schema consistency', () => {
  it('bundled JSON schema is byte-identical to specs/schemas/role-manifest.schema.json', () => {
    expect(specSchemaText).toBe(readFileSync(new URL('../src/role-manifest.schema.json', import.meta.url), 'utf8'));
    expect(JSON.stringify(bundledSchema)).toBe(JSON.stringify(JSON.parse(specSchemaText)));
  });

  it('published copy in schema/ matches the src copy', () => {
    expect(JSON.stringify(schemaCopy)).toBe(JSON.stringify(bundledSchema));
    expect(roleManifestSchema.title).toContain('Role Manifest');
  });
});

describe('parseYaml', () => {
  it('parses the sfdx sample and validates it against the schema', () => {
    const result = parseYaml(sampleYaml);
    expect(result.syntaxOk).toBe(true);
    expect(result.valid).toBe(true);
    expect(result.ok).toBe(true);
    expect(result.errors).toEqual([]);
    const manifest = result.data as RoleManifest;
    expect(manifest.id).toBe('sfdx-project-reviewer');
    expect(manifest.process).toHaveLength(4);
    expect(manifest.tools.deny).toContain('mcp:local-cli:shell');
    expect(manifest.triggers?.[2]).toEqual({ type: 'schedule', cron: '0 9 * * 1' });
  });

  it('reports YAML syntax errors with a 1-based line number', () => {
    const broken = ['id: sfdx', 'name: [unclosed', 'version: 1.0.0'].join('\n');
    const result = parseYaml(broken);
    expect(result.syntaxOk).toBe(false);
    expect(result.valid).toBe(false);
    expect(result.ok).toBe(false);
    expect(result.errors[0].source).toBe('yaml');
    expect(result.errors[0].line).toBeGreaterThanOrEqual(2);
  });

  it('rejects duplicate keys as a syntax error', () => {
    const result = parseYaml('id: a\nid: b\n');
    expect(result.syntaxOk).toBe(false);
    expect(result.errors.length).toBeGreaterThan(0);
  });

  it('reports schema violations and maps max_loops to its YAML line', () => {
    const text = sampleYaml.replace('max_loops: 8', 'max_loops: 99');
    const result = parseYaml(text);
    expect(result.syntaxOk).toBe(true);
    expect(result.valid).toBe(false);
    const issue = result.errors.find((e) => e.path?.includes('max_loops'));
    expect(issue).toBeTruthy();
    expect(issue?.source).toBe('schema');
    const expectedLine = text.slice(0, text.indexOf('max_loops')).split('\n').length;
    expect(issue?.line).toBe(expectedLine);
  });

  it('reports missing required fields', () => {
    const text = sampleYaml.replace(/^mission:.*\n/m, '');
    const result = parseYaml(text);
    expect(result.valid).toBe(false);
    expect(result.errors.some((e) => e.message.includes('mission'))).toBe(true);
  });

  it('rejects an empty document', () => {
    const result = parseYaml('');
    expect(result.syntaxOk).toBe(true);
    expect(result.valid).toBe(false);
    expect(result.errors.length).toBeGreaterThan(0);
  });
});

describe('yaml serialization', () => {
  it('round-trips the sfdx sample without semantic loss', () => {
    const first = parseYaml(sampleYaml);
    expect(first.syntaxOk).toBe(true);
    const yaml = stringifyYaml(first.data as RoleManifest);
    const second = parseYaml(yaml);
    expect(second.syntaxOk).toBe(true);
    expect(second.valid).toBe(true);
    expect(second.data).toEqual(first.data);
  });

  it('keeps Chinese text, cron strings and multi-line content intact', () => {
    const first = parseYaml(sampleYaml);
    const out = manifestToYaml(first.data as RoleManifest);
    expect(out).toContain('SF/DX 课题初审员');
    const reparsed = parseYaml(out);
    expect(reparsed.data).toEqual(first.data);
    expect((reparsed.data as RoleManifest).triggers?.[2]?.cron).toBe('0 9 * * 1');
  });

  it('is stable across two stringify passes', () => {
    const first = parseYaml(sampleYaml);
    const a = stringifyYaml(first.data as RoleManifest);
    const b = stringifyYaml(parseYaml(a).data as RoleManifest);
    expect(b).toBe(a);
  });
});

describe('form projection', () => {
  it('manifest → form → manifest is lossless for the sample', () => {
    const manifest = parseYaml(sampleYaml).data as RoleManifest;
    const form = manifestToForm(manifest);
    expect(form.personaIdentity).toContain('SF/DX');
    expect(form.process).toHaveLength(4);
    expect(form.highRisk).toHaveLength(2);
    const roundTripped = formToManifest(form);
    expect(roundTripped).toEqual(manifest);
  });

  it('accepts a valid sample-derived form', () => {
    const form = manifestToForm(parseYaml(sampleYaml).data as RoleManifest);
    const result = validateForm(form);
    expect(result.valid).toBe(true);
  });

  it('rejects floating skill versions and out-of-range budgets', () => {
    const form = manifestToForm(parseYaml(sampleYaml).data as RoleManifest);
    form.process[0].skill = 'local-doc-extract';
    form.budgetPerTaskCny = 500;
    const result = validateFormAsManifest(form);
    expect(result.valid).toBe(false);
    const messages = result.errors.map((e) => e.message).join('|');
    expect(messages).toContain('Skill 必须锁定版本');
    expect(messages).toContain('预算最高');
  });

  it('returns an empty form for null input', () => {
    const form = manifestToForm(null);
    expect(form.id).toBe('new-ai-employee');
    expect(form.process).toHaveLength(1);
  });

  it('drops optional empty collections when converting a form', () => {
    const form = manifestToForm(parseYaml(sampleYaml).data as RoleManifest);
    form.successMetrics = ['   '];
    form.highRisk = [];
    form.goldenDatasetId = '';
    const manifest = formToManifest(form as ManifestForm);
    expect(manifest.success_metrics).toBeUndefined();
    expect(manifest.boundaries.approval).toBeUndefined();
    expect(manifest.eval?.golden_dataset_id).toBeUndefined();
    expect(validateManifest(manifest).valid).toBe(true);
  });
});
