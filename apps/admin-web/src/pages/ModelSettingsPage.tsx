import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Cpu, KeyRound, Server, ShieldCheck, XCircle, Zap } from 'lucide-react';
import { adminApi, type LlmTestResult } from '../lib/api/endpoints';
import { qk } from '../hooks/queries';
import { toast } from '../store/ui';
import { useIsPlatformAdmin } from '../store/auth';
import { Card, CardHeader } from '../components/ui/Card';
import { Button } from '../components/ui/Button';
import { Pill } from '../components/ui/Pill';
import { TextField } from '../components/ui/Field';
import { LoadingBlock, ErrorState } from '../components/ui/States';

const SOURCE_LABEL: Record<'database' | 'env' | 'none', string> = {
  database: '数据库配置（管理端）',
  env: '环境变量（.env）',
  none: '未配置（Mock 演示）',
};

export function ModelSettingsPage() {
  const queryClient = useQueryClient();
  const canManage = useIsPlatformAdmin();
  const query = useQuery({ queryKey: qk.llmSettings, queryFn: adminApi.llmSettings });

  const [baseUrl, setBaseUrl] = useState('');
  const [model, setModel] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [testResult, setTestResult] = useState<LlmTestResult | null>(null);

  const settings = query.data;

  useEffect(() => {
    if (!settings) return;
    setBaseUrl(settings.baseUrl ?? '');
    setModel(settings.model ?? '');
    setApiKey('');
  }, [settings]);

  const saveMutation = useMutation({
    mutationFn: () =>
      adminApi.updateLlmSettings({
        baseUrl: baseUrl.trim(),
        model: model.trim() || undefined,
        // 只有输入了新 Key 才提交；留空表示保持不变
        ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: qk.llmSettings });
      setApiKey('');
      setTestResult(null);
      toast('模型网关配置已保存', 'success');
    },
    onError: (err: Error) => toast(err.message, 'danger'),
  });

  const clearKeyMutation = useMutation({
    mutationFn: () => adminApi.updateLlmSettings({ apiKey: '' }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: qk.llmSettings });
      toast('已清除保存的 API Key', 'success');
    },
    onError: (err: Error) => toast(err.message, 'danger'),
  });

  const testMutation = useMutation({
    mutationFn: () => adminApi.testLlm(),
    onSuccess: (res) => {
      setTestResult(res);
      toast(res.ok ? '模型网关连通正常' : res.message, res.ok ? 'success' : 'warning');
    },
    onError: (err: Error) => toast(err.message, 'danger'),
  });

  return (
    <>
      <div
        className="rounded-[10px] px-3.5 py-2.5 flex items-start gap-2 text-[12px]"
        style={{
          background: 'var(--accent-soft, rgba(37,99,235,0.08))',
          border: '1px solid rgba(37,99,235,0.25)',
          color: 'var(--text-secondary)',
        }}
        role="note"
      >
        <ShieldCheck size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
        <div>
          <strong>API Key 安全说明：</strong>
          密钥仅在服务端加密存储（AES-256-GCM），任何页面与接口都不会回传明文，仅显示“是否已配置 + 末四位”。
          客户端与浏览器不接触密钥，模型调用由控制面统一转发。
        </div>
      </div>

      {query.isLoading ? (
        <LoadingBlock rows={5} label="正在加载模型网关配置" />
      ) : query.isError ? (
        <ErrorState
          message={query.error instanceof Error ? query.error.message : '无法读取模型网关配置'}
          onRetry={() => void query.refetch()}
        />
      ) : (
        <div className="grid gap-4" style={{ gridTemplateColumns: 'minmax(0, 1.4fr) minmax(0, 1fr)' }}>
          <Card>
            <CardHeader
              title="模型网关配置（OpenAI 兼容 / LiteLLM）"
              description="配置内网大模型网关地址、默认模型与 API Key；保存后即时生效，无需重启控制面"
              actions={<Pill tone={settings?.source === 'none' ? 'warning' : 'success'}>{SOURCE_LABEL[settings?.source ?? 'none']}</Pill>}
            />
            <div className="card-body flex flex-col gap-3">
              <TextField
                label="网关地址（Base URL）"
                mono
                placeholder="http://litellm.internal:4000/v1"
                value={baseUrl}
                disabled={!canManage}
                hint="填写到 /v1 或 /api 前缀为止；系统会自动追加 /chat/completions 与 /models。留空则使用 Mock 演示模型。"
                onChange={(e) => setBaseUrl(e.target.value)}
              />
              <TextField
                label="默认模型"
                mono
                placeholder="internal-fast"
                value={model}
                disabled={!canManage}
                onChange={(e) => setModel(e.target.value)}
              />
              <TextField
                label="API Key"
                type="password"
                mono
                placeholder={
                  settings?.apiKeyConfigured
                    ? `已配置 ${settings.apiKeyHint ?? '••••'}，留空则不修改`
                    : '在此粘贴模型网关 API Key'
                }
                value={apiKey}
                disabled={!canManage}
                autoComplete="new-password"
                hint="留空表示保持现有密钥不变；如需替换，直接输入新 Key 后保存。"
                onChange={(e) => setApiKey(e.target.value)}
              />

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <Button
                  variant="primary"
                  icon={<Server size={13} />}
                  disabled={!canManage}
                  loading={saveMutation.isPending}
                  onClick={() => saveMutation.mutate()}
                >
                  保存配置
                </Button>
                <Button
                  variant="surface"
                  icon={<Zap size={13} />}
                  disabled={!canManage}
                  loading={testMutation.isPending}
                  onClick={() => testMutation.mutate()}
                >
                  测试连接
                </Button>
                {settings?.apiKeyConfigured ? (
                  <Button
                    variant="danger-soft"
                    icon={<KeyRound size={13} />}
                    disabled={!canManage || clearKeyMutation.isPending}
                    onClick={() => clearKeyMutation.mutate()}
                  >
                    清除 API Key
                  </Button>
                ) : null}
                {!canManage ? <span className="text-[11.5px] text-faint">仅平台管理员可修改</span> : null}
              </div>

              {testResult ? (
                <div
                  className="flex items-start gap-2 rounded-[8px] px-3 py-2 text-[12px]"
                  style={{
                    background: testResult.ok ? 'var(--success-soft, rgba(22,163,74,0.1))' : 'var(--danger-soft, rgba(220,38,38,0.1))',
                    color: testResult.ok ? 'var(--success)' : 'var(--danger)',
                  }}
                  role="status"
                >
                  {testResult.ok ? (
                    <CheckCircle2 size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
                  ) : (
                    <XCircle size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
                  )}
                  <div>
                    <div className="font-semibold">{testResult.message}</div>
                    <div className="text-[11px] mt-0.5 opacity-80">
                      HTTP {testResult.status ?? '—'} · 耗时 {testResult.latencyMs}ms
                    </div>
                  </div>
                </div>
              ) : null}
            </div>
          </Card>

          <Card>
            <CardHeader title="当前生效配置" description="只读快照，API Key 永不展示明文" />
            <div className="card-body flex flex-col gap-3 text-[12.5px]">
              <Row icon={<Server size={13} />} label="网关地址">
                <span className="mono break-all">{settings?.baseUrl || '（未配置，使用 Mock）'}</span>
              </Row>
              <Row icon={<Cpu size={13} />} label="默认模型">
                <span className="mono">{settings?.model || '—'}</span>
              </Row>
              <Row icon={<KeyRound size={13} />} label="API Key">
                {settings?.apiKeyConfigured ? (
                  <Pill tone="success">已配置 {settings.apiKeyHint}</Pill>
                ) : (
                  <Pill tone="warning">未配置</Pill>
                )}
              </Row>
              <Row icon={<ShieldCheck size={13} />} label="配置来源">
                <Pill tone="muted">{SOURCE_LABEL[settings?.source ?? 'none']}</Pill>
              </Row>
              <div className="text-[11px] text-faint leading-relaxed pt-1 border-t border-line">
                修改后立即作用于新发起的任务；已运行任务沿用其启动时读取的配置。
                若未配置网关，控制面会自动回退到确定性 Mock 模型，用于离线演示与流程校验。
              </div>
            </div>
          </Card>
        </div>
      )}
    </>
  );
}

function Row({
  icon,
  label,
  children,
}: {
  icon: React.ReactNode;
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="inline-flex items-center gap-1.5 text-secondary">
        {icon}
        {label}
      </span>
      <span className="text-right">{children}</span>
    </div>
  );
}
