import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

export type UiMode = 'simple' | 'advanced';

const UI_MODE_STORAGE_KEY = 'wa-drive-batcher-ui-mode';

function getInitialUiMode(): UiMode {
    try {
        const stored = window.localStorage.getItem(UI_MODE_STORAGE_KEY);
        if (stored === 'advanced' || stored === 'simple') return stored;
    } catch {
        // Ignore storage errors
    }
    return 'simple';
}

interface UiModeContextValue {
    uiMode: UiMode;
    isSimple: boolean;
    isAdvanced: boolean;
    setUiMode: (next: UiMode) => void;
    toggleUiMode: () => void;
}

const UiModeContext = createContext<UiModeContextValue | null>(null);

export function UiModeProvider({ children }: { children: ReactNode }) {
    const [uiMode, setUiModeState] = useState<UiMode>(getInitialUiMode);

    const setUiMode = useCallback((next: UiMode) => {
        setUiModeState(next);
        try {
            window.localStorage.setItem(UI_MODE_STORAGE_KEY, next);
        } catch {
            // Ignore storage errors
        }
    }, []);

    const toggleUiMode = useCallback(() => {
        setUiModeState((prev) => {
            const next: UiMode = prev === 'simple' ? 'advanced' : 'simple';
            try {
                window.localStorage.setItem(UI_MODE_STORAGE_KEY, next);
            } catch {
                // Ignore storage errors
            }
            return next;
        });
    }, []);

    useEffect(() => {
        document.documentElement.dataset.uiMode = uiMode;
    }, [uiMode]);

    const value = useMemo<UiModeContextValue>(
        () => ({
            uiMode,
            isSimple: uiMode === 'simple',
            isAdvanced: uiMode === 'advanced',
            setUiMode,
            toggleUiMode,
        }),
        [uiMode, setUiMode, toggleUiMode]
    );

    return <UiModeContext.Provider value={value}>{children}</UiModeContext.Provider>;
}

export function useUiMode(): UiModeContextValue {
    const ctx = useContext(UiModeContext);
    if (!ctx) {
        throw new Error('useUiMode must be used within a UiModeProvider');
    }
    return ctx;
}
