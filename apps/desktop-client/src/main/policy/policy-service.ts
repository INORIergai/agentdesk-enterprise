import type { EffectivePolicy } from '@agentdesk/shared-types';
import { IS_MOCK, MOCK_POLICY, getControlPlaneUrl } from '../config';
import { mergePolicies } from '../policy/policy-merge';
import { log } from '../runtime/logger';

const SAFE_DEFAULT: EffectivePolicy = mergePolicies({
  version: 0,
  company: {
    policy: {
      'cli.allowShell': false,
      'cli.allowlist': [],
      'browser.domainAllowlist': [],
      'bug.autoReport': true,
      'bug.autoRedact': true,
      'workspace.requireOutputDir': true,
      'update.channel': 'stable'
    },
    lockedFields: ['cli.allowShell', 'browser.domainAllowlist']
  }
});

export class PolicyService {
  private current: EffectivePolicy = IS_MOCK ? MOCK_POLICY : SAFE_DEFAULT;

  get(): EffectivePolicy {
    return this.current;
  }

  applyFromServer(effective: EffectivePolicy): EffectivePolicy {
    const merged = mergePolicies({
      version: effective.version,
      company: { policy: effective.policy, lockedFields: effective.lockedFields }
    });
    // Preserve server-provided source attribution where present.
    this.current = {
      ...merged,
      sources: Object.keys(effective.sources ?? {}).length ? effective.sources : merged.sources
    };
    return this.current;
  }

  async refresh(getToken: () => string): Promise<EffectivePolicy> {
    if (IS_MOCK) return this.current;
    const token = getToken();
    if (!token) return this.current;
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 15_000);
      const response = await fetch(`${getControlPlaneUrl()}/api/client/policy`, {
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
        signal: controller.signal
      }).finally(() => clearTimeout(timer));
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const effective = (await response.json()) as EffectivePolicy;
      return this.applyFromServer(effective);
    } catch (error) {
      log.warn('policy refresh failed, keeping last known policy:', (error as Error).message);
      return this.current;
    }
  }
}
