import type {
  AssetReview,
  AuditLogEntry,
  BroadcastNotice,
  BugDetail,
  BugGroup,
  BugStatus,
  DepartmentQuota,
  EffectivePolicy,
  LoginResponse,
  ManagedPolicyRecord,
  McpToolRecord,
  NoticeDisplay,
  OverviewStats,
  OtaRelease,
  Page,
  PolicyPayload,
  UserProfile,
} from '@agentdesk/shared-types';
import { apiRequest } from './index';

export interface PublishPolicyInput {
  scopeType: 'company' | 'department';
  departmentId?: string | null;
  policy: PolicyPayload;
  lockedFields: string[];
}

export interface UpdateRolloutInput {
  rolloutPercentage: number;
  rolloutDeptIds: string[];
  isForceUpdate: boolean;
}

export interface CreateReleaseInput {
  version: string;
  channel: 'stable' | 'beta';
  releaseNotes: string;
  installer: File;
  blockmap?: File | null;
  latestYml?: File | null;
}

export interface CreateNoticeInput {
  title: string;
  content: string;
  displayType: NoticeDisplay;
  severity: 'info' | 'warning' | 'critical';
  targetScope: 'all' | 'departments';
  targetDeptIds: string[];
  expiresAt?: string | null;
}

export interface AuditQuery {
  source?: 'admin' | 'session' | '';
  action?: string;
  from?: string;
  to?: string;
  limit?: number;
  offset?: number;
}

export const adminApi = {
  login(email: string, password: string): Promise<LoginResponse> {
    return apiRequest<LoginResponse>({
      method: 'POST',
      path: '/api/auth/login',
      body: { email, password },
      anonymous: true,
    });
  },

  me(): Promise<UserProfile> {
    return apiRequest<UserProfile>({ method: 'GET', path: '/api/auth/me' });
  },

  overview(): Promise<OverviewStats> {
    return apiRequest<OverviewStats>({ method: 'GET', path: '/api/admin/overview' });
  },

  policies(): Promise<ManagedPolicyRecord[]> {
    return apiRequest<ManagedPolicyRecord[]>({ method: 'GET', path: '/api/admin/policies' });
  },

  publishPolicy(input: PublishPolicyInput): Promise<ManagedPolicyRecord> {
    return apiRequest<ManagedPolicyRecord>({
      method: 'POST',
      path: '/api/admin/policies/publish',
      body: input,
    });
  },

  effectivePolicy(departmentId?: string | null): Promise<EffectivePolicy> {
    return apiRequest<EffectivePolicy>({
      method: 'GET',
      path: '/api/admin/policies/effective',
      query: { departmentId: departmentId ?? undefined },
    });
  },

  releases(): Promise<OtaRelease[]> {
    return apiRequest<OtaRelease[]>({ method: 'GET', path: '/api/admin/releases' });
  },

  createRelease(
    input: CreateReleaseInput,
    onProgress?: (percent: number) => void,
  ): Promise<OtaRelease> {
    const form = new FormData();
    form.append('version', input.version);
    form.append('channel', input.channel);
    form.append('releaseNotes', input.releaseNotes);
    form.append('installer', input.installer);
    if (input.blockmap) form.append('blockmap', input.blockmap);
    if (input.latestYml) form.append('latestYml', input.latestYml);
    return apiRequest<OtaRelease>({
      method: 'POST',
      path: '/api/admin/releases',
      formData: form,
      onProgress,
    });
  },

  updateRollout(id: string, input: UpdateRolloutInput): Promise<OtaRelease> {
    return apiRequest<OtaRelease>({
      method: 'PATCH',
      path: `/api/admin/releases/${encodeURIComponent(id)}/rollout`,
      body: input,
    });
  },

  rollbackRelease(id: string): Promise<OtaRelease> {
    return apiRequest<OtaRelease>({
      method: 'POST',
      path: `/api/admin/releases/${encodeURIComponent(id)}/rollback`,
    });
  },

  notices(): Promise<BroadcastNotice[]> {
    return apiRequest<BroadcastNotice[]>({ method: 'GET', path: '/api/admin/notices' });
  },

  createNotice(input: CreateNoticeInput): Promise<BroadcastNotice> {
    return apiRequest<BroadcastNotice>({
      method: 'POST',
      path: '/api/admin/notices',
      body: input,
    });
  },

  recallNotice(id: string): Promise<BroadcastNotice> {
    return apiRequest<BroadcastNotice>({
      method: 'POST',
      path: `/api/admin/notices/${encodeURIComponent(id)}/recall`,
    });
  },

  bugs(status?: BugStatus): Promise<BugGroup[]> {
    return apiRequest<BugGroup[]>({
      method: 'GET',
      path: '/api/admin/bugs',
      query: { status },
    });
  },

  bug(fingerprint: string): Promise<BugDetail> {
    return apiRequest<BugDetail>({
      method: 'GET',
      path: `/api/admin/bugs/${encodeURIComponent(fingerprint)}`,
    });
  },

  updateBugStatus(fingerprint: string, status: BugStatus): Promise<BugGroup> {
    return apiRequest<BugGroup>({
      method: 'PATCH',
      path: `/api/admin/bugs/${encodeURIComponent(fingerprint)}`,
      body: { status },
    });
  },

  exportBug(fingerprint: string): Promise<Blob> {
    return apiRequest<Blob>({
      method: 'GET',
      path: `/api/admin/bugs/${encodeURIComponent(fingerprint)}/export`,
      responseType: 'blob',
    });
  },

  assets(status?: AssetReview['status']): Promise<AssetReview[]> {
    return apiRequest<AssetReview[]>({
      method: 'GET',
      path: '/api/admin/assets/reviews',
      query: { status },
    });
  },

  decideAsset(
    id: string,
    decision: 'approved' | 'rejected',
    comment: string,
  ): Promise<AssetReview> {
    return apiRequest<AssetReview>({
      method: 'POST',
      path: `/api/admin/assets/reviews/${encodeURIComponent(id)}/decide`,
      body: { decision, comment },
    });
  },

  quotas(): Promise<DepartmentQuota[]> {
    return apiRequest<DepartmentQuota[]>({ method: 'GET', path: '/api/admin/quotas' });
  },

  updateQuota(deptId: string, monthlyBudgetCny: number): Promise<DepartmentQuota> {
    return apiRequest<DepartmentQuota>({
      method: 'PATCH',
      path: `/api/admin/quotas/${encodeURIComponent(deptId)}`,
      body: { monthlyBudgetCny },
    });
  },

  audit(query: AuditQuery): Promise<Page<AuditLogEntry>> {
    return apiRequest<Page<AuditLogEntry>>({
      method: 'GET',
      path: '/api/admin/audit',
      query: {
        source: query.source || undefined,
        action: query.action?.trim() || undefined,
        from: query.from || undefined,
        to: query.to || undefined,
        limit: query.limit,
        offset: query.offset,
      },
    });
  },

  connectors(): Promise<McpToolRecord[]> {
    return apiRequest<McpToolRecord[]>({ method: 'GET', path: '/api/admin/connectors' });
  },
};
