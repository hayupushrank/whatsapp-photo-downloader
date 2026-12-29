import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchStatus } from '../api';
import type { LogEntry, WatcherSnapshot } from '../types';

export type StreamHealth = 'connecting' | 'live' | 'polling' | 'offline';

export function useWatcherStream(enabled = true) {
    const [snapshot, setSnapshot] = useState<WatcherSnapshot | null>(null);
    const [logs, setLogs] = useState<LogEntry[]>([]);
    const [streamHealth, setStreamHealth] = useState<StreamHealth>('connecting');
    const [kdmpRevision, setKdmpRevision] = useState(0);
    const pollTimerRef = useRef<number | null>(null);

    const stopPolling = useCallback(() => {
        if (pollTimerRef.current !== null) {
            window.clearInterval(pollTimerRef.current);
            pollTimerRef.current = null;
        }
    }, []);

    const applySnapshot = useCallback((next: WatcherSnapshot) => {
        setSnapshot(next);
        if (Array.isArray(next.logs)) {
            setLogs(next.logs.slice(-250));
        }
    }, []);

    const refresh = useCallback(async () => {
        try {
            const data = await fetchStatus();
            applySnapshot(data);
            setStreamHealth((prev) => (prev === 'offline' ? 'polling' : prev));
        } catch {
            setStreamHealth('offline');
        }
    }, [applySnapshot]);

    const startPolling = useCallback(() => {
        if (pollTimerRef.current !== null) return;
        pollTimerRef.current = window.setInterval(() => {
            void refresh();
        }, 3000);
    }, [refresh]);

    useEffect(() => {
        if (!enabled) {
            stopPolling();
            return;
        }

        // Rely on SSE's immediate initial `snapshot` push instead of duplicating GET /api/status on boot;
        // only fall back to HTTP refresh if SSE hasn't connected within 2.5s.
        let receivedInitialSnapshot = false;
        const bootFallbackTimer = window.setTimeout(() => {
            if (!receivedInitialSnapshot) {
                void refresh();
            }
        }, 2500);

        const es = new EventSource('/api/events');

        es.onopen = () => {
            setStreamHealth('live');
            stopPolling();
        };

        es.addEventListener('snapshot', (ev: MessageEvent<string>) => {
            try {
                const parsed = JSON.parse(ev.data) as WatcherSnapshot;
                receivedInitialSnapshot = true;
                window.clearTimeout(bootFallbackTimer);
                applySnapshot(parsed);
            } catch (err) {
                console.error('Failed to parse SSE snapshot:', err);
            }
        });

        es.addEventListener('log', (ev: MessageEvent<string>) => {
            try {
                const entry = JSON.parse(ev.data) as LogEntry;
                setLogs((prev) => {
                    const next = [...prev, entry];
                    return next.length > 250 ? next.slice(-250) : next;
                });
            } catch (err) {
                console.error('Failed to parse SSE log:', err);
            }
        });

        es.addEventListener('kdmp-updated', () => {
            setKdmpRevision((prev) => prev + 1);
        });

        es.onerror = () => {
            setStreamHealth('polling');
            startPolling();
        };

        return () => {
            window.clearTimeout(bootFallbackTimer);
            es.close();
            stopPolling();
        };
    }, [applySnapshot, enabled, refresh, startPolling, stopPolling]);

    return { snapshot, logs, streamHealth, kdmpRevision };
}
