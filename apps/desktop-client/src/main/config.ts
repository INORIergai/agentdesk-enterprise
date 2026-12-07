import { app } from 'electron';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { EffectivePolicy } from '@agentdesk/shared-types';
import { mergePolicies } from './policy/policy-merge';

export const IS_MOCK = process.env.AGENTDESK_MOCK === '1';
// 默认指向同机 Docker 网关（Nginx :80，反代 /api、/ws、/ota 到 control-plane）。
// 开发直连控制面时可用 AGENTDESK_CONTROL_PLANE_URL=http://localhost:3001 覆盖。
export const DEFAULT_CONTROL_PLANE_URL =
  process.env.AGENTDESK_CONTROL_PLANE_URL?.replace(/\/+$/, '') || 'http://localhost';

interface ClientConfig {
  controlPlaneUrl: string;
  updateUrl?: string;
  deviceId?: string;
}

function configPath(): string {
  return path.join(app.getPath('userData'), 'client-config.json');
}

export function readClientConfig(): ClientConfig {
  try {
    const parsed = JSON.parse(fs.readFileSync(configPath(), 'utf8')) as ClientConfig;
    return {
      controlPlaneUrl: parsed.controlPlaneUrl || DEFAULT_CONTROL_PLANE_URL,
      updateUrl: parsed.updateUrl,
      deviceId: parsed.deviceId
    };
  } catch {
    return { controlPlaneUrl: DEFAULT_CONTROL_PLANE_URL };
  }
}

export function writeClientConfig(patch: Partial<ClientConfig>): ClientConfig {
  const next = { ...readClientConfig(), ...patch };
  try {
    fs.mkdirSync(path.dirname(configPath()), { recursive: true });
    fs.writeFileSync(configPath(), JSON.stringify(next, null, 2), 'utf8');
  } catch {
    // Configuration persistence is best effort; runtime defaults remain valid.
  }
  return next;
}

export function getDeviceId(): string {
  const existing = readClientConfig().deviceId;
  if (existing) return existing;
  const deviceId = crypto.randomUUID();
  writeClientConfig({ deviceId });
  return deviceId;
}

export function getControlPlaneUrl(): string {
  return readClientConfig().controlPlaneUrl;
}

export function getUpdateUrl(): string {
  const config = readClientConfig();
  return (config.updateUrl || `${config.controlPlaneUrl}/api/ota`).replace(/\/+$/, '') + '/';
}

export const MOCK_USER = {
  id: 'u-1001',
  name: 'demo.employee',
  email: 'demo.employee@corp.local',
  role: 'employee' as const,
  departmentId: 'dept-dx',
  departmentName: '数字化推进部'
};

export const MOCK_POLICY: EffectivePolicy = mergePolicies({
  version: 12,
  company: {
    policy: {
      'llm.gatewayUrl': 'https://litellm.corp.local/v1',
      'cli.allowShell': false,
      'browser.domainAllowlist': ['*.corp.local', 'sfdx-intranet.corp.local', 'dify.corp.local'],
      'bug.autoRedact': true,
      'workspace.requireOutputDir': true
    },
    lockedFields: ['llm.gatewayUrl', 'cli.allowShell', 'browser.domainAllowlist']
  },
  department: {
    policy: {
      'llm.defaultModel': 'private/qwen-max-intranet',
      'cli.allowlist': ['python', 'git'],
      'update.channel': 'stable'
    }
  },
  user: {
    policy: {
      'bug.autoReport': true
    }
  }
});

export const MOCK_FOLDERS = ['D:\\DX_Projects\\2026_Q4', 'E:\\智能工厂立项台账'];

export const MOCK_NOTICES = [
  {
    id: 'notice-2026-001',
    title: '客户端安全基线更新',
    content: '本周六 22:00 - 24:00 将下发新的托管策略（浏览器域名白名单与自动脱敏），在线客户端将热重载，无需重启。',
    displayType: 'banner' as const,
    severity: 'info' as const,
    targetScope: 'all' as const,
    targetDeptIds: [],
    status: 'active' as const,
    publishedAt: new Date().toISOString(),
    recalledAt: null,
    expiresAt: null
  },
  {
    id: 'notice-2026-002',
    title: 'Q4 课题初审高峰期提醒',
    content: '本周五 18:00 前请完成新版客户端升级，旧版本将在下周停止接收后台任务。',
    displayType: 'modal' as const,
    severity: 'warning' as const,
    targetScope: 'departments' as const,
    targetDeptIds: ['dept-dx'],
    status: 'active' as const,
    publishedAt: new Date().toISOString(),
    recalledAt: null,
    expiresAt: null
  },
  {
    id: 'notice-2026-003',
    title: '本地沙箱执行提醒',
    content: '检测到 2 个后台任务已完成，交付物已写入授权目录下的 _agent_output/ 隔离目录。',
    displayType: 'tray' as const,
    severity: 'info' as const,
    targetScope: 'all' as const,
    targetDeptIds: [],
    status: 'active' as const,
    publishedAt: new Date().toISOString(),
    recalledAt: null,
    expiresAt: null
  }
];
