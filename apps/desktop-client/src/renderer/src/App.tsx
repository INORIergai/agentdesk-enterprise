import { useEffect, useState } from 'react';
import { Boxes, LayoutGrid, LogOut, Settings as SettingsIcon, Store } from 'lucide-react';
import { initBackend } from './lib/backend';
import { applyTheme, useAppStore } from './store';
import { TitleBar } from './components/TitleBar';
import { NoticeLayer } from './components/Notices';
import { LoginPage } from './pages/LoginPage';
import { WorkbenchPage } from './pages/WorkbenchPage';
import { MarketPage } from './pages/MarketPage';
import { StudioPage } from './pages/StudioPage';
import { SettingsPage } from './pages/SettingsPage';

type Tab = 'workbench' | 'market' | 'studio' | 'settings';

const TABS: Array<{ key: Tab; label: string; icon: React.ElementType }> = [
  { key: 'workbench', label: '工作台', icon: LayoutGrid },
  { key: 'market', label: '市场', icon: Store },
  { key: 'studio', label: '构建中心', icon: Boxes },
  { key: 'settings', label: '设置', icon: SettingsIcon },
];

export function App() {
  const setInfo = useAppStore((s) => s.setInfo);
  const setAuth = useAppStore((s) => s.setAuth);
  const setPolicy = useAppStore((s) => s.setPolicy);
  const addNotice = useAppStore((s) => s.addNotice);
  const removeNotice = useAppStore((s) => s.removeNotice);
  const theme = useAppStore((s) => s.theme);
  const auth = useAppStore((s) => s.auth);
  const info = useAppStore((s) => s.info);

  const [tab, setTab] = useState<Tab>('workbench');
  const [focusEmployee, setFocusEmployee] = useState<string | undefined>(undefined);
  const [booted, setBooted] = useState(false);

  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

  useEffect(() => {
    let alive = true;
    const unsubs: Array<() => void> = [];
    (async () => {
      try {
        const app = await initBackend();
        if (!alive) return;
        setInfo(app);
        const restored = await window.agentAPI.auth.restore();
        if (alive) setAuth(restored);
        try {
          const policy = await window.agentAPI.policy.getEffective();
          if (alive) setPolicy(policy);
        } catch {
          /* mock/no policy */
        }
        try {
          const pending = await window.agentAPI.notice.getPending();
          if (alive) pending.forEach(addNotice);
        } catch {
          /* ignore */
        }
        unsubs.push(window.agentAPI.auth.onAuthChanged((s) => setAuth(s)));
        unsubs.push(window.agentAPI.policy.onPolicyUpdate((p) => setPolicy(p)));
        unsubs.push(
          window.agentAPI.notice.onNotice((n) => {
            addNotice(n);
            if (n.displayType === 'modal') useAppStore.getState().openModal(n.id);
          }),
        );
        unsubs.push(window.agentAPI.notice.onNoticeRecall((id) => removeNotice(id)));
        unsubs.push(window.agentAPI.updater.onUpdateAvailable(() => undefined));
      } finally {
        if (alive) setBooted(true);
      }
    })();
    return () => {
      alive = false;
      unsubs.forEach((u) => u());
    };
  }, [setInfo, setAuth, setPolicy, addNotice, removeNotice]);

  async function logout() {
    try {
      await window.agentAPI.auth.logout();
    } finally {
      setAuth({ authenticated: false, user: null, mock: Boolean(info?.mock) });
    }
  }

  function useEmployee(key: string) {
    setFocusEmployee(key);
    setTab('workbench');
  }

  if (!booted) {
    return (
      <div className="h-full flex flex-col" style={{ background: 'var(--bg-canvas)' }}>
        <TitleBar />
        <div className="flex-1 flex items-center justify-center text-[13px] muted">正在初始化内网客户端…</div>
      </div>
    );
  }

  if (!auth.authenticated) {
    return (
      <div className="h-full flex flex-col" style={{ background: 'var(--bg-canvas)' }}>
        <TitleBar subtitle="企业工作 Agent 平台" />
        <div className="flex-1 min-h-0">
          <LoginPage />
        </div>
      </div>
    );
  }

  return (
    <div className="h-full flex flex-col" style={{ background: 'var(--bg-canvas)' }}>
      <TitleBar subtitle={auth.user ? `${auth.user.name} · ${auth.user.departmentName}` : undefined} />
      <NoticeLayer />
      <div className="flex-1 flex min-h-0">
        {/* 侧边导航 */}
        <nav
          className="w-[72px] shrink-0 flex flex-col items-center py-3 gap-1"
          style={{
            background: 'var(--bg-rail)',
            backdropFilter: 'blur(18px) saturate(130%)',
            WebkitBackdropFilter: 'blur(18px) saturate(130%)',
            borderRight: '1px solid var(--border)'
          }}
        >
          {TABS.map((t) => {
            const Icon = t.icon;
            const active = tab === t.key;
            return (
              <button
                key={t.key}
                onClick={() => setTab(t.key)}
                className="w-[56px] py-2 rounded-[10px] flex flex-col items-center gap-0.5 text-[12px]"
                style={{ background: active ? 'var(--accent-soft)' : 'transparent', color: active ? 'var(--accent)' : 'var(--text-muted)' }}
                aria-current={active ? 'page' : undefined}
              >
                <Icon size={18} />
                {t.label}
              </button>
            );
          })}
          <div className="mt-auto">
            <button
              onClick={logout}
              className="w-[56px] py-2 rounded-[10px] flex flex-col items-center gap-0.5 text-[12px]"
              style={{ color: 'var(--text-muted)' }}
              aria-label="退出登录"
            >
              <LogOut size={18} />
              退出
            </button>
          </div>
        </nav>

        {/* 主内容区 */}
        <div className="flex-1 flex flex-col min-w-0 min-h-0">
          {tab === 'workbench' ? <WorkbenchPage initialKey={focusEmployee} /> : null}
          {tab === 'market' ? <MarketPage onUse={useEmployee} /> : null}
          {tab === 'studio' ? <StudioPage /> : null}
          {tab === 'settings' ? <SettingsPage /> : null}
        </div>
      </div>
    </div>
  );
}
