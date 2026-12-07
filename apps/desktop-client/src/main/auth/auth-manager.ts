import crypto from 'node:crypto';
import { shell } from 'electron';
import type { LoginResponse, UserProfile } from '@agentdesk/shared-types';
import type { AuthState } from '../../shared/ipc';
import { IS_MOCK, MOCK_USER, getControlPlaneUrl } from '../config';
import { TokenStore } from './token-store';

interface OidcConfig {
  enabled: boolean;
  authorizationEndpoint?: string;
  clientId?: string;
}

interface PendingOidc {
  state: string;
  verifier: string;
  createdAt: number;
}

const REDIRECT_URI = 'agentdesk://auth/callback';
const OIDC_TIMEOUT_MS = 5 * 60 * 1000;

function base64Url(buffer: Buffer): string {
  return buffer.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function fetchJson<T>(url: string, init: RequestInit = {}): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20_000);
  try {
    const response = await fetch(url, {
      ...init,
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        ...(init.headers ?? {})
      }
    });
    if (!response.ok) {
      let message = `HTTP ${response.status}`;
      try {
        const body = (await response.json()) as { error?: { message?: string } };
        if (body.error?.message) message = body.error.message;
      } catch {
        // keep status text
      }
      throw new Error(message);
    }
    return (await response.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

export class AuthManager {
  private tokens: TokenStore;
  private user: UserProfile | null = null;
  private pendingOidc: PendingOidc | null = null;
  private oidcWaiter: ((url: string) => void) | null = null;
  readonly mock: boolean;

  constructor(options: { mock?: boolean } = {}) {
    this.mock = options.mock ?? IS_MOCK;
    this.tokens = new TokenStore(this.mock);
  }

  getState(): AuthState {
    return { authenticated: Boolean(this.user), user: this.user, mock: this.mock };
  }

  getUser(): UserProfile | null {
    return this.user;
  }

  getAccessToken(): string {
    if (this.mock) return 'mock-access-token';
    return this.tokens.load()?.accessToken ?? '';
  }

  private persist(login: LoginResponse): AuthState {
    this.tokens.save({ accessToken: login.accessToken, savedAt: new Date().toISOString(), userId: login.user.id });
    this.user = login.user;
    return this.getState();
  }

  async loginPassword(email: string, password: string): Promise<AuthState> {
    if (this.mock) {
      const domain = (email || 'demo.employee@corp.local').split('@')[0] || 'demo.employee';
      this.user = { ...MOCK_USER, name: domain, email: email || MOCK_USER.email };
      return this.getState();
    }
    const result = await fetchJson<LoginResponse>(`${getControlPlaneUrl()}/api/auth/login`, {
      method: 'POST',
      body: JSON.stringify({ email, password })
    });
    return this.persist(result);
  }

  /** OIDC + PKCE. Gated by the control plane's /api/auth/oidc/config switch. */
  async loginSSO(): Promise<AuthState> {
    if (this.mock) {
      this.user = { ...MOCK_USER };
      return this.getState();
    }
    const config = await fetchJson<OidcConfig>(`${getControlPlaneUrl()}/api/auth/oidc/config`);
    if (!config.enabled) throw new Error('企业未启用 OIDC 单点登录');

    const verifier = base64Url(crypto.randomBytes(48));
    const challenge = base64Url(crypto.createHash('sha256').update(verifier).digest());
    const state = base64Url(crypto.randomBytes(24));
    this.pendingOidc = { state, verifier, createdAt: Date.now() };

    const authorizationEndpoint =
      config.authorizationEndpoint || `${getControlPlaneUrl()}/api/auth/oidc/authorize`;
    const url = new URL(authorizationEndpoint);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('client_id', config.clientId || 'agentdesk-enterprise');
    url.searchParams.set('redirect_uri', REDIRECT_URI);
    url.searchParams.set('scope', 'openid profile email');
    url.searchParams.set('state', state);
    url.searchParams.set('code_challenge', challenge);
    url.searchParams.set('code_challenge_method', 'S256');

    const callback = new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.oidcWaiter = null;
        this.pendingOidc = null;
        reject(new Error('OIDC 登录超时'));
      }, OIDC_TIMEOUT_MS);
      this.oidcWaiter = (callbackUrl) => {
        clearTimeout(timer);
        this.oidcWaiter = null;
        resolve(callbackUrl);
      };
    });

    await shell.openExternal(url.toString());
    const callbackUrl = await callback;
    return this.completeOidc(callbackUrl);
  }

  /** Called from second-instance / open-url with the raw agentdesk:// URL. */
  async handleProtocolUrl(rawUrl: string): Promise<AuthState | null> {
    if (!rawUrl.startsWith('agentdesk://')) return null;
    if (rawUrl.startsWith('agentdesk://auth/callback')) {
      this.oidcWaiter?.(rawUrl);
      if (!this.pendingOidc) return null;
      return this.completeOidc(rawUrl);
    }
    return null;
  }

  private async completeOidc(callbackUrl: string): Promise<AuthState> {
    const pending = this.pendingOidc;
    if (!pending) throw new Error('没有进行中的 OIDC 登录');
    if (Date.now() - pending.createdAt > OIDC_TIMEOUT_MS) {
      this.pendingOidc = null;
      throw new Error('OIDC 登录已超时');
    }
    const parsed = new URL(callbackUrl);
    const code = parsed.searchParams.get('code');
    const state = parsed.searchParams.get('state');
    const error = parsed.searchParams.get('error');
    if (error) {
      this.pendingOidc = null;
      throw new Error(`OIDC 登录失败：${error}`);
    }
    if (!code || state !== pending.state) {
      this.pendingOidc = null;
      throw new Error('OIDC 回调校验失败（state/code 不匹配）');
    }
    const result = await fetchJson<LoginResponse>(`${getControlPlaneUrl()}/api/auth/oidc/callback`, {
      method: 'POST',
      body: JSON.stringify({ code, codeVerifier: pending.verifier, redirectUri: REDIRECT_URI })
    });
    this.pendingOidc = null;
    return this.persist(result);
  }

  /** Restore a saved session after app start (token is never exposed to the renderer). */
  async restore(): Promise<AuthState> {
    if (this.mock) return this.getState();
    const stored = this.tokens.load();
    if (!stored?.accessToken) return this.getState();
    try {
      const user = await fetchJson<UserProfile>(`${getControlPlaneUrl()}/api/auth/me`, {
        headers: { Authorization: `Bearer ${stored.accessToken}` }
      });
      this.user = user;
    } catch {
      this.user = null;
      this.tokens.clear();
    }
    return this.getState();
  }

  logout(): void {
    this.user = null;
    this.tokens.clear();
  }
}
