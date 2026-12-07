export type ScanSeverity = 'high' | 'medium' | 'low';

export interface ScanFinding {
  rule: string;
  severity: ScanSeverity;
  line: number;
  message: string;
  excerpt: string;
}

export interface SecurityScanReport {
  passed: boolean;
  ruleVersion: string;
  scannedAt: string;
  findings: ScanFinding[];
}

interface ScanRule {
  id: string;
  severity: ScanSeverity;
  pattern: RegExp;
  message: string;
}

const PUBLIC_HOSTS = [
  'unpkg\\.com',
  'jsdelivr\\.net',
  'cdnjs\\.cloudflare\\.com',
  'cdn\\.bootcdn\\.net',
  'googleapis\\.com',
  'gstatic\\.com',
  'fonts\\.google\\.com',
  'bootstrapcdn\\.com',
  'jquery\\.com',
  'amazonaws\\.com',
  'cloudfront\\.net',
  'githubusercontent\\.com',
  'raw\\.github\\.com',
];

/** Static security scanner for SKILL.md / manifest text (intranet only). */
const RULES: ScanRule[] = [
  {
    id: 'network.curl',
    severity: 'high',
    pattern: /\bcurl(?:\.exe)?\b/i,
    message: '检测到 curl 网络调用（可能外传数据）',
  },
  {
    id: 'network.wget',
    severity: 'high',
    pattern: /\bwget(?:\.exe)?\b/i,
    message: '检测到 wget 网络调用（可能外传数据）',
  },
  {
    id: 'shell.powershell_encoded',
    severity: 'high',
    pattern: /\b(?:powershell|pwsh)(?:\.exe)?\b[^\n]{0,80}?\s-(?:e|en|enc|encodedcommand)\b/i,
    message: '检测到 PowerShell 编码命令执行',
  },
  {
    id: 'js.eval',
    severity: 'high',
    pattern: /\beval\s*\(|\bnew\s+Function\s*\(/,
    message: '检测到 eval / new Function 动态代码执行',
  },
  {
    id: 'shell.arbitrary_shell',
    severity: 'high',
    pattern: /child_process[^\n]{0,40}\bexec(?:Sync)?\s*\(|shell\s*:\s*true/i,
    message: '检测到任意 Shell 执行模式',
  },
  {
    id: 'secret.hardcoded',
    severity: 'high',
    pattern: /\b(?:api[_-]?key|secret|password|passwd|access[_-]?token|private[_-]?key)\b\s*[:=]\s*["'][^"'\s]{8,}["']/i,
    message: '检测到疑似硬编码密钥/口令',
  },
  {
    id: 'network.public_cdn',
    severity: 'high',
    pattern: new RegExp(`https?://[^\\s"']*(?:${PUBLIC_HOSTS.join('|')})`, 'i'),
    message: '检测到外部公有 CDN / 云存储外链（内网部署红线）',
  },
  {
    id: 'network.public_url',
    severity: 'medium',
    pattern: /https?:\/\/(?!(?:localhost|127\.0\.0\.1|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(?:1[6-9]|2\d|3[01])\.\d+\.\d+|[a-z0-9.-]+\.internal)[:/])[a-z0-9.-]+\.[a-z]{2,}/i,
    message: '检测到非内网域名 URL，需人工复核',
  },
  {
    id: 'filesystem.absolute_path',
    severity: 'medium',
    pattern: /\b[A-Za-z]:\\Users\\[^\\\s]+/,
    message: '检测到本机用户绝对路径',
  },
];

export function scanText(text: string, now = new Date()): SecurityScanReport {
  const findings: ScanFinding[] = [];
  const lines = (text ?? '').split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    for (const rule of RULES) {
      const m = rule.pattern.exec(line);
      if (!m) continue;
      findings.push({
        rule: rule.id,
        severity: rule.severity,
        line: i + 1,
        message: rule.message,
        excerpt: line.length > 200 ? `${line.slice(0, 200)}…` : line,
      });
    }
  }
  return {
    passed: !findings.some((f) => f.severity === 'high'),
    ruleVersion: '1.0.0',
    scannedAt: now.toISOString(),
    findings,
  };
}
