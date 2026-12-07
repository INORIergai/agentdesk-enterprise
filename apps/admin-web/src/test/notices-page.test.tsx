import { beforeEach, describe, expect, it } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NoticesPage } from '../pages/NoticesPage';
import { enableMockApi, renderWithProviders } from './utils';

beforeEach(() => {
  enableMockApi();
});

describe('全员通知页', () => {
  it('三种展示形式实时预览并随输入更新', async () => {
    const user = userEvent.setup();
    renderWithProviders(<NoticesPage />);

    await screen.findByText('撰写全员客户端通知');
    expect(screen.getByText('（请输入通知标题）')).toBeInTheDocument();

    await user.type(screen.getByLabelText(/通知标题/), '网关维护通知');
    expect(screen.getByText('网关维护通知')).toBeInTheDocument();

    const select = screen.getByLabelText('展示形式');
    await user.selectOptions(select, 'modal');
    expect(screen.getByText('我知道了')).toBeInTheDocument();

    await user.selectOptions(select, 'tray');
    expect(screen.getByText('Windows 11 桌面右下角系统托盘区域')).toBeInTheDocument();
    expect(screen.getByText('AgentDesk Enterprise · 刚刚')).toBeInTheDocument();
  });

  it('空标题提交展示校验错误且不调用接口', async () => {
    const user = userEvent.setup();
    renderWithProviders(<NoticesPage />);
    await screen.findByText('撰写全员客户端通知');

    await user.click(screen.getByRole('button', { name: /立即推送至客户端/ }));
    expect(await screen.findByText('请填写通知标题')).toBeInTheDocument();
    expect(screen.getByText('请填写通知正文')).toBeInTheDocument();
    expect(screen.queryByText(/已推送「/)).toBeNull();
  });

  it('历史通知展示送达/已读并可发起撤回确认', async () => {
    const user = userEvent.setup();
    renderWithProviders(<NoticesPage />);

    expect(await screen.findByText('AgentDesk v1.3.0-rc.1 灰度试点开启')).toBeInTheDocument();
    expect(screen.getByText(/已送达 28\/28/)).toBeInTheDocument();

    const recallButtons = screen.getAllByRole('button', { name: '撤回' });
    await user.click(recallButtons[0]);
    expect(await screen.findByText('确认撤回通知')).toBeInTheDocument();
  });
});
