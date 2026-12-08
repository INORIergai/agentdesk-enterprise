import { beforeEach, describe, expect, it } from 'vitest';
import { screen } from '@testing-library/react';
import { ModelSettingsPage } from '../pages/ModelSettingsPage';
import { enableMockApi, renderWithProviders } from './utils';

beforeEach(() => {
  enableMockApi();
});

describe('模型网关配置', () => {
  it('展示当前生效配置且不泄露 API Key 明文', async () => {
    renderWithProviders(<ModelSettingsPage />);

    expect(await screen.findByText('模型网关配置（OpenAI 兼容 / LiteLLM）')).toBeInTheDocument();
    // 只读快照展示脱敏的 Key 提示，而非明文
    expect(screen.getAllByText(/已配置 .*8f3a/).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByDisplayValue('http://litellm.internal:4000/v1')).toBeInTheDocument();
    expect(screen.getByDisplayValue('internal-fast')).toBeInTheDocument();
  });

  it('测试连接返回连通结果', async () => {
    const userEvent = (await import('@testing-library/user-event')).default;
    const user = userEvent.setup();
    renderWithProviders(<ModelSettingsPage />);
    await screen.findByText('模型网关配置（OpenAI 兼容 / LiteLLM）');

    await user.click(screen.getByRole('button', { name: '测试连接' }));
    expect(await screen.findByText(/连通正常/)).toBeInTheDocument();
  });
});
