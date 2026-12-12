import type { LoginResponse, Role, UserProfile } from '@agentdesk/shared-types';
import { AppError, badRequest, forbidden, unauthorized } from '../lib/errors.js';
import { signJwt, verifyJwt, type JwtPayload } from '../lib/jwt.js';
import { DUMMY_PASSWORD_HASH, hashPassword, verifyPassword } from '../lib/password.js';
import type { AppConfig } from '../config.js';
import type { DbPool } from '../db/pool.js';

export interface AccountRow {
  id: string;
  email: string;
  name: string;
  role: Role;
  department_id: string;
  department_name: string;
  password_hash: string | null;
  status: 'active' | 'disabled';
  sso_sub: string;
}

interface LockState {
  failures: number;
  lockedUntil: number;
}

const MAX_FAILURES = 5;
const LOCK_MS = 5 * 60 * 1000;

export function toUserProfile(row: {
  id: string;
  name: string;
  email: string;
  role: Role;
  department_id: string;
  department_name: string;
}): UserProfile {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.role,
    departmentId: row.department_id,
    departmentName: row.department_name,
  };
}

export class AuthService {
  private readonly locks = new Map<string, LockState>();

  constructor(
    private readonly pool: DbPool,
    private readonly config: AppConfig,
  ) {}

  private async accountByEmail(email: string): Promise<AccountRow | null> {
    const res = await this.pool.query<AccountRow>(
      `SELECT a.*, d.name AS department_name
       FROM accounts a JOIN departments d ON d.id = a.department_id
       WHERE lower(a.email) = lower($1)`,
      [email],
    );
    return res.rows[0] ?? null;
  }

  private async accountById(id: string): Promise<AccountRow | null> {
    const res = await this.pool.query<AccountRow>(
      `SELECT a.*, d.name AS department_name
       FROM accounts a JOIN departments d ON d.id = a.department_id
       WHERE a.id = $1`,
      [id],
    );
    return res.rows[0] ?? null;
  }

  async login(email: string, password: string): Promise<LoginResponse> {
    const key = email.trim().toLowerCase();
    const now = Date.now();
    const lock = this.locks.get(key);
    if (lock && lock.lockedUntil > now) {
      throw new AppError(423, 'ACCOUNT_LOCKED', '连续登录失败次数过多，账号已临时锁定 5 分钟');
    }
    if (lock && lock.lockedUntil !== 0 && lock.lockedUntil <= now) {
      this.locks.delete(key);
    }

    const account = await this.accountByEmail(key);
    const ok = verifyPassword(password, account?.password_hash ?? DUMMY_PASSWORD_HASH);
    if (!account || !ok) {
      const current = this.locks.get(key) ?? { failures: 0, lockedUntil: 0 };
      current.failures += 1;
      if (current.failures >= MAX_FAILURES) {
        current.lockedUntil = now + LOCK_MS;
        current.failures = 0;
        this.locks.set(key, current);
        throw new AppError(423, 'ACCOUNT_LOCKED', '连续登录失败次数过多，账号已临时锁定 5 分钟');
      }
      this.locks.set(key, current);
      throw unauthorized('邮箱或密码错误');
    }
    if (account.status !== 'active') {
      throw forbidden('账号已被禁用，请联系平台管理员');
    }
    this.locks.delete(key);
    const token = signJwt(
      {
        sub: account.id,
        email: account.email,
        name: account.name,
        role: account.role,
        departmentId: account.department_id,
      },
      this.config.jwtSecret,
      this.config.jwtTtlSeconds,
    );
    return { accessToken: token, user: toUserProfile(account) };
  }

  /**
   * 用户自助改密：校验当前口令后写入新的 scrypt 哈希（管理端只存哈希），并解除登录锁定。
   * 注意：JWT 无状态，已签发的旧令牌仍在有效期内可用；改密后需重新登录才会用新口令。
   */
  async changePassword(
    accountId: string,
    currentPassword: string,
    newPassword: string,
    ip?: string,
  ): Promise<{ ok: true }> {
    const account = await this.accountById(accountId);
    if (!account) throw unauthorized();
    if (!verifyPassword(currentPassword, account.password_hash)) {
      throw badRequest('CURRENT_PASSWORD_INCORRECT', '当前密码不正确');
    }
    if (newPassword === currentPassword) {
      throw badRequest('PASSWORD_UNCHANGED', '新密码不能与当前密码相同');
    }
    await this.pool.query('UPDATE accounts SET password_hash=$1 WHERE id=$2', [
      hashPassword(newPassword),
      accountId,
    ]);
    this.locks.delete(account.email.trim().toLowerCase());
    void ip;
    return { ok: true };
  }

  verifyToken(token: string): JwtPayload {
    try {
      return verifyJwt(token, this.config.jwtSecret);
    } catch {
      throw unauthorized();
    }
  }

  async authenticate(token: string): Promise<UserProfile> {
    const payload = this.verifyToken(token);
    const account = await this.accountById(payload.sub);
    if (!account || account.status !== 'active') {
      throw unauthorized('账号不存在或已被禁用');
    }
    return toUserProfile(account);
  }

  async me(accountId: string): Promise<UserProfile> {
    const account = await this.accountById(accountId);
    if (!account) throw unauthorized();
    return toUserProfile(account);
  }

  async oidcConfig(): Promise<Record<string, unknown>> {
    if (!this.config.oidcEnabled) return { enabled: false };
    const result: Record<string, unknown> = {
      enabled: true,
      clientId: this.config.oidcClientId,
      redirectUri: this.config.oidcRedirectUri,
      scopes: ['openid', 'profile', 'email'],
    };
    if (this.config.oidcIssuer) {
      try {
        const discovery = await fetch(
          `${this.config.oidcIssuer.replace(/\/$/, '')}/.well-known/openid-configuration`,
          { signal: AbortSignal.timeout(5000) },
        );
        if (discovery.ok) {
          const doc = (await discovery.json()) as Record<string, unknown>;
          result.authorizationEndpoint = doc.authorization_endpoint;
          result.tokenEndpoint = doc.token_endpoint;
          result.userinfoEndpoint = doc.userinfo_endpoint;
        }
      } catch {
        result.discoveryWarning = 'OIDC discovery endpoint unreachable';
      }
    }
    return result;
  }

  /**
   * OIDC + PKCE callback skeleton. Only enabled when OIDC_ENABLED=true.
   * Exchanges the authorization code and maps the SSO identity to a local account.
   */
  async oidcCallback(body: {
    code: string;
    codeVerifier: string;
    redirectUri?: string;
  }): Promise<LoginResponse> {
    if (!this.config.oidcEnabled) {
      throw new AppError(501, 'OIDC_DISABLED', 'OIDC 未启用（OIDC_ENABLED=false）');
    }
    if (!this.config.oidcIssuer || !this.config.oidcClientId) {
      throw new AppError(500, 'OIDC_NOT_CONFIGURED', 'OIDC 已开启但缺少 issuer/clientId 配置');
    }
    const issuer = this.config.oidcIssuer.replace(/\/$/, '');
    const discoveryRes = await fetch(`${issuer}/.well-known/openid-configuration`, {
      signal: AbortSignal.timeout(8000),
    });
    if (!discoveryRes.ok) {
      throw new AppError(502, 'OIDC_DISCOVERY_FAILED', '无法访问 OIDC discovery 端点');
    }
    const doc = (await discoveryRes.json()) as {
      token_endpoint?: string;
      userinfo_endpoint?: string;
    };
    if (!doc.token_endpoint) throw new AppError(502, 'OIDC_DISCOVERY_FAILED', '缺少 token_endpoint');

    const params = new URLSearchParams({
      grant_type: 'authorization_code',
      code: body.code,
      redirect_uri: body.redirectUri ?? this.config.oidcRedirectUri ?? '',
      client_id: this.config.oidcClientId,
      code_verifier: body.codeVerifier,
    });
    if (this.config.oidcClientSecret) params.set('client_secret', this.config.oidcClientSecret);
    const tokenRes = await fetch(doc.token_endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: params.toString(),
      signal: AbortSignal.timeout(10_000),
    });
    if (!tokenRes.ok) throw new AppError(401, 'OIDC_TOKEN_EXCHANGE_FAILED', 'OIDC 授权码交换失败');
    const tokens = (await tokenRes.json()) as { access_token?: string; id_token?: string };
    let email: string | undefined;
    if (doc.userinfo_endpoint && tokens.access_token) {
      const infoRes = await fetch(doc.userinfo_endpoint, {
        headers: { authorization: `Bearer ${tokens.access_token}` },
        signal: AbortSignal.timeout(8000),
      });
      if (infoRes.ok) {
        const info = (await infoRes.json()) as { email?: string; preferred_username?: string };
        email = info.email ?? info.preferred_username;
      }
    }
    if (!email && tokens.id_token) {
      const parts = tokens.id_token.split('.');
      if (parts.length === 3) {
        try {
          const claims = JSON.parse(Buffer.from(parts[1]!, 'base64url').toString('utf8')) as {
            email?: string;
            preferred_username?: string;
          };
          email = claims.email ?? claims.preferred_username;
        } catch {
          /* ignore */
        }
      }
    }
    if (!email) throw new AppError(401, 'OIDC_IDENTITY_UNRESOLVED', 'OIDC 未返回可用的邮箱身份');
    const account = await this.accountByEmail(email);
    if (!account) throw forbidden('SSO 身份未在平台账号中开通');
    if (account.status !== 'active') throw forbidden('账号已被禁用');
    const accessToken = signJwt(
      {
        sub: account.id,
        email: account.email,
        name: account.name,
        role: account.role,
        departmentId: account.department_id,
      },
      this.config.jwtSecret,
      this.config.jwtTtlSeconds,
    );
    return { accessToken, user: toUserProfile(account) };
  }
}
