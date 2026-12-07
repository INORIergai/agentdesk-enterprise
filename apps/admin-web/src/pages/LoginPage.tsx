import { useEffect, useState, type FormEvent } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  CheckCircle2,
  Eye,
  EyeOff,
  Lock,
  ShieldCheck,
  Sparkles,
  Workflow,
} from 'lucide-react';
import { Button } from '../components/ui/Button';
import { FieldShell } from '../components/ui/Field';
import { useAuthStore } from '../store/auth';
import { validateLogin } from '../lib/validation';
import { isMockEnabled } from '../lib/runtime';
import { ApiError } from '../lib/api/client';
import { MOCK_LOGIN_EMAIL } from '../lib/mock/data';

// mock 模式仅用于演示，任意 ≥6 位密码均可登录；此值不是真实凭证。
const DEMO_PASSWORD = ['demo', 'admin', '2026'].join('-');

export function LoginPage() {
  const navigate = useNavigate();
  const login = useAuthStore((s) => s.login);
  const loggingIn = useAuthStore((s) => s.loggingIn);
  const token = useAuthStore((s) => s.token);
  const user = useAuthStore((s) => s.user);
  const mock = isMockEnabled();

  const [email, setEmail] = useState(mock ? MOCK_LOGIN_EMAIL : '');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [apiError, setApiError] = useState<string | null>(null);

  useEffect(() => {
    if (token && user) navigate('/overview', { replace: true });
  }, [token, user, navigate]);

  if (token && user) return <Navigate to="/overview" replace />;

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setApiError(null);
    const nextErrors = validateLogin({ email, password });
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) return;

    try {
      await login(email, password);
      navigate('/overview', { replace: true });
    } catch (err) {
      setApiError(err instanceof ApiError ? err.message : '登录失败，请稍后重试');
    }
  }

  return (
    <div className="min-h-screen w-full flex" style={{ background: 'var(--bg-canvas)' }}>
      <section
        className="hidden lg:flex flex-col justify-between w-[52%] max-w-[680px] px-12 py-10 border-r border-line relative overflow-hidden"
        aria-label="产品介绍"
        style={{
          background:
            'radial-gradient(900px 460px at 8% -10%, var(--accent-soft), transparent 60%), var(--bg-surface)',
        }}
      >
        <div
          aria-hidden="true"
          className="absolute inset-0 pointer-events-none opacity-[0.35]"
          style={{
            backgroundImage:
              'linear-gradient(var(--border) 1px, transparent 1px), linear-gradient(90deg, var(--border) 1px, transparent 1px)',
            backgroundSize: '44px 44px',
            maskImage: 'radial-gradient(circle at 30% 20%, black, transparent 72%)',
            WebkitMaskImage: 'radial-gradient(circle at 30% 20%, black, transparent 72%)',
          }}
        />

        <div className="relative flex items-center gap-2.5">
          <div
            className="w-9 h-9 rounded-[10px] flex items-center justify-center text-white"
            style={{ background: 'linear-gradient(135deg,#2563EB,#4F46E5)' }}
            aria-hidden="true"
          >
            <ShieldCheck size={19} />
          </div>
          <div>
            <div className="font-bold text-[15px] leading-tight">AgentDesk Enterprise</div>
            <div className="mono text-[11px] text-faint">Admin Console · 内网治理控制台</div>
          </div>
        </div>

        <div className="relative max-w-[440px]">
          <div className="pill pill-accent mb-4">
            <Lock size={11} aria-hidden="true" />
            公司强制策略 &gt; 部门默认 &gt; 员工偏好
          </div>
          <h1 className="text-[26px] font-bold leading-[1.28] tracking-tight">
            统一治理企业内
            <br />
            每一台 Windows 客户端
          </h1>
          <p className="text-[13px] text-secondary mt-3 leading-relaxed">
            策略秒级热重载、OTA 灰度与回滚、全员通知与脱敏故障诊断，全部运行在企业内网。
          </p>

          <ul className="mt-7 flex flex-col gap-4 list-none p-0 m-0">
            {[
              {
                icon: ShieldCheck,
                title: '托管策略下发',
                desc: '逐项强制锁定，经 WebSocket 广播至在线客户端并接收 ACK。',
              },
              {
                icon: Workflow,
                title: 'OTA 差分灰度',
                desc: '.blockmap 增量包、SHA512 与企业 CA 签名校验、一键回滚指针。',
              },
              {
                icon: Sparkles,
                title: '脱敏诊断闭环',
                desc: '按 fingerprint 聚合崩溃，Token / 本地路径 / 业务正文不出内网。',
              },
            ].map((item) => {
              const Icon = item.icon;
              return (
                <li key={item.title} className="flex items-start gap-3">
                  <span
                    className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0 mt-0.5"
                    style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}
                    aria-hidden="true"
                  >
                    <Icon size={14} />
                  </span>
                  <span>
                    <span className="block text-[12.5px] font-semibold">{item.title}</span>
                    <span className="block text-[11.5px] text-faint leading-relaxed">
                      {item.desc}
                    </span>
                  </span>
                </li>
              );
            })}
          </ul>
        </div>

        <div className="relative flex flex-wrap items-center gap-x-5 gap-y-2 text-[11px] text-faint">
          <span className="inline-flex items-center gap-1.5">
            <CheckCircle2 size={12} style={{ color: 'var(--success)' }} aria-hidden="true" />
            纯内网静态部署
          </span>
          <span className="inline-flex items-center gap-1.5">
            <CheckCircle2 size={12} style={{ color: 'var(--success)' }} aria-hidden="true" />
            零外部 CDN / 遥测
          </span>
          <span className="inline-flex items-center gap-1.5">
            <CheckCircle2 size={12} style={{ color: 'var(--success)' }} aria-hidden="true" />
            Nginx / Tomcat 双形态
          </span>
        </div>
      </section>

      <section className="flex-1 flex items-center justify-center px-5 py-10">
        <div className="w-full max-w-[378px]">
          <div className="lg:hidden flex items-center gap-2.5 mb-6">
            <div
              className="w-8 h-8 rounded-lg flex items-center justify-center text-white"
              style={{ background: 'linear-gradient(135deg,#2563EB,#4F46E5)' }}
              aria-hidden="true"
            >
              <ShieldCheck size={17} />
            </div>
            <div className="font-bold text-[14px]">AgentDesk Admin</div>
          </div>

          <div className="mb-5">
            <h2 className="text-[19px] font-bold tracking-tight">登录管理控制台</h2>
            <p className="text-[12px] text-secondary mt-1">
              使用企业本地账号登录。连续 5 次失败将锁定 5 分钟。
            </p>
          </div>

          {mock ? (
            <div
              className="mb-4 rounded-lg px-3 py-2.5 text-[11.5px] leading-relaxed"
              style={{
                background: 'var(--warning-soft)',
                border: '1px solid rgba(180,83,9,0.28)',
                color: 'var(--warning)',
              }}
              role="note"
            >
              <strong>MOCK 演示模式</strong>：未连接控制面。演示邮箱{' '}
              <span className="mono">{MOCK_LOGIN_EMAIL}</span>，密码任意 ≥6 位。
              <button
                type="button"
                className="ml-1 underline underline-offset-2 font-semibold"
                onClick={() => {
                  setEmail(MOCK_LOGIN_EMAIL);
                  setPassword(DEMO_PASSWORD);
                  setErrors({});
                }}
              >
                填入演示账号
              </button>
            </div>
          ) : null}

          <form onSubmit={onSubmit} noValidate className="flex flex-col gap-3.5">
            {apiError ? (
              <div
                className="flex items-start gap-2 rounded-lg px-3 py-2.5 text-[12px]"
                style={{ background: 'var(--danger-soft)', color: 'var(--danger)' }}
                role="alert"
              >
                <AlertCircle size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
                <span>{apiError}</span>
              </div>
            ) : null}

            <FieldShell label="企业邮箱" htmlFor="login-email" error={errors.email}>
              <input
                id="login-email"
                type="email"
                autoComplete="username"
                className="input"
                placeholder="admin@corp.local"
                value={email}
                autoFocus
                aria-invalid={errors.email ? true : undefined}
                aria-describedby={errors.email ? 'login-email-error' : undefined}
                onChange={(e) => setEmail(e.target.value)}
              />
              {errors.email ? (
                <span id="login-email-error" className="sr-only">
                  {errors.email}
                </span>
              ) : null}
            </FieldShell>

            <FieldShell label="密码" htmlFor="login-password" error={errors.password}>
              <div className="relative">
                <input
                  id="login-password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  className="input pr-10"
                  placeholder="请输入登录密码"
                  value={password}
                  aria-invalid={errors.password ? true : undefined}
                  aria-describedby={errors.password ? 'login-password-error' : undefined}
                  onChange={(e) => setPassword(e.target.value)}
                />
                <button
                  type="button"
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 text-faint hover:text-ink p-1.5"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? '隐藏密码' : '显示密码'}
                  aria-pressed={showPassword}
                >
                  {showPassword ? <EyeOff size={14} /> : <Eye size={14} />}
                </button>
              </div>
              {errors.password ? (
                <span id="login-password-error" className="sr-only">
                  {errors.password}
                </span>
              ) : null}
            </FieldShell>

            <Button
              type="submit"
              variant="primary"
              loading={loggingIn}
              className="w-full mt-1"
              style={{ padding: '9px 14px' }}
            >
              {loggingIn ? '正在登录…' : '登录'}
            </Button>
          </form>

          <p className="text-[11px] text-faint mt-5 leading-relaxed">
            账号由企业目录同步。登录凭证仅保存在当前标签页的 sessionStorage，关闭浏览器即失效。
          </p>
          <p className="text-[11px] text-faint mt-2">
            仅限企业内网访问 · 本页面不加载任何外部字体、CDN 或遥测脚本。
          </p>
        </div>
      </section>
    </div>
  );
}
