import { beforeEach, describe, expect, it } from 'vitest';
import { screen } from '@testing-library/react';
import { UsersPage } from '../pages/UsersPage';
import { enableMockApi, renderWithProviders } from './utils';

beforeEach(() => {
  enableMockApi();
});

describe('用户与权限管理', () => {
  it('展示账号列表、角色与启用状态', async () => {
    renderWithProviders(<UsersPage />);

    expect(await screen.findByText('刘伟')).toBeInTheDocument();
    expect(screen.getByText('陈宇')).toBeInTheDocument();
    expect(screen.getByText('用户与权限管理')).toBeInTheDocument();
    // 角色标签与状态标签均渲染
    expect(screen.getAllByText('部门管理员').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('平台管理员').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('已禁用')).toBeInTheDocument();
  });

  it('平台管理员可打开新增用户表单', async () => {
    const userEvent = (await import('@testing-library/user-event')).default;
    const user = userEvent.setup();
    renderWithProviders(<UsersPage />);
    await screen.findByText('刘伟');

    await user.click(screen.getByRole('button', { name: '新增用户' }));
    expect(await screen.findByText('邮箱')).toBeInTheDocument();
    expect(screen.getAllByText('角色').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByRole('button', { name: '创建账号' })).toBeInTheDocument();
  });
});
