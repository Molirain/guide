import { useEffect, useRef } from 'react';
import { api } from '@/lib/api';
import {
  bumpAllFaviconCacheVersions,
  bumpFaviconCacheVersion,
  clearAllFaviconHints,
  clearOriginMissing,
} from '@/lib/faviconSync';
import { useAppStore } from '@/store/useAppStore';
import type { DataSyncEvent, FaviconUpdatedEvent, TelemetryBroadcast } from '@/types';

/**
 * Maintains the persistent WebSocket channel to /api/v1/ws/telemetry:
 * 1. Streams live server telemetry snapshots when show_telemetry is enabled.
 * 2. Receives server-pushed `data_sync` revision events so changes from another tab/device
 *    sync silently in real time without manual refresh.
 * 3. Revalidates via ETag (304 if unchanged) upon reconnect after network sleep/drop.
 */
export function useTelemetrySocket() {
  const showTelemetry = useAppStore((s) => s.config.widgets.show_telemetry);
  const setTelemetry = useAppStore((s) => s.setTelemetry);
  const setTelemetryConnected = useAppStore((s) => s.setTelemetryConnected);
  const showTelemetryRef = useRef(showTelemetry);
  showTelemetryRef.current = showTelemetry;

  useEffect(() => {
    if (!showTelemetry) return;
    let cancelled = false;
    api
      .getTelemetrySnapshot()
      .then((snap) => {
        if (!cancelled && snap) setTelemetry(snap);
      })
      .catch(() => {
        // Ignore if backend is starting up.
      });
    return () => {
      cancelled = true;
    };
  }, [showTelemetry, setTelemetry]);

  useEffect(() => {
    let disposed = false;
    let ws: WebSocket | null = null;
    let retryTimer: number | null = null;
    let syncDebounceTimer: number | null = null;
    let retryAttempt = 0;
    let hasConnectedOnce = false;

    const triggerSilentSync = () => {
      if (syncDebounceTimer !== null) window.clearTimeout(syncDebounceTimer);
      syncDebounceTimer = window.setTimeout(() => {
        syncDebounceTimer = null;
        if (!disposed) {
          void useAppStore.getState().hydrateFromServer(false);
        }
      }, 240);
    };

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
        if (hasConnectedOnce) {
          // Catch up silently after disconnect/sleep (returns 304 / 0 bytes if nothing changed).
          triggerSilentSync();
        }
        hasConnectedOnce = true;
      };

      ws.onmessage = (event) => {
        if (disposed) return;
        try {
          const parsed = JSON.parse(String(event.data)) as
            | TelemetryBroadcast
            | DataSyncEvent
            | FaviconUpdatedEvent;
          if (!parsed || typeof parsed !== 'object') return;
          if (parsed.type === 'telemetry_snapshot' && 'nodes' in parsed) {
            if (showTelemetryRef.current) {
              setTelemetry(parsed);
            }
          } else if (parsed.type === 'data_sync' && 'revision' in parsed) {
            const localRev = useAppStore.getState().dataRevision;
            if (typeof parsed.revision === 'number' && parsed.revision > localRev) {
              triggerSilentSync();
            }
          } else if (parsed.type === 'favicon_updated' && 'origin' in parsed) {
            if (parsed.origin === '*') {
              clearAllFaviconHints();
              bumpAllFaviconCacheVersions();
            } else if (parsed.origin) {
              clearOriginMissing(parsed.origin);
              bumpFaviconCacheVersion(parsed.origin);
            }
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
      if (syncDebounceTimer !== null) window.clearTimeout(syncDebounceTimer);
      if (ws) {
        ws.onclose = null;
        ws.close();
      }
    };
  }, [setTelemetry, setTelemetryConnected]);
}
