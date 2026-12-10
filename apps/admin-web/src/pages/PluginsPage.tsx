import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Blocks, PlugZap, RefreshCw, Sparkles } from 'lucide-react';
import type { ConnectorSummary, PluginSummary } from '@agentdesk/shared-types';
import { adminApi } from '../lib/api/endpoints';
import { toast } from '../store/ui';
import { Button } from '../components/ui/Button';
import { Card, CardBody, CardHeader } from '../components/ui/Card';
import { Pill } from '../components/ui/Pill';
import { EmptyState, ErrorState, LoadingBlock } from '../components/ui/States';

/**
 * 插件授权：管理员决定哪些能力包对全员开放。
 * 默认全开（数据库没有记录时即视为开启），关闭后客户端 `+` 菜单不再出现该插件。
 */
export function PluginsPage() {
  const queryClient = useQueryClient();
  const pluginsQ = useQuery({ queryKey: ['admin', 'plugins'], queryFn: () => adminApi.plugins() });
  const connectorsQ = useQuery({ queryKey: ['admin', 'connectors'], queryFn: () => adminApi.connectors() });

  const toggleM = useMutation({
    mutationFn: ({ key, enabled }: { key: string; enabled: boolean }) =>
      adminApi.setPlugin(key, enabled),
    onSuccess: (list, vars) => {
      queryClient.setQueryData(['admin', 'plugins'], list);
      toast(vars.enabled ? '已对全员开放该插件' : '已关闭该插件', 'success');
    },
    onError: (err: Error) => toast(err.message || '操作失败', 'danger'),
  });

  const toggleConnectorM = useMutation({
    mutationFn: ({ key, enabled }: { key: string; enabled: boolean }) =>
      adminApi.setConnector(key, enabled),
    onSuccess: (list, vars) => {
      queryClient.setQueryData(['admin', 'connectors'], list);
      toast(vars.enabled ? '已对全员开放该连接器' : '已关闭该连接器', 'success');
    },
    onError: (err: Error) => toast(err.message || '操作失败', 'danger'),
  });

  const items = pluginsQ.data ?? [];
  const enabledCount = items.filter((p) => p.enabledForAll).length;
  const connectors = connectorsQ.data ?? [];

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardHeader
          title="插件授权"
          description="技能与连接器的能力包；默认对全员开放，可按需关闭。"
          actions={
            <div className="flex items-center gap-2">
              <Pill tone={enabledCount === items.length ? 'success' : 'warning'}>
                {enabledCount}/{items.length} 已开放
              </Pill>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => void pluginsQ.refetch()}
                disabled={pluginsQ.isFetching}
              >
                <RefreshCw size={13} className={pluginsQ.isFetching ? 'animate-spin' : ''} /> 刷新
              </Button>
            </div>
          }
        />
        <CardBody>
          {pluginsQ.isLoading ? <LoadingBlock /> : null}
          {pluginsQ.isError ? (
            <ErrorState message={(pluginsQ.error as Error).message} onRetry={() => void pluginsQ.refetch()} />
          ) : null}
          {pluginsQ.isSuccess && items.length === 0 ? (
            <EmptyState title="暂无插件" description="控制面未返回插件目录。" />
          ) : null}
          {items.length ? (
            <div className="flex flex-col gap-2">
              {items.map((p) => (
                <PluginRow
                  key={p.pluginKey}
                  plugin={p}
                  busy={toggleM.isPending && toggleM.variables?.key === p.pluginKey}
                  onToggle={(enabled) => toggleM.mutate({ key: p.pluginKey, enabled })}
                />
              ))}
            </div>
          ) : null}
        </CardBody>
      </Card>

      <Card>
        <CardHeader
          title="连接器授权"
          description="企业统一配置的外部系统连接；默认对全员开放，关闭后客户端 + 菜单不再出现。"
          actions={
            <Button
              variant="ghost"
              size="sm"
              onClick={() => void connectorsQ.refetch()}
              disabled={connectorsQ.isFetching}
            >
              <RefreshCw size={13} className={connectorsQ.isFetching ? 'animate-spin' : ''} /> 刷新
            </Button>
          }
        />
        <CardBody>
          {connectorsQ.isLoading ? <LoadingBlock /> : null}
          {connectorsQ.isError ? (
            <ErrorState
              message={(connectorsQ.error as Error).message}
              onRetry={() => void connectorsQ.refetch()}
            />
          ) : null}
          {connectorsQ.isSuccess && connectors.length === 0 ? (
            <EmptyState title="暂无连接器" description="控制面未登记任何 MCP 连接器。" />
          ) : null}
          {connectors.length ? (
            <div className="flex flex-col gap-2">
              {connectors.map((c) => (
                <ConnectorRow
                  key={c.toolKey}
                  connector={c}
                  busy={toggleConnectorM.isPending && toggleConnectorM.variables?.key === c.toolKey}
                  onToggle={(enabled) => toggleConnectorM.mutate({ key: c.toolKey, enabled })}
                />
              ))}
            </div>
          ) : null}
        </CardBody>
      </Card>
    </div>
  );
}

function ConnectorRow({
  connector,
  busy,
  onToggle,
}: {
  connector: ConnectorSummary;
  busy: boolean;
  onToggle: (enabled: boolean) => void;
}) {
  return (
    <div
      className="flex items-start gap-3 rounded-xl px-3.5 py-3"
      style={{ border: '1px solid var(--border)', background: 'var(--bg-surface)' }}
    >
      <span
        className="grid place-items-center rounded-lg shrink-0"
        style={{
          width: 34,
          height: 34,
          background: connector.enabledForAll ? 'var(--accent-soft)' : 'var(--bg-muted)',
          color: connector.enabledForAll ? 'var(--accent)' : 'var(--text-muted)',
        }}
      >
        <PlugZap size={16} />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2 flex-wrap">
          <strong className="text-[13px]">{connector.name}</strong>
          <Pill tone="muted">{connector.transportType === 'cloud_http' ? '云端 HTTP' : '本地 stdio'}</Pill>
          {connector.mock ? <Pill tone="warning">模拟</Pill> : null}
          <span className="mono text-[10.5px] text-faint">{connector.toolKey}</span>
        </div>
        <p className="text-[11.5px] text-secondary mt-1 mono truncate">{connector.endpointOrCmd}</p>
      </div>
      <label className="flex items-center gap-2 shrink-0 cursor-pointer select-none">
        <span className="text-[11px] text-secondary">全员可用</span>
        <input
          type="checkbox"
          role="switch"
          checked={connector.enabledForAll}
          disabled={busy}
          onChange={(e) => onToggle(e.target.checked)}
          aria-label={`${connector.name} 对全员开放`}
          style={{ width: 34, height: 18, accentColor: 'var(--accent)' }}
        />
      </label>
    </div>
  );
}

function PluginRow({
  plugin,
  busy,
  onToggle,
}: {
  plugin: PluginSummary;
  busy: boolean;
  onToggle: (enabled: boolean) => void;
}) {
  return (
    <div
      className="flex items-start gap-3 rounded-xl px-3.5 py-3"
      style={{ border: '1px solid var(--border)', background: 'var(--bg-surface)' }}
    >
      <span
        className="grid place-items-center rounded-lg shrink-0"
        style={{
          width: 34,
          height: 34,
          background: plugin.enabledForAll ? 'var(--accent-soft)' : 'var(--bg-muted)',
          color: plugin.enabledForAll ? 'var(--accent)' : 'var(--text-muted)',
        }}
      >
        <Blocks size={16} />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2 flex-wrap">
          <strong className="text-[13px]">{plugin.name}</strong>
          <Pill tone="muted">{plugin.category}</Pill>
          <span className="mono text-[10.5px] text-faint">{plugin.pluginKey}</span>
        </div>
        <p className="text-[12px] text-secondary mt-1">{plugin.description}</p>
        <div className="flex items-center gap-3 flex-wrap mt-1.5 text-[10.5px] text-faint">
          <span className="inline-flex items-center gap-1">
            <Sparkles size={10} /> {plugin.skillKeys.length} 项技能
          </span>
          <span className="inline-flex items-center gap-1">
            <PlugZap size={10} /> {plugin.connectorKeys.length} 个连接器
          </span>
          <span className="mono truncate">{plugin.skillKeys.join(' · ')}</span>
        </div>
      </div>
      <label className="flex items-center gap-2 shrink-0 cursor-pointer select-none">
        <span className="text-[11px] text-secondary">全员可用</span>
        <input
          type="checkbox"
          role="switch"
          checked={plugin.enabledForAll}
          disabled={busy}
          onChange={(e) => onToggle(e.target.checked)}
          aria-label={`${plugin.name} 对全员开放`}
          style={{ width: 34, height: 18, accentColor: 'var(--accent)' }}
        />
      </label>
    </div>
  );
}
