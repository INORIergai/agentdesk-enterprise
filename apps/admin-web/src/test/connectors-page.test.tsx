import { beforeEach, describe, expect, it } from 'vitest';
import { screen } from '@testing-library/react';
import { ConnectorsPage } from '../pages/ConnectorsPage';
import { enableMockApi, renderWithProviders } from './utils';

beforeEach(() => {
  enableMockApi();
});

describe('连接器状态', () => {
  it('mock 连接器醒目标注「模拟」并给出说明', async () => {
    renderWithProviders(<ConnectorsPage />);

    expect(await screen.findByText('Dify 商用版工作流')).toBeInTheDocument();
    expect(screen.getByText(/个连接器当前为「模拟」状态/)).toBeInTheDocument();

    const mockBadges = screen.getAllByText('模拟', { exact: true });
    expect(mockBadges.length).toBeGreaterThanOrEqual(2);
    expect(screen.getAllByText('模拟连接器').length).toBeGreaterThanOrEqual(2);
    expect(screen.getAllByText(/未配置真实地址/).length).toBeGreaterThanOrEqual(2);
  });

  it('可按模拟/真实筛选连接器', async () => {
    const userEvent = (await import('@testing-library/user-event')).default;
    const user = userEvent.setup();
    renderWithProviders(<ConnectorsPage />);
    await screen.findByText('Dify 商用版工作流');

    await user.click(screen.getByRole('button', { name: '真实' }));
    expect(screen.queryByText('Dify 商用版工作流')).toBeNull();
    expect(screen.getByText('LiteLLM 统一网关')).toBeInTheDocument();
  });
});
