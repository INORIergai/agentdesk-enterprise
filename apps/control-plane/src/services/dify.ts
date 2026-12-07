import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { AppConfig } from '../config.js';

export interface DuplicateMatch {
  projectCode: string;
  title: string;
  department: string;
  year: number;
  score: number;
  investmentWan: number;
  benefitWan: number;
}

export interface DuplicateResult {
  mock: boolean;
  note?: string;
  matches: DuplicateMatch[];
  alignment: { stage: string; rationale: string }[];
  query: string;
}

interface HistorySample {
  projectCode: string;
  title: string;
  department: string;
  year: number;
  summary: string;
  investmentWan: number;
  benefitWan: number;
  keywords: string[];
  roadmapStage: string;
}

function tokenize(text: string): Set<string> {
  const lower = text.toLowerCase();
  const tokens = new Set<string>();
  for (const word of lower.match(/[a-z][a-z0-9-]{1,}/g) ?? []) tokens.add(word);
  const han = lower.replace(/[^一-鿿]/g, '');
  for (let i = 0; i < han.length - 1; i += 1) tokens.add(han.slice(i, i + 2));
  return tokens;
}

function jaccard(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0;
  let inter = 0;
  for (const t of a) if (b.has(t)) inter += 1;
  return inter / (a.size + b.size - inter);
}

export function loadHistory(config: AppConfig): HistorySample[] {
  const file = path.join(config.repoRoot, 'apps', 'control-plane', 'fixtures', 'dx-history.json');
  const raw = JSON.parse(readFileSync(file, 'utf8')) as { samples?: HistorySample[] };
  return raw.samples ?? [];
}

export function duplicateStub(config: AppConfig, query: string, now = new Date()): DuplicateResult {
  const samples = loadHistory(config);
  const q = tokenize(query);
  const matches = samples
    .map((sample) => {
      const text = `${sample.title} ${sample.summary} ${sample.keywords.join(' ')}`;
      return {
        projectCode: sample.projectCode,
        title: sample.title,
        department: sample.department,
        year: sample.year,
        score: Math.round(jaccard(q, tokenize(text)) * 10000) / 10000,
        investmentWan: sample.investmentWan,
        benefitWan: sample.benefitWan,
      };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, 3);
  void now;
  return {
    mock: true,
    note: 'DIFY_BASE_URL 未配置，使用内置 DX 历史课题库桩查重',
    matches,
    alignment: [
      { stage: '数据采集与治理', rationale: '申报材料涉及设备/能耗数据采集时匹配公司 DX 路线图第一阶段' },
      { stage: '流程自动化', rationale: '包含审批、排产、报表自动化时匹配第二阶段' },
      { stage: '智能决策', rationale: '包含预测、优化、AI 辅助决策时匹配第三阶段' },
    ],
    query,
  };
}

export async function duplicateAndAlign(
  config: AppConfig,
  query: string,
): Promise<DuplicateResult> {
  if (!config.difyBaseUrl || !config.difyApiKey) {
    return duplicateStub(config, query);
  }
  try {
    const res = await fetch(`${config.difyBaseUrl.replace(/\/$/, '')}/workflows/run`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${config.difyApiKey}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        inputs: { query },
        response_mode: 'blocking',
        user: 'agentdesk-control-plane',
      }),
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) throw new Error(`dify ${res.status}`);
    const json = (await res.json()) as {
      data?: { outputs?: { matches?: DuplicateMatch[]; alignment?: DuplicateResult['alignment'] } };
    };
    const outputs = json.data?.outputs ?? {};
    return {
      mock: false,
      matches: outputs.matches ?? [],
      alignment: outputs.alignment ?? [],
      query,
    };
  } catch (err) {
    const stub = duplicateStub(config, query);
    return { ...stub, note: `Dify 调用失败，回退内置桩：${(err as Error).message}` };
  }
}
