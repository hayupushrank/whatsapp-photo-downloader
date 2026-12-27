import { lazy, type ComponentType, type LazyExoticComponent } from 'react';

const RELOAD_GUARD_KEY = 'wa_chunk_reload_at';
const RELOAD_COOLDOWN_MS = 30_000;

export function isChunkLoadError(err: unknown): boolean {
    const msg = err instanceof Error ? err.message : String(err || '');
    return /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|ChunkLoadError|Unable to preload CSS/i.test(
        msg
    );
}

export function clearChunkReloadGuard(): void {
    try {
        window.sessionStorage.removeItem(RELOAD_GUARD_KEY);
    } catch {
        // Ignore storage restrictions
    }
}

/**
 * Triggers a single automatic page reload when an open tab references an outdated
 * Vite hashed chunk after a rebuild or upgrade. Guarded by a 30s sessionStorage
 * cooldown so offline/broken servers never cause an infinite reload loop.
 */
export function triggerChunkReloadOnce(): boolean {
    try {
        const lastRaw = window.sessionStorage.getItem(RELOAD_GUARD_KEY);
        const lastTs = lastRaw ? Number(lastRaw) : 0;
        const now = Date.now();
        if (Number.isFinite(lastTs) && lastTs > 0 && now - lastTs < RELOAD_COOLDOWN_MS) {
            return false;
        }
        window.sessionStorage.setItem(RELOAD_GUARD_KEY, String(now));
    } catch {
        // Proceed with best-effort reload if sessionStorage is unavailable
    }
    window.location.reload();
    return true;
}

/**
 * Drop-in replacement for React.lazy() that seamlessly reloads the page once
 * when a stale hashed JS chunk fails to load after an app rebuild or upgrade.
 */
export function lazyWithRetry<T extends ComponentType<any>>(
    factory: () => Promise<{ default: T }>
): LazyExoticComponent<T> {
    return lazy(async () => {
        try {
            const mod = await factory();
            clearChunkReloadGuard();
            return mod;
        } catch (err) {
            if (isChunkLoadError(err) && triggerChunkReloadOnce()) {
                // Keep Suspense fallback visible until the reload navigates away
                return new Promise<{ default: T }>(() => {});
            }
            throw err;
        }
    });
}
