import { beforeEach, describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BugsPage } from '../pages/BugsPage';
import { enableMockApi, renderWithProviders } from './utils';

beforeEach(() => {
  enableMockApi();
});

describe('Bug 中心', () => {
  it('按 fingerprint 聚合列表并可打开脱敏详情抽屉', async () => {
    const user = userEvent.setup();
    renderWithProviders(<BugsPage />);

    const row = await screen.findByRole('button', { name: '查看 ERR_MCP_FS_EACCES 详情' });
    expect(within(row).getByText('P1')).toBeInTheDocument();

    await user.click(row);
    expect(await screen.findByText('完整调用堆栈（Stack Trace）')).toBeInTheDocument();
    expect(screen.getByText('脱敏操作轨迹（Breadcrumbs）')).toBeInTheDocument();
    expect(screen.getByText('已剥离 Token / 路径 / 正文')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '导出 .json' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '复制 Issue' })).toBeInTheDocument();
  }, 15000);

  it('状态流转后列表重新聚合为修复中', async () => {
    const user = userEvent.setup();
    renderWithProviders(<BugsPage />);

    await user.click(await screen.findByRole('button', { name: '查看 ERR_MCP_FS_EACCES 详情' }));
    await screen.findByText('完整调用堆栈（Stack Trace）');
    await user.click(screen.getByRole('button', { name: '标记修复中' }));

    await waitFor(
      () => {
        const refreshed = screen.getByRole('button', { name: '查看 ERR_MCP_FS_EACCES 详情' });
        expect(within(refreshed).getByText('修复中')).toBeInTheDocument();
      },
      { timeout: 4000 },
    );
  }, 15000);

  it('来源筛选可收窄列表', async () => {
    const user = userEvent.setup();
    renderWithProviders(<BugsPage />);
    await screen.findByRole('button', { name: '查看 ERR_MCP_FS_EACCES 详情' });

    await user.click(screen.getByRole('button', { name: 'Main' }));
    expect(screen.queryByRole('button', { name: '查看 ERR_MCP_FS_EACCES 详情' })).toBeNull();
    expect(screen.getByRole('button', { name: '查看 ERR_DIFY_MCP_504 详情' })).toBeInTheDocument();
  }, 15000);
});
