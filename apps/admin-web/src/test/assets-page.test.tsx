import { beforeEach, describe, expect, it } from 'vitest';
import { screen } from '@testing-library/react';
import { AssetsPage } from '../pages/AssetsPage';
import { enableMockApi, renderWithProviders } from './utils';

beforeEach(() => {
  enableMockApi();
});

describe('资产审核与配额', () => {
  it('未满足门禁的资产禁用批准按钮并说明原因', async () => {
    renderWithProviders(<AssetsPage />);

    expect(await screen.findByText(/合同条款比对 Skill/)).toBeInTheDocument();

    const approveButtons = screen.getAllByRole('button', { name: '批准发布' });
    expect(approveButtons).toHaveLength(3);
    const disabled = approveButtons.filter((b) => (b as HTMLButtonElement).disabled);
    expect(disabled).toHaveLength(1);

    expect(screen.getByText(/批准按钮已置灰/)).toBeInTheDocument();
    expect(screen.getAllByText(/72\.0%/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/静态扫描 pending/).length).toBeGreaterThan(0);
  }, 15000);

  it('配额进度条与降级标识可见', async () => {
    renderWithProviders(<AssetsPage />);

    expect(await screen.findByText('部门 LiteLLM 月度预算配额')).toBeInTheDocument();
    expect(await screen.findByText('供应链中心')).toBeInTheDocument();
    expect(screen.getByText('已降级')).toBeInTheDocument();
    expect(screen.getByLabelText('供应链中心 月度预算使用率')).toHaveAttribute(
      'aria-valuenow',
      '99',
    );
  }, 15000);
});
