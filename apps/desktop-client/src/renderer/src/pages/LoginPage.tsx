import { useEffect, useState } from 'react';
import { ShieldCheck, LogIn } from 'lucide-react';
import { Button, Field } from '../components/ui';
import { BluejayMark } from '../components/BluejayMark';
import { useAppStore } from '../store';
import { refreshBackend } from '../lib/backend';

export function LoginPage() {
  const setAuth = useAppStore((s) => s.setAuth);
  const info = useAppStore((s) => s.info);
  const [email, setEmail] = useState('wangwu@agentdesk.local');
  const [password, setPassword] = useState('');
  const [controlUrl, setControlUrl] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    // Prefill a demo password hint in mock mode (mock ignores the value, any >=6 chars works).
    if (info?.mock) setPassword('demo-pass');
  }, [info?.mock]);

  useEffect(() => {
    if (info?.controlPlaneUrl) setControlUrl(info.controlPlaneUrl);
  }, [info?.controlPlaneUrl]);

  async function applyControlPlane() {
    if (!info?.mock && controlUrl.trim()) {
      await window.agentAPI.app.setControlPlane(controlUrl.trim());
      await refreshBackend();
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      await applyControlPlane();
      const state = await window.agentAPI.auth.loginPassword(email.trim(), password);
      if (!state.authenticated) {
        setError('登录失败：请检查账号或密码');
      } else {
        setAuth(state);
      }
    } catch (err) {
      setError((err as Error).message || '登录失败');
    } finally {
      setBusy(false);
    }
  }

  async function sso() {
    setError('');
    try {
      await applyControlPlane();
      const state = await window.agentAPI.auth.loginSSO();
      if (state.authenticated) setAuth(state);
    } catch (err) {
      setError((err as Error).message || 'SSO 登录失败（未配置 OIDC）');
    }
  }

  const badgeStyle = {
    background: 'var(--bg-surface)',
    border: '1px solid var(--border)',
    boxShadow: 'var(--shadow-sm)',
    color: 'var(--text-secondary)'
  } as React.CSSProperties;

  return (
    <div className="h-full grid" style={{ gridTemplateColumns: '1.05fr 0.95fr' }}>
      {/* 品牌区 */}
      <div
        className="relative overflow-hidden flex flex-col justify-center gap-4 px-14"
        style={{
          borderRight: '1px solid var(--border)',
          background:
            'radial-gradient(720px 420px at 20% 12%, var(--mica-a), transparent 60%), radial-gradient(620px 380px at 88% 92%, var(--mica-b), transparent 58%), var(--bg-panel)'
        }}
      >
        <BluejayMark size={440} withBadge={false} className="absolute -right-16 -bottom-20 opacity-[0.08] pointer-events-none" />
        <div className="text-[12.5px] font-bold tracking-[0.14em] uppercase" style={{ color: 'var(--accent)' }}>
          Bluejay Enterprise
        </div>
        <h1 className="text-[34px] leading-[1.18] font-bold m-0 tracking-tight">
          企业智能体
          <br />
          指挥台
        </h1>
        <p className="text-[14.5px] secondary leading-relaxed m-0" style={{ maxWidth: 400 }}>
          让 AI 员工像团队一样协作：单兵可靠、群体协同、全程可控。
          <br />
          全内网私有化部署，数据不出企业。
        </p>
        <div className="flex gap-2.5 flex-wrap mt-1">
          <span className="inline-flex items-center gap-2 text-[12.5px] font-semibold px-3 py-1.5 rounded-full" style={badgeStyle}>
            🔒 全内网私有化
          </span>
          <span className="inline-flex items-center gap-2 text-[12.5px] font-semibold px-3 py-1.5 rounded-full" style={badgeStyle}>
            🧩 Manifest 驱动
          </span>
          <span className="inline-flex items-center gap-2 text-[12.5px] font-semibold px-3 py-1.5 rounded-full" style={badgeStyle}>
            🛡️ 三层策略管控
          </span>
        </div>
      </div>

      {/* 登录表单 */}
      <div className="flex items-center justify-center p-10" style={{ background: 'var(--bg-canvas)' }}>
        <form onSubmit={submit} className="card w-[400px] p-6" style={{ boxShadow: 'var(--shadow-md)' }}>
          <div className="flex items-center gap-3 mb-4">
            <div className="avatar av-0" style={{ width: 40, height: 40, fontSize: 13 }}>
              BJ
            </div>
            <div>
              <div className="text-[16px] font-bold">Bluejay Enterprise</div>
              <div className="text-[12px] muted">企业智能体工作台 · 内网客户端</div>
            </div>
          </div>
          <div className="flex items-center gap-1.5 text-[12.5px] font-semibold mb-4" style={{ color: 'var(--success)' }}>
            <ShieldCheck size={14} /> 全内网私有化 · 数据不出企业
          </div>

          <div className="flex flex-col gap-3.5">
            <Field
              label="控制面地址"
              htmlFor="control-url"
              hint={
                info?.mock
                  ? '演示模式忽略此项'
                  : '例如 http://192.168.1.10（网关 :80）或 http://localhost:3001'
              }
            >
              <input
                id="control-url"
                className="input mono"
                value={controlUrl}
                onChange={(e) => setControlUrl(e.target.value)}
                placeholder="http://<工作站IP>"
                autoComplete="off"
              />
            </Field>
            <Field label="企业邮箱" htmlFor="email">
              <input id="email" className="input" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" />
            </Field>
            <Field label="密码" htmlFor="password">
              <input
                id="password"
                type="password"
                className="input"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="current-password"
              />
            </Field>
            {error ? <div className="text-[12px]" style={{ color: 'var(--danger)' }}>{error}</div> : null}
            <Button type="submit" variant="primary" className="w-full mt-1" disabled={busy || !email || !password}>
              <LogIn size={15} /> {busy ? '登录中…' : '登录'}
            </Button>
            <Button type="button" className="w-full" onClick={sso} disabled={busy}>
              使用企业 SSO 登录（OIDC）
            </Button>
          </div>
          {info?.mock ? (
            <div className="mt-3.5 text-[11.5px] muted leading-relaxed">
              演示模式：任意 ≥6 位密码即可登录。控制面地址 {info.controlPlaneUrl || '（模拟）'}。
            </div>
          ) : (
            <div className="mt-3.5 text-[11.5px] muted">控制面：{info?.controlPlaneUrl}</div>
          )}
        </form>
      </div>
    </div>
  );
}
