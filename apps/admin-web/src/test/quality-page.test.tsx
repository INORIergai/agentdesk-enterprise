import { beforeEach, describe, expect, it } from 'vitest';
import { screen, within } from '@testing-library/react';
import { QualityPage } from '../pages/QualityPage';
import { enableMockApi, renderWithProviders } from './utils';

beforeEach(() => {
  enableMockApi();
});

describe('AI 员工质量', () => {
  it('展示采纳/修正/点踩聚合，并明确不展示正文', async () => {
    renderWithProviders(<QualityPage />);

    expect((await screen.findAllByText('SF/DX 课题初审员')).length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText('85.1%')).toBeInTheDocument();
    expect(screen.getByText('222')).toBeInTheDocument();
    expect(screen.getByText(/不展示输入快照与交付物正文/)).toBeInTheDocument();

    // 员工、版本、SOP 步骤三张表都能定位到数据
    expect(screen.getAllByText('SF/DX 课题初审员').length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText('sfdx-review-report-gen@1.0.1')).toBeInTheDocument();
    expect(screen.getByText('按 Manifest 版本')).toBeInTheDocument();
  });

  it('员工行展示版本、样本数与最近反馈时间', async () => {
    renderWithProviders(<QualityPage />);
    const names = await screen.findAllByText('SF/DX 课题初审员');
    const row = names[0]!.closest('tr');
    expect(row).not.toBeNull();
    const cells = within(row!);
    expect(cells.getByText('1.0.1')).toBeInTheDocument();
    expect(cells.getByText('128')).toBeInTheDocument();
    expect(cells.getByText('112')).toBeInTheDocument();
  });
});
