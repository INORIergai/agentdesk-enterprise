import { beforeEach, describe, expect, it } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PolicyPage } from '../pages/PolicyPage';
import { enableMockApi, renderWithProviders } from './utils';

beforeEach(() => {
  enableMockApi();
});

describe('策略下发页', () => {
  it('展示逐项开关与锁定按钮，改动后出现吸底下发条并可发布', async () => {
    const user = userEvent.setup();
    renderWithProviders(<PolicyPage />);

    expect(await screen.findByText('LiteLLM 内网网关地址')).toBeInTheDocument();
    expect(screen.getByText(/公司强制策略/)).toBeInTheDocument();

    // 初始无未下发变更
    expect(screen.queryByRole('region', { name: '待下发策略变更' })).not.toBeInTheDocument();

    const lockButton = screen.getByRole('button', {
      name: '强制锁定：本地文件仅限授权工作目录',
    });
    await user.click(lockButton);

    expect(screen.getByRole('region', { name: '待下发策略变更' })).toBeInTheDocument();
    expect(screen.getByText('有未下发变更')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /下发策略到在线客户端/ }));

    expect(await screen.findByText('策略广播已下发', {}, { timeout: 4000 })).toBeInTheDocument();
    expect(screen.getAllByText(/Policy v25/).length).toBeGreaterThan(0);
  }, 15000);

  it('切换部门层级时，公司锁定字段禁用并标记来源', async () => {
    const user = userEvent.setup();
    renderWithProviders(<PolicyPage />);

    await screen.findByText('LiteLLM 内网网关地址');
    await user.click(screen.getByRole('button', { name: '部门默认' }));

    const gateway = await screen.findByRole('textbox', { name: 'LiteLLM 内网网关地址' });
    expect(gateway).toBeDisabled();
    expect(screen.getAllByText('公司锁定').length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: '强制锁定：LiteLLM 内网网关地址' })).toBeNull();
  }, 15000);
});
