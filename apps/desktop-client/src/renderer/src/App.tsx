import { useEffect, useState } from 'react';
import { Bell, Boxes, LayoutGrid, LogOut, Settings as SettingsIcon, Store } from 'lucide-react';
import { initBackend } from './lib/backend';
import { applyTheme, useAppStore } from './store';
import { useRunsStore } from './lib/runs-store';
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
  const [menuOpen, setMenuOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const notices = useAppStore((s) => s.notices);
  const dismissed = useAppStore((s) => s.dismissedNotices);
  const dismiss = useAppStore((s) => s.dismiss);
  const runs = useRunsStore((s) => s.runs);
  const unread = notices.filter((n) => !dismissed.includes(n.id)).length;
  const completed = Object.values(runs)
    .filter((r) => r.status === 'COMPLETED')
    .slice(-5)
    .reverse();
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
    <div className="h-full flex flex-col" style={{ background: 'transparent' }}>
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
          {/* 与 MCode 一致：账号菜单 + 通知，取代原来五个平铺按钮 */}
          <button
            onClick={() => { setMenuOpen((v) => !v); setNotifOpen(false); }}
            className="w-[40px] h-[40px] rounded-full grid place-items-center text-[14px] font-semibold text-white"
            style={{ background: 'var(--grad-accent)' }}
            title={auth.user?.name ?? '账号'
            }
            aria-label="账号菜单"
            aria-expanded={menuOpen}
          >
            {auth.user?.name.slice(0, 1) ?? 'B'}
          </button>
          <button
            onClick={() => { setNotifOpen((v) => !v); setMenuOpen(false); }}
            className="relative w-[40px] h-[40px] rounded-[12px] grid place-items-center"
            style={{
              color: notifOpen ? 'var(--accent)' : 'var(--text-muted)',
              background: notifOpen ? 'var(--accent-soft)' : 'transparent',
            }}
            aria-label="通知"
            title="通知"
          >
            <Bell size={18} />
            {unread ? <span className="rail-dot" /> : null}
          </button>
        </nav>

        {menuOpen ? (
          <>
            <div className="rail-mask" onClick={() => setMenuOpen(false)} />
            <div className="rail-pop rail-menu" role="menu">
              <div className="rail-pop-h">
                {auth.user?.name}
                <span>{auth.user?.departmentName ?? ''}</span>
              </div>
              {TABS.map((t) => {
                const Icon = t.icon;
                const active = tab === t.key;
                return (
                  <button
                    key={t.key}
                    className="rail-item"
                    style={active ? { color: 'var(--accent)', background: 'var(--accent-soft)' } : undefined}
                    onClick={() => {
                      setTab(t.key);
                      setMenuOpen(false);
                    }}
                  >
                    <Icon size={14} />
                    {t.label}
                  </button>
                );
              })}
              <div className="rail-sep" />
              <button className="rail-item" onClick={logout}>
                <LogOut size={14} /> 退出登录
              </button>
            </div>
          </>
        ) : null}

        {notifOpen ? (
          <>
            <div className="rail-mask" onClick={() => setNotifOpen(false)} />
            <div className="rail-pop rail-notif">
              <div className="rail-pop-h">通知<span>{unread ? `${unread} 条未读` : '全部已读'}</span></div>
              <div className="rail-sec">全员通知</div>
              {notices.length ? (
                notices.map((n) => (
                  <button
                    key={n.id}
                    className="rail-item rail-item-col"
                    onClick={() => dismiss(n.id)}
                    title="点击标记已读"
                  >
                    <span className="rail-item-title">{n.title}</span>
                    <span className="rail-item-sub">
                      {n.severity === 'critical' ? '重要' : n.severity === 'warning' ? '提醒' : '通知'} ·{' '}
                      {new Date(n.publishedAt).toLocaleString()}
                    </span>
                  </button>
                ))
              ) : (
                <div className="rail-empty">暂无全员通知</div>
              )}
              <div className="rail-sec">我的任务</div>
              {completed.length ? (
                completed.map((r) => (
                  <div key={r.taskId} className="rail-item rail-item-col">
                    <span className="rail-item-title">{r.employeeKey} · 已完成</span>
                    <span className="rail-item-sub mono">
                      {r.taskId.slice(0, 8)} · 交付物 {r.deliverables.length}
                    </span>
                  </div>
                ))
              ) : (
                <div className="rail-empty">还没有完成的任务</div>
              )}
            </div>
          </>
        ) : null}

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
