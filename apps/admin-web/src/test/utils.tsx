import type { ReactElement } from 'react';
import { render } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { configureTransport } from '../lib/api';
import { createMockTransport } from '../lib/mock/adapter';
import { mockUser } from '../lib/mock/data';
import { saveSession } from '../lib/session';
import { useAuthStore } from '../store/auth';

export function createTestQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
      mutations: { retry: false },
    },
  });
}

export function renderWithProviders(ui: ReactElement, route = '/overview') {
  const queryClient = createTestQueryClient();
  const result = render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[route]}>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );
  return { ...result, queryClient };
}

/** 每个组件测试都使用独立的 mock 传输层与已登录会话。 */
export function enableMockApi(): void {
  configureTransport(createMockTransport());
  saveSession('mock.session.token', mockUser);
  useAuthStore.setState({ token: 'mock.session.token', user: mockUser, loggingIn: false });
}

export function clearAuth(): void {
  sessionStorage.clear();
  useAuthStore.setState({ token: null, user: null, loggingIn: false });
}
