import { beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AuditPage } from '../pages/AuditPage';
import { enableMockApi, renderWithProviders } from './utils';

beforeEach(() => {
  enableMockApi();
});

describe('全局审计日志', () => {
  it('展示总数、风险标签并可翻页', async () => {
    const user = userEvent.setup();
    renderWithProviders(<AuditPage />);

    expect(await screen.findByText(/共 28 条/)).toBeInTheDocument();
    expect(screen.getAllByText('管理端').length).toBeGreaterThan(0);
    expect(screen.getAllByText('高').length).toBeGreaterThan(0);

    await user.click(screen.getByRole('button', { name: /下一页/ }));
    expect(await screen.findByText(/第 2 \//)).toBeInTheDocument();
  }, 15000);

  it('搜索无结果时展示空态', async () => {
    const user = userEvent.setup();
    renderWithProviders(<AuditPage />);
    await screen.findByText(/共 28 条/);

    await user.type(screen.getByLabelText('搜索摘要 / 操作人 / 目标'), '不存在的关键字');
    expect(await screen.findByText('没有匹配的审计事件', {}, { timeout: 3000 })).toBeInTheDocument();
  }, 15000);

  it('开始日期晚于结束日期时提示错误', async () => {
    renderWithProviders(<AuditPage />);
    await screen.findByText(/共 28 条/);

    fireEvent.change(screen.getByLabelText('开始日期'), { target: { value: '2026-12-31' } });
    fireEvent.change(screen.getByLabelText('结束日期'), { target: { value: '2026-12-01' } });
    expect(await screen.findByText('开始日期不能晚于结束日期')).toBeInTheDocument();
  }, 15000);
});
