import { beforeEach, describe, expect, it } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { LoginPage } from '../pages/LoginPage';
import { configureTransport } from '../lib/api';
import { createMockTransport } from '../lib/mock/adapter';
import { clearAuth } from './utils';

beforeEach(() => {
  clearAuth();
  configureTransport(createMockTransport());
});

function renderLogin() {
  return render(
    <MemoryRouter>
      <LoginPage />
    </MemoryRouter>,
  );
}

describe('登录页', () => {
  it('空表单提交展示邮箱与密码错误', async () => {
    const user = userEvent.setup();
    renderLogin();
    await user.click(screen.getByRole('button', { name: '登录' }));

    expect((await screen.findAllByText('请输入企业邮箱')).length).toBeGreaterThan(0);
    expect(screen.getAllByText('请输入密码').length).toBeGreaterThan(0);
    expect(sessionStorage.getItem('agentdesk.admin.token')).toBeNull();
  });

  it('格式错误与短密码给出可读错误', async () => {
    const user = userEvent.setup();
    renderLogin();
    await user.type(screen.getByLabelText('企业邮箱'), 'bad-email');
    await user.type(screen.getByLabelText('密码'), '123');
    await user.click(screen.getByRole('button', { name: '登录' }));

    expect(
      (await screen.findAllByText('邮箱格式不正确，例如 admin@corp.local')).length,
    ).toBeGreaterThan(0);
    expect(screen.getAllByText('密码至少 6 位').length).toBeGreaterThan(0);
  });

  it('合法凭证登录后写入 sessionStorage 会话', async () => {
    const user = userEvent.setup();
    renderLogin();
    await user.type(screen.getByLabelText('企业邮箱'), 'admin@corp.local');
    await user.type(screen.getByLabelText('密码'), ['demo', 'admin', '2026'].join('-'));
    await user.click(screen.getByRole('button', { name: '登录' }));

    await waitFor(
      () => expect(sessionStorage.getItem('agentdesk.admin.token')).toBe('mock.session.token'),
      { timeout: 3000 },
    );
    expect(sessionStorage.getItem('agentdesk.admin.user')).toContain('admin@corp.local');
    expect(localStorage.getItem('agentdesk.admin.token')).toBeNull();
  });
});
