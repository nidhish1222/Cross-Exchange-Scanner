import { useCallback, useEffect, useRef, useState } from 'react';
import { ConnectionState, ScannerSnapshot } from '../shared/types';

interface UseScannerStreamResult {
  snapshot: ScannerSnapshot | null;
  streamStatus: ConnectionState;
  paused: boolean;
  setPaused: (paused: boolean) => void;
  togglePaused: () => void;
  refreshing: boolean;
  manualRefresh: () => Promise<void>;
  nextRefreshSec: number;
  lastClientUpdateTs: number | null;
  error: string | null;
}

export function useScannerStream(): UseScannerStreamResult {
  const [snapshot, setSnapshot] = useState<ScannerSnapshot | null>(null);
  const [streamStatus, setStreamStatus] = useState<ConnectionState>('connecting');
  const [paused, setPausedState] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [nextRefreshSec, setNextRefreshSec] = useState(1);
  const [lastClientUpdateTs, setLastClientUpdateTs] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const pausedRef = useRef(false);
  const latestBufferedRef = useRef<ScannerSnapshot | null>(null);
  const lastFrameTsRef = useRef<number>(Date.now());
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const reconnectAttemptRef = useRef(0);

  const applySnapshot = useCallback((snap: ScannerSnapshot) => {
    latestBufferedRef.current = snap;
    if (!pausedRef.current) {
      setSnapshot(snap);
      const now = Date.now();
      lastFrameTsRef.current = now;
      setLastClientUpdateTs(now);
      setNextRefreshSec(1);
      setError(null);
    }
  }, []);

  const setPaused = useCallback((nextPaused: boolean) => {
    pausedRef.current = nextPaused;
    setPausedState(nextPaused);
    if (!nextPaused && latestBufferedRef.current) {
      setSnapshot(latestBufferedRef.current);
      const now = Date.now();
      lastFrameTsRef.current = now;
      setLastClientUpdateTs(now);
      setNextRefreshSec(1);
    }
  }, []);

  const togglePaused = useCallback(() => {
    setPaused(!pausedRef.current);
  }, [setPaused]);

  const manualRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      const res = await fetch('/api/refresh', { method: 'POST' });
      if (!res.ok) throw new Error(`Refresh HTTP ${res.status}`);
      const data = (await res.json()) as { snapshot?: ScannerSnapshot };
      if (data.snapshot) {
        latestBufferedRef.current = data.snapshot;
        setSnapshot(data.snapshot);
        const now = Date.now();
        lastFrameTsRef.current = now;
        setLastClientUpdateTs(now);
        setNextRefreshSec(1);
        setError(null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Manual refresh failed');
    } finally {
      setRefreshing(false);
    }
  }, []);

  // Initial REST snapshot hydration so UI renders immediately
  useEffect(() => {
    let active = true;
    fetch('/api/snapshot')
      .then((res) => {
        if (!res.ok) throw new Error(`Snapshot HTTP ${res.status}`);
        return res.json() as Promise<ScannerSnapshot>;
      })
      .then((snap) => {
        if (active) applySnapshot(snap);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Unable to reach scanner server');
      });
    return () => {
      active = false;
    };
  }, [applySnapshot]);

  // Persistent WebSocket stream to backend `/ws/scanner` with auto-reconnect
  useEffect(() => {
    let unmounted = false;

    const connect = () => {
      if (unmounted) return;
      setStreamStatus('connecting');

      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsUrl = `${proto}//${window.location.host}/ws/scanner`;
      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onopen = () => {
        if (unmounted) return;
        reconnectAttemptRef.current = 0;
        setStreamStatus('connected');
        setError(null);
      };

      ws.onmessage = (event) => {
        if (unmounted) return;
        try {
          const msg = JSON.parse(String(event.data)) as {
            type?: string;
            payload?: ScannerSnapshot;
          };
          if (msg.type === 'snapshot' && msg.payload) {
            applySnapshot(msg.payload);
          }
        } catch {
          // Ignore malformed WS message
        }
      };

      ws.onclose = () => {
        if (unmounted) return;
        setStreamStatus('disconnected');
        const delay = Math.min(15_000, 1000 * Math.pow(1.5, reconnectAttemptRef.current));
        reconnectAttemptRef.current++;
        reconnectTimerRef.current = window.setTimeout(connect, delay);
      };

      ws.onerror = () => {
        if (!unmounted) {
          setStreamStatus('disconnected');
        }
      };
    };

    connect();

    // Countdown tick for "Next refresh" card (1s -> 0s)
    const countdownTimer = window.setInterval(() => {
      if (pausedRef.current) return;
      const elapsedMs = Date.now() - lastFrameTsRef.current;
      const remaining = Math.max(0, Math.ceil((1000 - elapsedMs) / 1000));
      setNextRefreshSec(remaining);
    }, 250);

    return () => {
      unmounted = true;
      window.clearInterval(countdownTimer);
      if (reconnectTimerRef.current) window.clearTimeout(reconnectTimerRef.current);
      if (wsRef.current) {
        wsRef.current.onclose = null;
        wsRef.current.onerror = null;
        wsRef.current.close();
      }
    };
  }, [applySnapshot]);

  return {
    snapshot,
    streamStatus,
    paused,
    setPaused,
    togglePaused,
    refreshing,
    manualRefresh,
    nextRefreshSec,
    lastClientUpdateTs,
    error,
  };
}
