import { useEffect, useState } from 'react';
import { fetchSopSamples } from '../api';
import type { SopSampleItem, SopSamplesResponse } from '../types';

let cachedResponse: SopSamplesResponse | null = null;
let inflightPromise: Promise<SopSamplesResponse> | null = null;

async function loadSopSamplesOnce(): Promise<SopSamplesResponse> {
    if (cachedResponse) return cachedResponse;
    if (!inflightPromise) {
        inflightPromise = fetchSopSamples()
            .then((res) => {
                cachedResponse = res;
                return res;
            })
            .catch(() => ({
                ok: false,
                available: false,
                totalFiles: 0,
                samples: [],
                byCategory: {},
            }))
            .finally(() => {
                inflightPromise = null;
            });
    }
    return inflightPromise;
}

export function useSopSamples(enabled = true) {
    const [data, setData] = useState<SopSamplesResponse | null>(cachedResponse);
    const [loading, setLoading] = useState<boolean>(enabled && !cachedResponse);

    useEffect(() => {
        if (!enabled) return;
        if (cachedResponse) {
            setData(cachedResponse);
            setLoading(false);
            return;
        }
        let cancelled = false;
        setLoading(true);
        void loadSopSamplesOnce().then((res) => {
            if (!cancelled) {
                setData(res);
                setLoading(false);
            }
        });
        return () => {
            cancelled = true;
        };
    }, [enabled]);

    return {
        available: Boolean(data?.available),
        totalFiles: data?.totalFiles ?? 0,
        samples: (data?.samples ?? []) as SopSampleItem[],
        byCategory: (data?.byCategory ?? {}) as Record<string, SopSampleItem[]>,
        loading,
    };
}
