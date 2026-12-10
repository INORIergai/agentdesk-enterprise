import type { QueryClient } from '@tanstack/react-query';

export const qk = {
  overview: ['overview'] as const,
  policies: ['policies'] as const,
  effectivePolicy: (departmentId?: string | null) =>
    ['policies', 'effective', departmentId ?? 'company'] as const,
  releases: ['releases'] as const,
  notices: ['notices'] as const,
  bugs: (status?: string) => ['bugs', status ?? 'all'] as const,
  bug: (fingerprint: string) => ['bugs', 'detail', fingerprint] as const,
  assets: (status?: string) => ['assets', status ?? 'all'] as const,
  quotas: ['quotas'] as const,
  audit: (params: Record<string, unknown>) => ['audit', params] as const,
  connectors: ['connectors'] as const,
  evalQuality: (days: number, employeeKey?: string) =>
    ['eval', 'quality', days, employeeKey ?? 'all'] as const,
  accounts: ['accounts'] as const,
  departments: ['departments'] as const,
  llmSettings: ['settings', 'llm'] as const,
};

export function invalidateAdminData(queryClient: QueryClient): void {
  ['overview', 'bugs', 'assets', 'notices', 'policies', 'releases', 'quotas', 'audit'].forEach(
    (key) => {
      void queryClient.invalidateQueries({ queryKey: [key] });
    },
  );
}
