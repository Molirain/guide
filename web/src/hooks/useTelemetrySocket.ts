import { useEffect } from 'react';
import { api } from '@/lib/api';
import { useAppStore } from '@/store/useAppStore';
import type { TelemetryBroadcast } from '@/types';

/**
 * Subscribes to /api/v1/ws/telemetry with automatic exponential-backoff reconnection
 * and immediate HTTP snapshot fallback.
 */
export function useTelemetrySocket() {
  const showTelemetry = useAppStore((s) => s.config.widgets.show_telemetry);
  const setTelemetry = useAppStore((s) => s.setTelemetry);
  const setTelemetryConnected = useAppStore((s) => s.setTelemetryConnected);

  useEffect(() => {
    if (!showTelemetry) {
      setTelemetryConnected(false);
      return;
    }

    let disposed = false;
    let ws: WebSocket | null = null;
    let retryTimer: number | null = null;
    let retryAttempt = 0;

    // Paint immediately via HTTP snapshot before WS handshake finishes.
    api
      .getTelemetrySnapshot()
      .then((snap) => {
        if (!disposed && snap) setTelemetry(snap);
      })
      .catch(() => {
        // Ignore if backend is starting up.
      });

    const connect = () => {
      if (disposed) return;
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const url = `${proto}//${window.location.host}/api/v1/ws/telemetry`;

      try {
        ws = new WebSocket(url);
      } catch {
        scheduleReconnect();
        return;
      }

      ws.onopen = () => {
        if (disposed) return;
        retryAttempt = 0;
        setTelemetryConnected(true);
      };

      ws.onmessage = (event) => {
        if (disposed) return;
        try {
          const parsed = JSON.parse(String(event.data)) as TelemetryBroadcast;
          if (parsed && parsed.type === 'telemetry_snapshot') {
            setTelemetry(parsed);
          }
        } catch {
          // Ignore malformed frames.
        }
      };

      ws.onerror = () => {
        ws?.close();
      };

      ws.onclose = () => {
        if (disposed) return;
        setTelemetryConnected(false);
        scheduleReconnect();
      };
    };

    const scheduleReconnect = () => {
      if (disposed) return;
      retryAttempt = Math.min(retryAttempt + 1, 5);
      const delayMs = Math.min(1000 * Math.pow(2, retryAttempt - 1), 10000);
      retryTimer = window.setTimeout(connect, delayMs);
    };

    connect();

    return () => {
      disposed = true;
      setTelemetryConnected(false);
      if (retryTimer !== null) window.clearTimeout(retryTimer);
      if (ws) {
        ws.onclose = null;
        ws.close();
      }
    };
  }, [showTelemetry, setTelemetry, setTelemetryConnected]);
}
