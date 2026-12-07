import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, Cable, FlaskConical, PlugZap, Terminal } from 'lucide-react';
import type { McpToolRecord } from '@agentdesk/shared-types';
import { adminApi } from '../lib/api/endpoints';
import { qk } from '../hooks/queries';
import { Card, CardBody, CardHeader } from '../components/ui/Card';
import { Pill, SeverityPill } from '../components/ui/Pill';
import { Segmented } from '../components/ui/Segmented';
import { EmptyState, ErrorState, LoadingBlock } from '../components/ui/States';

const TRANSPORT_LABEL: Record<McpToolRecord['transportType'], string> = {
  cloud_http: 'cloud_http',
  local_stdio: 'local_stdio',
};

const STATUS_LABEL: Record<McpToolRecord['status'], string> = {
  active: '已启用',
  deprecated: '已弃用',
  disabled: '已禁用',
};

function ConnectorRow({ connector }: { connector: McpToolRecord }) {
  const isMock = Boolean(connector.mock);
  return (
    <tr
      className="clickable-row"
      style={
        isMock
          ? {
              background: 'var(--warning-soft)',
              boxShadow: 'inset 3px 0 0 var(--warning)',
            }
          : undefined
      }
    >
      <td>
        <div className="flex items-center gap-2 flex-wrap">
          <strong className="text-[12.5px]">{connector.name}</strong>
          {isMock ? (
            <Pill tone="warning" className="font-bold">
              <FlaskConical size={10} aria-hidden="true" />
              模拟
            </Pill>
          ) : null}
          {connector.status !== 'active' ? (
            <Pill tone="muted">{STATUS_LABEL[connector.status]}</Pill>
          ) : null}
        </div>
        <div className="mono text-[10.5px] text-faint mt-0.5">{connector.toolKey}</div>
        {isMock ? (
          <div className="text-[10.5px] mt-1 flex items-center gap-1" style={{ color: 'var(--warning)' }}>
            <AlertTriangle size={10} aria-hidden="true" />
            未配置真实地址，当前使用内置桩；返回数据为模拟结果。
          </div>
        ) : null}
      </td>
      <td>
        <span className="inline-flex items-center gap-1.5 mono text-[11px] text-secondary">
          {connector.transportType === 'local_stdio' ? (
            <Terminal size={11} aria-hidden="true" />
          ) : (
            <Cable size={11} aria-hidden="true" />
          )}
          {TRANSPORT_LABEL[connector.transportType]}
        </span>
      </td>
      <td>
        <span
          className="mono text-[11px] text-secondary break-all"
          style={{ display: 'inline-block', maxWidth: 340 }}
        >
          {connector.endpointOrCmd}
        </span>
      </td>
      <td>
        <SeverityPill value={connector.riskLevel} />
        <span className="ml-1 text-[10.5px] text-faint">
          {connector.riskLevel === 'high' ? '高' : connector.riskLevel === 'medium' ? '中' : '低'}
        </span>
      </td>
      <td>
        <Pill
          tone={
            connector.status === 'active'
              ? 'success'
              : connector.status === 'disabled'
                ? 'muted'
                : 'warning'
          }
        >
          {STATUS_LABEL[connector.status]}
        </Pill>
      </td>
      <td>
        {isMock ? (
          <span className="text-[11px] font-semibold" style={{ color: 'var(--warning)' }}>
            模拟连接器
          </span>
        ) : (
          <span className="text-[11px] text-faint">真实连接</span>
        )}
      </td>
    </tr>
  );
}

export function ConnectorsPage() {
  const query = useQuery({ queryKey: qk.connectors, queryFn: adminApi.connectors });
  const [filter, setFilter] = useState<'all' | 'mock' | 'real'>('all');

  const connectors = query.data ?? [];
  const mockCount = connectors.filter((c) => c.mock).length;
  const localCount = connectors.filter((c) => c.transportType === 'local_stdio').length;
  const highRisk = connectors.filter((c) => c.riskLevel === 'high').length;

  const filtered = connectors.filter((c) =>
    filter === 'all' ? true : filter === 'mock' ? Boolean(c.mock) : !c.mock,
  );

  return (
    <>
      {mockCount > 0 ? (
        <div
          className="rounded-[10px] px-3.5 py-2.5 flex items-start gap-2 text-[12px]"
          style={{
            background: 'var(--warning-soft)',
            border: '1px solid rgba(180,83,9,0.3)',
            color: 'var(--warning)',
          }}
          role="note"
        >
          <FlaskConical size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
          <div>
            <strong>{mockCount} 个连接器当前为「模拟」状态。</strong>{' '}
            Dify 商用版、Teams Bot 或 LiteLLM 未配置真实地址时，控制面会返回内置桩结果，并在接口中标记{' '}
            <span className="mono">mock: true</span>。模拟连接器不可用于生产验收。
          </div>
        </div>
      ) : null}

      <div className="kpi-grid">
        <Card>
          <CardBody>
            <div className="text-[11.5px] text-secondary">连接器总数</div>
            <div className="mono text-[24px] font-bold mt-1">{connectors.length}</div>
          </CardBody>
        </Card>
        <Card>
          <CardBody>
            <div className="text-[11.5px] text-secondary">模拟连接器</div>
            <div className="mono text-[24px] font-bold mt-1" style={{ color: mockCount ? 'var(--warning)' : 'var(--success)' }}>
              {mockCount}
            </div>
          </CardBody>
        </Card>
        <Card>
          <CardBody>
            <div className="text-[11.5px] text-secondary">本地 stdio 连接器</div>
            <div className="mono text-[24px] font-bold mt-1">{localCount}</div>
          </CardBody>
        </Card>
        <Card>
          <CardBody>
            <div className="text-[11.5px] text-secondary">高风险连接器</div>
            <div className="mono text-[24px] font-bold mt-1" style={{ color: 'var(--danger)' }}>
              {highRisk}
            </div>
          </CardBody>
        </Card>
      </div>

      <Card>
        <CardHeader
          title="MCP 连接器与工具注册表"
          description="只读视图；连接器配置由控制面环境变量与 MCP Server 注册决定"
          actions={
            <div className="flex items-center gap-2">
              <Pill tone="muted">
                <PlugZap size={10} aria-hidden="true" />
                /api/admin/connectors
              </Pill>
              <Segmented
                ariaLabel="按连接器类型筛选"
                value={filter}
                onChange={setFilter}
                options={[
                  { value: 'all', label: '全部' },
                  { value: 'mock', label: `模拟 ${mockCount}` },
                  { value: 'real', label: '真实' },
                ]}
              />
            </div>
          }
        />
        {query.isLoading ? (
          <LoadingBlock rows={6} label="正在加载连接器状态" />
        ) : query.isError ? (
          <ErrorState
            message={query.error instanceof Error ? query.error.message : '无法读取连接器状态'}
            onRetry={() => void query.refetch()}
          />
        ) : filtered.length === 0 ? (
          <EmptyState
            icon={<PlugZap size={18} />}
            title="没有符合筛选条件的连接器"
            description="切换筛选查看其他连接器；模拟连接器会以橙色行高亮标注。"
            compact
          />
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>连接器</th>
                  <th>传输方式</th>
                  <th>端点 / 启动命令</th>
                  <th>风险</th>
                  <th>状态</th>
                  <th>数据来源</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((connector) => (
                  <ConnectorRow key={connector.id} connector={connector} />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}
