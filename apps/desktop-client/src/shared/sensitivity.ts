/**
 * 上传前密级安检（主进程执行，零外部依赖、纯函数可单测）。
 *
 * 目标：附件进入模型上下文之前，在本地拦下带密级标记或身份证号的内容，
 * 并把「命中类型 + 数量」写入本地脱敏日志——日志与提示词里都不出现原始敏感值。
 *
 * 已知边界：只做文本扫描；Office 二进制文档的正文属性无法在此解析，因此仅按文件名判定，
 * 正文需要走企业文档解析服务（后续阶段接入）。
 */

export type SensitivityLevel = 'ok' | 'warn' | 'block';

export interface UploadInspection {
  /** false 表示已阻止上传 */
  allowed: boolean;
  level: SensitivityLevel;
  /** 中文原因，可直接展示给员工；不含原始敏感值 */
  reason: string;
  /** 命中类型与计数，例如「密级标记「机密」×1」「身份证号 ×1」 */
  hits: string[];
}

const TEXT_EXTENSIONS = new Set([
  'md', 'markdown', 'txt', 'text', 'csv', 'tsv', 'json', 'yaml', 'yml', 'xml',
  'html', 'htm', 'log', 'sql', 'ini', 'conf', 'ts', 'js', 'py', 'java', 'go', 'rs',
]);

/** 绝密 / 机密 / 密级声明：命中即阻断上传。 */
const BLOCK_MARKERS: Array<{ pattern: RegExp; label: string }> = [
  { pattern: /绝密/g, label: '密级标记「绝密」' },
  { pattern: /机密/g, label: '密级标记「机密」' },
  { pattern: /保密等级|密级\s*[:：]/g, label: '密级声明' },
  { pattern: /商业秘密/g, label: '商业秘密标记' },
  { pattern: /TOP\s?SECRET/gi, label: 'TOP SECRET' },
  { pattern: /CONFIDENTIAL/gi, label: 'CONFIDENTIAL' },
];

/** 「秘密」单独出现更可能是普通措辞，只告警不阻断。 */
const WARN_MARKERS: Array<{ pattern: RegExp; label: string }> = [
  { pattern: /秘密/g, label: '「秘密」字样' },
  { pattern: /INTERNAL\s+ONLY/gi, label: 'INTERNAL ONLY' },
];

const ID_CARD_RE = /(?<![0-9])\d{17}[\dXx](?![0-9])/g;
const BANK_CARD_RE = /(?<![0-9])\d{16,19}(?![0-9])/g;
const PHONE_RE = /(?<![0-9])1[3-9]\d{9}(?![0-9])/g;

const ID_WEIGHTS = [7, 9, 10, 5, 8, 4, 2, 1, 6, 3, 7, 9, 10, 5, 8, 4, 2];
const ID_CHECK = ['1', '0', 'X', '9', '8', '7', '6', '5', '4', '3', '2'];

/** 18 位号码按模 11 校验，避免把订单号、批次号当成身份证号误拦。 */
export function isValidIdCard(raw: string): boolean {
  if (!/^\d{17}[\dXx]$/.test(raw)) return false;
  let sum = 0;
  for (let i = 0; i < 17; i += 1) {
    const digit = Number(raw[i]);
    if (!Number.isFinite(digit)) return false;
    sum += digit * (ID_WEIGHTS[i] ?? 0);
  }
  return (ID_CHECK[sum % 11] ?? '') === raw[17]!.toUpperCase();
}

function extensionOf(name: string): string {
  const idx = name.lastIndexOf('.');
  return idx > 0 ? name.slice(idx + 1).toLowerCase() : '';
}

/** 二进制（如 docx/pdf 被当成文本读出）不做文本扫描，避免乱码误判。 */
export function looksTextual(name: string, text: string): boolean {
  if (!text) return false;
  if (TEXT_EXTENSIONS.has(extensionOf(name))) return true;
  if (text.includes('\u0000')) return false;
  let printable = 0;
  const sample = text.slice(0, 4096);
  for (const ch of sample) {
    const code = ch.codePointAt(0) ?? 0;
    if (code === 9 || code === 10 || code === 13 || code >= 32) printable += 1;
  }
  return sample.length > 0 && printable / sample.length >= 0.9;
}

function collectMarkers(source: string, markers: Array<{ pattern: RegExp; label: string }>): string[] {
  const hits: string[] = [];
  for (const marker of markers) {
    const count = (source.match(marker.pattern) ?? []).length;
    if (count > 0) hits.push(`${marker.label}×${count}`);
  }
  return hits;
}

/** 去掉已识别的身份证号片段，避免 18 位数字同时被当成银行卡号重复计数。 */
function maskIdCards(text: string): { masked: string; count: number } {
  let count = 0;
  const masked = text.replace(ID_CARD_RE, (raw) => {
    if (!isValidIdCard(raw)) return raw;
    count += 1;
    return ' '.repeat(raw.length);
  });
  return { masked, count };
}

function countMatches(text: string, re: RegExp): number {
  const global = new RegExp(re.source, re.flags.includes('g') ? re.flags : `${re.flags}g`);
  return (text.match(global) ?? []).length;
}

export function inspectUpload(input: { name?: string | null; text?: string | null }): UploadInspection {
  const name = String(input.name ?? '').slice(0, 255);
  const rawText = String(input.text ?? '');
  const hits: string[] = [];

  const nameBlock = collectMarkers(name, BLOCK_MARKERS);
  const nameWarn = collectMarkers(name, WARN_MARKERS);
  hits.push(...nameBlock, ...nameWarn);

  const scanText = rawText && looksTextual(name, rawText) ? rawText.slice(0, 2_000_000) : '';
  const textBlock = collectMarkers(scanText, BLOCK_MARKERS);
  const textWarn = collectMarkers(scanText, WARN_MARKERS);
  hits.push(...textBlock, ...textWarn);

  const { masked, count: idCount } = maskIdCards(scanText);
  if (idCount > 0) hits.push(`身份证号×${idCount}`);
  const bankCount = countMatches(masked, BANK_CARD_RE);
  if (bankCount > 0) hits.push(`银行卡号×${bankCount}`);
  const phoneCount = countMatches(masked, PHONE_RE);
  if (phoneCount > 0) hits.push(`手机号×${phoneCount}`);

  const blocked = nameBlock.length > 0 || textBlock.length > 0 || idCount > 0;
  const warned = hits.length > 0;
  if (blocked) {
    return {
      allowed: false,
      level: 'block',
      reason: `已阻止上传：${hits.join('、')}。请先去标识或脱敏后再添加，或在授权目录内改用脱敏副本。`,
      hits,
    };
  }
  if (warned) {
    return {
      allowed: true,
      level: 'warn',
      reason: `检测到敏感性信息（${hits.join('、')}），仍可上传；命中的只是类型与数量。`,
      hits,
    };
  }
  return { allowed: true, level: 'ok', reason: '未检测到密级标记、身份证号或批量联系方式', hits: [] };
}
