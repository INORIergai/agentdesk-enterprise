/** Role manifest types shared with @agentdesk/shared-types (kept local so this package is standalone). */
export type Visibility = 'private' | 'department' | 'company';
export type AssetStatus = 'draft' | 'reviewing' | 'certified' | 'retired';
export type AcceptMode = 'off' | 'observe' | 'auto';
export type WritePolicy = 'none' | 'workspace_output_only' | 'approved_write';
export type TriggerType = 'desktop_chat' | 'teams_mention' | 'schedule' | 'event';

export interface RoleManifest {
  id: string;
  name: string;
  version: string;
  owner: string;
  visibility: Visibility;
  status: AssetStatus;
  persona: { identity: string; communication: string };
  mission: string;
  process: Array<{ step: string; skill: string }>;
  deliverables: string[];
  success_metrics?: string[];
  tools: { allow: string[]; deny: string[] };
  boundaries: {
    max_loops: number;
    budget_per_task_cny: number;
    data_scope: string[];
    write_policy: WritePolicy;
    approval?: { high_risk?: string[] };
  };
  triggers?: Array<{ type: TriggerType; cron?: string }>;
  eval?: { accept_mode?: AcceptMode; golden_dataset_id?: string };
}

/** Flat, form-friendly projection of a manifest. This is the single source for the Studio form. */
export interface ManifestForm {
  id: string;
  name: string;
  version: string;
  owner: string;
  visibility: Visibility;
  status: AssetStatus;
  personaIdentity: string;
  personaCommunication: string;
  mission: string;
  process: Array<{ step: string; skill: string }>;
  deliverables: string[];
  successMetrics: string[];
  toolsAllow: string[];
  toolsDeny: string[];
  maxLoops: number;
  budgetPerTaskCny: number;
  dataScope: string[];
  writePolicy: WritePolicy;
  highRisk: string[];
  triggers: Array<{ type: TriggerType; cron?: string }>;
  acceptMode: AcceptMode;
  goldenDatasetId: string;
}

export interface ManifestIssue {
  message: string;
  /** 1-based line in the YAML source, when available. */
  line?: number;
  /** 1-based column in the YAML source, when available. */
  column?: number;
  /** JSON pointer-ish path such as /boundaries/max_loops */
  path?: string;
  keyword?: string;
  source: 'yaml' | 'schema' | 'form';
}

export interface ParseYamlResult {
  /** true when YAML syntax is valid AND the document passes the JSON schema. */
  ok: boolean;
  /** false only when the YAML text cannot be parsed at all. */
  syntaxOk: boolean;
  valid: boolean;
  data: unknown;
  errors: ManifestIssue[];
  text: string;
}

export interface ValidationResult {
  valid: boolean;
  errors: ManifestIssue[];
}

export const EMPTY_MANIFEST_FORM: ManifestForm = {
  id: 'new-ai-employee',
  name: '未命名 AI 员工',
  version: '0.1.0',
  owner: '',
  visibility: 'private',
  status: 'draft',
  personaIdentity: '',
  personaCommunication: '结论先行，明确标注不确定的地方',
  mission: '',
  process: [{ step: '', skill: '' }],
  deliverables: [],
  successMetrics: [],
  toolsAllow: [],
  toolsDeny: ['mcp:local-cli:shell'],
  maxLoops: 8,
  budgetPerTaskCny: 3,
  dataScope: [],
  writePolicy: 'workspace_output_only',
  highRisk: [],
  triggers: [{ type: 'desktop_chat' }],
  acceptMode: 'observe',
  goldenDatasetId: ''
};
