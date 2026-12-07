import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { AdminWsEvent } from '@agentdesk/shared-types';
import { useAuthStore } from '../store/auth';
import { usePresenceStore } from '../store/presence';
import { toast } from '../store/ui';
import { isMockEnabled, resolveAdminWsUrl } from '../lib/runtime';

/**
 * /ws/admin 连接：实时在线终端数、新 Bug 与新审批事件。
 * mock 模式下用本地抖动模拟 presence，不建立任何网络连接。
 */
export function useAdminWs(): void {
  const token = useAuthStore((s) => s.token);
  const setPresence = usePresenceStore((s) => s.setPresence);
  const queryClient = useQueryClient();

  useEffect(() => {
    if (!token) {
      setPresence(null, false, 'idle');
      return;
    }

    if (isMockEnabled()) {
      let base = 142;
      setPresence(base, true, 'mock');
      const timer = window.setInterval(() => {
        const delta = Math.round((Math.random() - 0.5) * 5);
        base = Math.min(150, Math.max(132, base + delta));
        setPresence(base, true, 'mock');
      }, 5000);
      return () => {
        window.clearInterval(timer);
      };
    }

    let ws: WebSocket | null = null;
    let disposed = false;
    let attempts = 0;
    let retryTimer: number | undefined;

    const scheduleReconnect = () => {
      if (disposed) return;
      attempts += 1;
      const wait = Math.min(15_000, 800 * 2 ** Math.min(attempts, 4));
      retryTimer = window.setTimeout(connect, wait);
    };

    const connect = () => {
      if (disposed) return;
      try {
        ws = new WebSocket(resolveAdminWsUrl(token));
      } catch {
        scheduleReconnect();
        return;
      }
      ws.onopen = () => {
        attempts = 0;
        setPresence(usePresenceStore.getState().onlineClients, true, 'ws');
      };
      ws.onmessage = (event) => {
        try {
          const data = JSON.parse(String(event.data)) as AdminWsEvent;
          if (data.t === 'device_presence') {
            setPresence(data.onlineClients, true, 'ws');
          } else if (data.t === 'bug_new') {
            void queryClient.invalidateQueries({ queryKey: ['bugs'] });
            void queryClient.invalidateQueries({ queryKey: ['overview'] });
            toast(`收到新的客户端故障上报：${data.fingerprint}（${data.severity}）`, 'danger');
          } else if (data.t === 'approval_new') {
            toast(`新的高风险审批请求：${data.approvalId}`, 'warning');
          }
        } catch {
          /* 忽略非 JSON 帧 */
        }
      };
      ws.onerror = () => {
        ws?.close();
      };
      ws.onclose = () => {
        if (disposed) return;
        setPresence(usePresenceStore.getState().onlineClients, false, 'ws');
        scheduleReconnect();
      };
    };

    connect();

    return () => {
      disposed = true;
      if (retryTimer) window.clearTimeout(retryTimer);
      ws?.close();
      setPresence(null, false, 'idle');
    };
  }, [token, queryClient, setPresence]);
}
