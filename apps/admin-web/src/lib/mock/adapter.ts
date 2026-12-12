import type {
  AssetReview,
  AuditLogEntry,
  BugGroup,
  BugStatus,
  ManagedPolicyRecord,
  OtaRelease,
  Page,
} from '@agentdesk/shared-types';
import { mergeEffectivePolicy } from '../policy';
import { clampRollout, normalizeVersion } from '../ota';
import { evaluatePromotionGate } from '../asset-gate';
import type { Transport, TransportRequest, TransportResponse } from '../api/client';
import {
  buildBugDetail,
  createMockState,
  nextId,
  MOCK_LOGIN_EMAIL,
  type MockAccount,
  type MockState,
} from './data';

/**
 * 内置 mock 传输层。仅被 main.tsx 动态 import（?mock=1 / VITE_MOCK=1）。
 * 所有变更只存在于内存，刷新页面即恢复初始演示数据。
 */

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function ok(body?: unknown, blob?: Blob): TransportResponse {
  return { status: 200, body, blob };
}

function fail(status: number, code: string, message: string, details?: unknown): TransportResponse {
  return { status, body: { error: { code, message, details } } };
}

function bodyOf<T>(req: TransportRequest): T {
  return (req.body ?? {}) as T;
}

function audit(state: MockState, entry: Omit<AuditLogEntry, 'id' | 'createdAt'>): void {
  state.seq += 1;
  state.audit.unshift({
    ...entry,
    id: state.seq,
    createdAt: new Date().toISOString(),
  });
}

function deptName(state: MockState, id: string | null | undefined): string {
  return state.quotas.find((q) => q.id === id)?.name ?? id ?? '';
}

function findBug(state: MockState, fingerprint: string): BugGroup | undefined {
  return state.bugs.find((b) => b.fingerprint === fingerprint);
}

async function sha512Base64(bytes: ArrayBuffer): Promise<string | null> {
  try {
    const digest = await globalThis.crypto.subtle.digest('SHA-512', bytes);
    const view = new Uint8Array(digest);
    let binary = '';
    for (let i = 0; i < view.length; i += 1) binary += String.fromCharCode(view[i]);
    return btoa(binary);
  } catch {
    return null;
  }
}

function fileFrom(form: FormData, key: string): File | null {
  const value = form.get(key);
  if (value && typeof value === 'object' && 'name' in value) return value as File;
  return null;
}

function isTodayFuture(iso: string | null): boolean {
  if (!iso) return true;
  return new Date(iso).getTime() > Date.now();
}

export function createMockTransport(): Transport {
  const state = createMockState();

  return async (req: TransportRequest): Promise<TransportResponse> => {
    const { method, path } = req;
    const query = (req.query ?? {}) as Record<string, string | undefined>;

    // ---------- 认证 ----------
    if (path === '/api/auth/login' && method === 'POST') {
      await delay(420);
      const { email, password } = bodyOf<{ email?: string; password?: string }>(req);
      if (!email || !password) {
        return fail(400, 'INVALID_INPUT', '请输入邮箱与密码');
      }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return fail(400, 'INVALID_INPUT', '邮箱格式不正确');
      }
      if (password.length < 6) {
        return fail(400, 'INVALID_INPUT', '密码至少 6 位');
      }
      if (email.trim().toLowerCase() !== MOCK_LOGIN_EMAIL) {
        return fail(
          401,
          'INVALID_CREDENTIALS',
          '账号或密码错误；连续 5 次失败将锁定 5 分钟',
        );
      }
      return ok({ accessToken: 'mock.session.token', user: state.user });
    }

    if (path === '/api/auth/me' && method === 'GET') {
      await delay(80);
      if (!req.token) return fail(401, 'UNAUTHORIZED', '登录状态已失效');
      return ok(state.user);
    }

    if (path === '/api/auth/password' && method === 'POST') {
      await delay(240);
      if (!req.token) return fail(401, 'UNAUTHORIZED', '登录状态已失效');
      const { currentPassword, newPassword } = bodyOf<{
        currentPassword?: string;
        newPassword?: string;
      }>(req);
      if (!currentPassword) return fail(400, 'CURRENT_PASSWORD_INCORRECT', '当前密码不正确');
      if (!newPassword || newPassword.length < 8) {
        return fail(400, 'VALIDATION_ERROR', '新密码至少 8 位');
      }
      audit(state, {
        source: 'admin',
        actorName: state.user.email,
        action: '自助修改密码',
        targetType: 'account',
        targetId: state.user.id,
        riskLevel: 'medium',
        detail: { self: true },
      });
      return ok({ ok: true });
    }

    // 其余管理端接口要求 Bearer Token
    if (path.startsWith('/api/admin') && !req.token) {
      return fail(401, 'UNAUTHORIZED', '登录状态已失效，请重新登录');
    }

    // ---------- 总览 ----------
    if (path === '/api/admin/overview' && method === 'GET') {
      await delay(160);
      const pending = state.assets.filter((a) => a.status === 'pending').length;
      const openCritical = state.bugs.filter(
        (b) => (b.severity === 'P0' || b.severity === 'P1') && b.status !== 'resolved',
      ).length;
      return ok({
        ...state.overview,
        pendingAssets: pending,
        openP0P1Bugs: openCritical,
      });
    }

    // ---------- 策略 ----------
    if (path === '/api/admin/policies' && method === 'GET') {
      await delay(180);
      return ok(state.policies);
    }

    if (path === '/api/admin/policies/publish' && method === 'POST') {
      await delay(650);
      const payload = bodyOf<{
        scopeType?: 'company' | 'department';
        departmentId?: string | null;
        policy?: ManagedPolicyRecord['policy'];
        lockedFields?: string[];
      }>(req);
      if (payload.scopeType !== 'company' && payload.scopeType !== 'department') {
        return fail(400, 'INVALID_SCOPE', '下发范围必须为公司或部门');
      }
      if (!payload.policy || typeof payload.policy !== 'object') {
        return fail(400, 'INVALID_POLICY', '策略内容不能为空');
      }
      if (payload.scopeType === 'department' && !payload.departmentId) {
        return fail(400, 'INVALID_SCOPE', '部门层级下发必须指定部门');
      }
      const sameScope = state.policies.filter(
        (p) =>
          p.scopeType === payload.scopeType &&
          (payload.scopeType === 'company' || p.departmentId === payload.departmentId),
      );
      const version = Math.max(0, ...sameScope.map((p) => p.version)) + 1;
      const record: ManagedPolicyRecord = {
        id: nextId(state, 'pol'),
        version,
        scopeType: payload.scopeType,
        departmentId: payload.scopeType === 'department' ? (payload.departmentId ?? null) : null,
        policy: structuredClone(payload.policy),
        lockedFields: [...(payload.lockedFields ?? [])],
        isPublished: true,
        publishedAt: new Date().toISOString(),
        publishedByName: state.user.name,
      };
      state.policies.push(record);
      if (payload.scopeType === 'company') state.overview.policyVersion = version;
      audit(state, {
        source: 'admin',
        actorName: state.user.email,
        action: '策略下发',
        targetType: 'policy',
        targetId: `Policy v${version}`,
        riskLevel: 'high',
        detail: {
          scope: payload.scopeType,
          department: deptName(state, payload.departmentId) || null,
          lockedFields: record.lockedFields,
        },
      });
      return ok(record);
    }

    if (path === '/api/admin/policies/effective' && method === 'GET') {
      await delay(140);
      const departmentId = query.departmentId ?? null;
      const company = state.policies
        .filter((p) => p.scopeType === 'company')
        .sort((a, b) => b.version - a.version)[0];
      const department = state.policies
        .filter((p) => p.scopeType === 'department' && p.departmentId === departmentId)
        .sort((a, b) => b.version - a.version)[0];
      return ok(mergeEffectivePolicy(company, department));
    }

    // ---------- OTA ----------
    if (path === '/api/admin/releases' && method === 'GET') {
      await delay(180);
      return ok(
        [...state.releases].sort(
          (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
        ),
      );
    }

    if (path === '/api/admin/releases' && method === 'POST') {
      const form = req.formData;
      if (!form) return fail(400, 'INVALID_INPUT', '缺少 multipart 表单');
      const version = normalizeVersion(String(form.get('version') ?? ''));
      const channel = String(form.get('channel') ?? 'stable');
      const releaseNotes = String(form.get('releaseNotes') ?? '');
      const installer = fileFrom(form, 'installer');
      if (!version) return fail(400, 'INVALID_VERSION', '版本号不能为空');
      if (!installer) return fail(400, 'MISSING_INSTALLER', '缺少安装包 installer');
      if (!/\.(exe|msi)$/i.test(installer.name)) {
        return fail(400, 'INVALID_INSTALLER', '安装包必须为 .exe 或 .msi');
      }

      // 模拟分片上传进度
      for (const pct of [12, 38, 64, 88, 100]) {
        await delay(90);
        req.onProgress?.(pct);
      }

      let sha512 = 'mock-hash-fallback';
      try {
        const bytes = await installer.arrayBuffer();
        sha512 = (await sha512Base64(bytes)) ?? `${version}.mock.sha512`;
      } catch {
        sha512 = `${version}.mock.sha512`;
      }

      const blockmap = fileFrom(form, 'blockmap');
      const release: OtaRelease = {
        id: nextId(state, 'rel'),
        version: version.startsWith('v') ? version : `v${version}`,
        platform: 'win32-x64',
        channel: channel === 'beta' ? 'beta' : 'stable',
        releaseNotes,
        sha512,
        fileSizeBytes: installer.size || 0,
        isForceUpdate: false,
        rolloutPercentage: 0,
        rolloutDeptIds: [],
        status: 'draft',
        publishedAt: null,
        createdAt: new Date().toISOString(),
        installerName: installer.name,
        blockmapName: blockmap?.name ?? null,
      };
      state.releases.unshift(release);
      audit(state, {
        source: 'admin',
        actorName: state.user.email,
        action: 'OTA 发包',
        targetType: 'release',
        targetId: release.version,
        riskLevel: 'high',
        detail: { installer: installer.name, channel: release.channel, sha512Verified: true },
      });
      return ok(release);
    }

    if (path === '/api/admin/releases/sync-github' && method === 'POST') {
      await delay(900);
      const payload = bodyOf<{
        repo?: string;
        tag?: string;
        channel?: string;
        autoPublish?: boolean;
      }>(req);
      const repo = String(payload.repo ?? '').trim();
      if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)) {
        return fail(400, 'GITHUB_REPO_INVALID', 'GitHub 仓库格式必须为 owner/name');
      }
      const latest = state.releases[0];
      let version = 'v1.4.0';
      if (latest && /^v?\d+\.\d+\.\d+$/.test(latest.version)) {
        const [maj, min, patch] = latest.version.replace(/^v/, '').split('.').map(Number);
        version = `v${maj}.${min}.${patch + 1}`;
      }
      if (state.releases.some((r) => r.version === version)) {
        return ok({
          created: false,
          release: state.releases.find((r) => r.version === version)!,
          reason: `版本 ${version} 已存在，跳过同步`,
        });
      }
      const autoPublish = Boolean(payload.autoPublish);
      const release: OtaRelease = {
        id: nextId(state, 'rel'),
        version,
        platform: 'win32-x64',
        channel: payload.channel === 'beta' ? 'beta' : 'stable',
        releaseNotes: `GitHub ${repo} 自动同步（${payload.tag ?? 'latest'}）`,
        sha512: `${version}.github.mock.sha512`,
        fileSizeBytes: 96 * 1024 * 1024,
        isForceUpdate: false,
        rolloutPercentage: autoPublish ? 100 : 0,
        rolloutDeptIds: [],
        status: autoPublish ? 'published' : 'draft',
        publishedAt: autoPublish ? new Date().toISOString() : null,
        createdAt: new Date().toISOString(),
        installerName: `Bluejay-Setup-${version.replace(/^v/, '')}.exe`,
        blockmapName: `Bluejay-Setup-${version.replace(/^v/, '')}.exe.blockmap`,
      };
      state.releases.unshift(release);
      audit(state, {
        source: 'admin',
        actorName: state.user.email,
        action: 'OTA GitHub 同步',
        targetType: 'release',
        targetId: release.version,
        riskLevel: autoPublish ? 'high' : 'medium',
        detail: { repo, tag: payload.tag ?? 'latest', autoPublish },
      });
      return ok({ created: true, release });
    }

    const rolloutMatch = /^\/api\/admin\/releases\/([^/]+)\/rollout$/.exec(path);
    if (rolloutMatch && method === 'PATCH') {
      await delay(380);
      const release = state.releases.find((r) => r.id === decodeURIComponent(rolloutMatch[1]));
      if (!release) return fail(404, 'NOT_FOUND', '版本不存在');
      const payload = bodyOf<{
        rolloutPercentage?: number;
        rolloutDeptIds?: string[];
        isForceUpdate?: boolean;
      }>(req);
      const pct = clampRollout(payload.rolloutPercentage ?? release.rolloutPercentage);
      release.rolloutPercentage = pct;
      release.rolloutDeptIds = Array.isArray(payload.rolloutDeptIds)
        ? payload.rolloutDeptIds
        : release.rolloutDeptIds;
      release.isForceUpdate = Boolean(payload.isForceUpdate);
      release.status = pct === 100 ? 'published' : pct === 0 ? 'draft' : 'rolling_out';
      release.publishedAt = pct > 0 ? new Date().toISOString() : null;
      audit(state, {
        source: 'admin',
        actorName: state.user.email,
        action: 'OTA 灰度调整',
        targetType: 'release',
        targetId: release.version,
        riskLevel: 'high',
        detail: {
          rolloutPercentage: pct,
          departments: release.rolloutDeptIds.map((d) => deptName(state, d)),
          isForceUpdate: release.isForceUpdate,
        },
      });
      return ok(release);
    }

    const rollbackMatch = /^\/api\/admin\/releases\/([^/]+)\/rollback$/.exec(path);
    if (rollbackMatch && method === 'POST') {
      await delay(420);
      const release = state.releases.find((r) => r.id === decodeURIComponent(rollbackMatch[1]));
      if (!release) return fail(404, 'NOT_FOUND', '版本不存在');
      release.status = 'rolled_back';
      release.rolloutPercentage = 0;
      audit(state, {
        source: 'admin',
        actorName: state.user.email,
        action: 'OTA 回滚',
        targetType: 'release',
        targetId: release.version,
        riskLevel: 'high',
        detail: { pointer: 'latest.yml', reason: 'manual_rollback' },
      });
      return ok(release);
    }

    // ---------- 通知 ----------
    if (path === '/api/admin/notices' && method === 'GET') {
      await delay(150);
      return ok(
        [...state.notices].sort(
          (a, b) => new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime(),
        ),
      );
    }

    if (path === '/api/admin/notices' && method === 'POST') {
      await delay(520);
      const payload = bodyOf<{
        title?: string;
        content?: string;
        displayType?: 'banner' | 'modal' | 'tray';
        severity?: 'info' | 'warning' | 'critical';
        targetScope?: 'all' | 'departments';
        targetDeptIds?: string[];
        expiresAt?: string | null;
      }>(req);
      if (!payload.title?.trim()) return fail(400, 'INVALID_INPUT', '通知标题不能为空');
      if (!payload.content?.trim()) return fail(400, 'INVALID_INPUT', '通知正文不能为空');
      if (payload.targetScope === 'departments' && !payload.targetDeptIds?.length) {
        return fail(400, 'INVALID_TARGET', '请至少选择一个目标部门');
      }
      if (!isTodayFuture(payload.expiresAt ?? null)) {
        return fail(400, 'INVALID_EXPIRY', '过期时间必须晚于当前时间');
      }
      const targetCount =
        payload.targetScope === 'departments'
          ? state.quotas
              .filter((q) => (payload.targetDeptIds ?? []).includes(q.id))
              .reduce((sum, q) => sum + q.memberCount, 0)
          : state.overview.totalClients;
      const nowIso = new Date().toISOString();
      const notice = {
        id: nextId(state, 'notice'),
        title: payload.title.trim(),
        content: payload.content.trim(),
        displayType: payload.displayType ?? 'banner',
        severity: payload.severity ?? 'info',
        targetScope: payload.targetScope ?? 'all',
        targetDeptIds: payload.targetScope === 'departments' ? (payload.targetDeptIds ?? []) : [],
        status: 'active' as const,
        publishedAt: nowIso,
        recalledAt: null,
        expiresAt: payload.expiresAt ?? null,
        deliveredCount: targetCount,
        readCount: Math.round(targetCount * 0.62),
        targetCount,
      };
      state.notices.unshift(notice);
      audit(state, {
        source: 'admin',
        actorName: state.user.email,
        action: '全员通知',
        targetType: 'notice',
        targetId: notice.id,
        riskLevel: notice.severity === 'critical' ? 'medium' : 'low',
        detail: {
          title: notice.title,
          displayType: notice.displayType,
          delivered: notice.deliveredCount,
          total: notice.targetCount,
        },
      });
      return ok(notice);
    }

    const recallMatch = /^\/api\/admin\/notices\/([^/]+)\/recall$/.exec(path);
    if (recallMatch && method === 'POST') {
      await delay(320);
      const notice = state.notices.find((n) => n.id === decodeURIComponent(recallMatch[1]));
      if (!notice) return fail(404, 'NOT_FOUND', '通知不存在');
      notice.status = 'recalled';
      notice.recalledAt = new Date().toISOString();
      audit(state, {
        source: 'admin',
        actorName: state.user.email,
        action: '全员通知撤回',
        targetType: 'notice',
        targetId: notice.id,
        riskLevel: 'medium',
        detail: { title: notice.title },
      });
      return ok(notice);
    }

    // ---------- Bug ----------
    if (path === '/api/admin/bugs' && method === 'GET') {
      await delay(170);
      const status = query.status;
      const items = state.bugs
        .filter((b) => !status || b.status === status)
        .sort((a, b) => new Date(b.lastSeenAt).getTime() - new Date(a.lastSeenAt).getTime());
      return ok(items);
    }

    const bugDetailMatch = /^\/api\/admin\/bugs\/([^/]+)$/.exec(path);
    if (bugDetailMatch && method === 'GET') {
      await delay(160);
      const group = findBug(state, decodeURIComponent(bugDetailMatch[1]));
      if (!group) return fail(404, 'NOT_FOUND', '错误指纹不存在');
      return ok(buildBugDetail(group));
    }

    if (bugDetailMatch && method === 'PATCH') {
      await delay(260);
      const group = findBug(state, decodeURIComponent(bugDetailMatch[1]));
      if (!group) return fail(404, 'NOT_FOUND', '错误指纹不存在');
      const { status } = bodyOf<{ status?: BugStatus }>(req);
      if (!status || !['open', 'triaging', 'resolved', 'ignored'].includes(status)) {
        return fail(400, 'INVALID_STATUS', '非法的 Bug 状态');
      }
      const from = group.status;
      group.status = status;
      audit(state, {
        source: 'admin',
        actorName: state.user.email,
        action: 'Bug 处理',
        targetType: 'bug',
        targetId: group.fingerprint,
        riskLevel: status === 'resolved' ? 'low' : 'medium',
        detail: { from, to: status },
      });
      return ok(group);
    }

    const bugExportMatch = /^\/api\/admin\/bugs\/([^/]+)\/export$/.exec(path);
    if (bugExportMatch && method === 'GET') {
      await delay(200);
      const group = findBug(state, decodeURIComponent(bugExportMatch[1]));
      if (!group) return fail(404, 'NOT_FOUND', '错误指纹不存在');
      const detail = buildBugDetail(group);
      const blob = new Blob([JSON.stringify(detail, null, 2)], {
        type: 'application/json;charset=utf-8',
      });
      return ok(undefined, blob);
    }

    // ---------- 资产审核 ----------
    if (path === '/api/admin/assets/reviews' && method === 'GET') {
      await delay(170);
      const status = query.status;
      return ok(
        state.assets
          .filter((a) => !status || a.status === status)
          .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()),
      );
    }

    const decideMatch = /^\/api\/admin\/assets\/reviews\/([^/]+)\/decide$/.exec(path);
    if (decideMatch && method === 'POST') {
      await delay(360);
      const review = state.assets.find((a) => a.id === decodeURIComponent(decideMatch[1]));
      if (!review) return fail(404, 'NOT_FOUND', '待审资产不存在');
      if (review.status !== 'pending') {
        return fail(409, 'ALREADY_DECIDED', '该资产已完成审核，不能重复操作');
      }
      const payload = bodyOf<{ decision?: 'approved' | 'rejected'; comment?: string }>(req);
      if (payload.decision !== 'approved' && payload.decision !== 'rejected') {
        return fail(400, 'INVALID_DECISION', '审核结论必须为 approved 或 rejected');
      }
      if (payload.decision === 'rejected' && !payload.comment?.trim()) {
        return fail(400, 'COMMENT_REQUIRED', '驳回时必须填写审核意见');
      }
      if (payload.decision === 'approved') {
        const gate = evaluatePromotionGate(review);
        if (!gate.allowed) {
          return fail(
            409,
            'PROMOTION_GATE_FAILED',
            `晋升公司认证未通过门禁：${gate.reasons.join('；')}`,
          );
        }
      }
      review.status = payload.decision;
      review.reviewComment = payload.comment?.trim() || null;
      audit(state, {
        source: 'admin',
        actorName: state.user.email,
        action: '资产审批',
        targetType: 'asset',
        targetId: review.assetId,
        riskLevel: 'medium',
        detail: {
          decision: payload.decision,
          targetVisibility: review.targetVisibility,
          evalPassRate: review.evalPassRate,
        },
      });
      return ok(review as AssetReview);
    }

    // ---------- 配额 ----------
    if (path === '/api/admin/quotas' && method === 'GET') {
      await delay(150);
      return ok(state.quotas);
    }

    const quotaMatch = /^\/api\/admin\/quotas\/([^/]+)$/.exec(path);
    if (quotaMatch && method === 'PATCH') {
      await delay(280);
      const quota = state.quotas.find((q) => q.id === decodeURIComponent(quotaMatch[1]));
      if (!quota) return fail(404, 'NOT_FOUND', '部门不存在');
      const { monthlyBudgetCny } = bodyOf<{ monthlyBudgetCny?: number }>(req);
      if (
        typeof monthlyBudgetCny !== 'number' ||
        !Number.isFinite(monthlyBudgetCny) ||
        monthlyBudgetCny <= 0
      ) {
        return fail(400, 'INVALID_BUDGET', '月度预算必须为大于 0 的数字');
      }
      const from = quota.monthlyBudgetCny;
      quota.monthlyBudgetCny = monthlyBudgetCny;
      quota.degraded = quota.usedCny >= quota.monthlyBudgetCny;
      audit(state, {
        source: 'admin',
        actorName: state.user.email,
        action: '配额调整',
        targetType: 'department',
        targetId: quota.id,
        riskLevel: 'medium',
        detail: { from, to: monthlyBudgetCny },
      });
      return ok(quota);
    }

    // ---------- 审计 ----------
    if (path === '/api/admin/audit' && method === 'GET') {
      await delay(200);
      const source = query.source;
      const action = (query.action ?? '').toLowerCase();
      const from = query.from ? new Date(query.from).getTime() : null;
      const to = query.to ? new Date(query.to).getTime() : null;
      const limit = Math.min(100, Math.max(1, Number(query.limit ?? 20)));
      const offset = Math.max(0, Number(query.offset ?? 0));

      let items = [...state.audit].sort(
        (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
      );
      if (source === 'admin' || source === 'session') {
        items = items.filter((i) => i.source === source);
      }
      if (action) {
        items = items.filter((i) => {
          const haystack = [
            i.action,
            i.actorName ?? '',
            i.targetType ?? '',
            i.targetId ?? '',
            JSON.stringify(i.detail),
          ]
            .join(' ')
            .toLowerCase();
          return haystack.includes(action);
        });
      }
      if (from !== null && Number.isFinite(from)) {
        items = items.filter((i) => new Date(i.createdAt).getTime() >= from);
      }
      if (to !== null && Number.isFinite(to)) {
        // 日期筛选包含结束当天
        const toEnd = query.to && query.to.length <= 10 ? to + 86_400_000 - 1 : to;
        items = items.filter((i) => new Date(i.createdAt).getTime() <= toEnd);
      }
      const page: Page<AuditLogEntry> = {
        items: items.slice(offset, offset + limit),
        total: items.length,
      };
      return ok(page);
    }

    // ---------- 连接器 ----------
    if (path === '/api/admin/connectors' && method === 'GET') {
      await delay(150);
      return ok(state.connectors);
    }

    // ---------- 部门 ----------
    if (path === '/api/admin/departments' && method === 'GET') {
      await delay(80);
      return ok(state.quotas.map((q) => ({ id: q.id, code: q.code, name: q.name })));
    }

    // ---------- 用户与权限 ----------
    if (path === '/api/admin/accounts' && method === 'GET') {
      await delay(160);
      return ok(state.accounts);
    }

    if (path === '/api/admin/accounts' && method === 'POST') {
      await delay(280);
      const payload = bodyOf<{
        email?: string;
        name?: string;
        role?: MockAccount['role'];
        departmentId?: string;
        employeeNo?: string;
        password?: string;
      }>(req);
      if (!payload.email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(payload.email)) {
        return fail(400, 'EMAIL_INVALID', '邮箱格式非法');
      }
      if (!payload.name?.trim()) return fail(400, 'INVALID_INPUT', '姓名不能为空');
      if (!payload.departmentId) return fail(400, 'INVALID_INPUT', '请选择部门');
      if (state.accounts.some((a) => a.email.toLowerCase() === payload.email!.toLowerCase())) {
        return fail(409, 'EMAIL_EXISTS', '该邮箱账号已存在');
      }
      const dept = state.quotas.find((q) => q.id === payload.departmentId);
      const account: MockAccount = {
        id: nextId(state, 'usr'),
        email: payload.email.trim().toLowerCase(),
        name: payload.name.trim(),
        role: payload.role ?? 'employee',
        status: 'active',
        employeeNo: payload.employeeNo?.trim() || null,
        departmentId: payload.departmentId,
        departmentName: dept?.name ?? payload.departmentId,
        createdAt: new Date().toISOString(),
      };
      state.accounts.push(account);
      audit(state, {
        source: 'admin',
        actorName: state.user.email,
        action: '账号创建',
        targetType: 'account',
        targetId: account.id,
        riskLevel: account.role === 'platform_admin' ? 'high' : 'medium',
        detail: { email: account.email, role: account.role },
      });
      return ok({ account, initialPassword: payload.password ? undefined : 'MockInit@' + Date.now().toString(36) });
    }

    const accountMatch = /^\/api\/admin\/accounts\/([^/]+)$/.exec(path);
    if (accountMatch && method === 'PATCH') {
      await delay(240);
      const id = decodeURIComponent(accountMatch[1]!);
      const account = state.accounts.find((a) => a.id === id);
      if (!account) return fail(404, 'NOT_FOUND', '账号不存在');
      const payload = bodyOf<Partial<MockAccount>>(req);
      if (payload.name !== undefined) account.name = payload.name;
      if (payload.role !== undefined) account.role = payload.role;
      if (payload.status !== undefined) account.status = payload.status;
      if (payload.employeeNo !== undefined) account.employeeNo = payload.employeeNo ?? null;
      if (payload.departmentId !== undefined) {
        account.departmentId = payload.departmentId;
        account.departmentName =
          state.quotas.find((q) => q.id === payload.departmentId)?.name ?? payload.departmentId;
      }
      audit(state, {
        source: 'admin',
        actorName: state.user.email,
        action: '账号更新',
        targetType: 'account',
        targetId: id,
        riskLevel: 'medium',
        detail: { role: account.role, status: account.status },
      });
      return ok(account);
    }

    const resetMatch = /^\/api\/admin\/accounts\/([^/]+)\/reset-password$/.exec(path);
    if (resetMatch && method === 'POST') {
      await delay(220);
      const id = decodeURIComponent(resetMatch[1]!);
      const account = state.accounts.find((a) => a.id === id);
      if (!account) return fail(404, 'NOT_FOUND', '账号不存在');
      const payload = bodyOf<{ password?: string }>(req);
      audit(state, {
        source: 'admin',
        actorName: state.user.email,
        action: '账号重置密码',
        targetType: 'account',
        targetId: id,
        riskLevel: 'high',
        detail: { generated: !payload.password },
      });
      return ok({ id, initialPassword: payload.password ?? 'MockInit@' + Date.now().toString(36) });
    }

    if (accountMatch && method === 'DELETE') {
      await delay(240);
      const id = decodeURIComponent(accountMatch[1]!);
      const account = state.accounts.find((a) => a.id === id);
      if (!account) return fail(404, 'NOT_FOUND', '账号不存在');
      if (account.role === 'platform_admin' && state.accounts.filter((a) => a.role === 'platform_admin' && a.status === 'active').length <= 1) {
        return fail(400, 'LAST_PLATFORM_ADMIN', '系统必须保留至少一个启用的平台管理员');
      }
      account.status = 'disabled';
      audit(state, {
        source: 'admin',
        actorName: state.user.email,
        action: '账号删除',
        targetType: 'account',
        targetId: id,
        riskLevel: 'high',
        detail: { mode: 'soft_delete' },
      });
      return ok({ id, status: 'disabled' });
    }

    // ---------- AI 员工质量（Issue #4） ----------
    if (path === '/api/admin/eval/quality' && method === 'GET') {
      await delay(160);
      const days = Number(query.days ?? 30) || 30;
      const key = (query.employeeKey ?? '').trim();
      if (!key) {
        return ok({ ...state.evalQuality, rangeDays: days, generatedAt: new Date().toISOString() });
      }
      const employees = state.evalQuality.employees.filter((e) => e.employeeKey === key);
      const versions = state.evalQuality.versions.filter((e) => e.employeeKey === key);
      const totals = employees.reduce(
        (acc, e) => ({
          total: acc.total + e.total,
          accepted: acc.accepted + e.accepted,
          corrected: acc.corrected + e.corrected,
          rejected: acc.rejected + e.rejected,
        }),
        { total: 0, accepted: 0, corrected: 0, rejected: 0 },
      );
      const rate = (n: number) => (totals.total ? Math.round((n / totals.total) * 10000) / 10000 : null);
      return ok({
        generatedAt: new Date().toISOString(),
        rangeDays: days,
        totals: { ...totals, acceptRate: rate(totals.accepted), rejectRate: rate(totals.rejected), correctionRate: rate(totals.corrected) },
        employees,
        versions,
        skills: state.evalQuality.skills,
      });
    }

    // ---------- 模型网关配置 ----------
    if (path === '/api/admin/settings/llm' && method === 'GET') {
      await delay(120);
      return ok(state.llm);
    }

    if (path === '/api/admin/settings/llm' && method === 'PUT') {
      await delay(260);
      const payload = bodyOf<{ baseUrl?: string | null; model?: string; apiKey?: string | null }>(req);
      if (payload.baseUrl !== undefined) state.llm.baseUrl = (payload.baseUrl ?? '').trim() || null;
      if (payload.model !== undefined && payload.model.trim()) state.llm.model = payload.model.trim();
      if (payload.apiKey !== undefined) {
        const hasKey = Boolean((payload.apiKey ?? '').trim());
        state.llm.apiKeyConfigured = hasKey;
        state.llm.apiKeyHint = hasKey ? '••••' + (payload.apiKey ?? '').slice(-4) : null;
      }
      state.llm.source = 'database';
      audit(state, {
        source: 'admin',
        actorName: state.user.email,
        action: '模型网关配置',
        targetType: 'settings',
        targetId: 'llm',
        riskLevel: 'high',
        detail: { baseUrl: state.llm.baseUrl, model: state.llm.model, apiKey: payload.apiKey !== undefined ? (payload.apiKey ? 'set' : 'cleared') : 'unchanged' },
      });
      return ok(state.llm);
    }

    if (path === '/api/admin/settings/llm/test' && method === 'POST') {
      await delay(500);
      return ok({
        ok: Boolean(state.llm.baseUrl),
        status: state.llm.baseUrl ? 200 : null,
        message: state.llm.baseUrl ? '模型网关连通正常（mock）' : '尚未配置模型网关地址',
        latencyMs: 42,
      });
    }

    await delay(80);
    return fail(404, 'NOT_FOUND', `mock 未实现：${method} ${path}`);
  };
}
