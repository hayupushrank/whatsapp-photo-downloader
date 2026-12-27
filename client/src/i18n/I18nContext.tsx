import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { getSopCategoryShortLabel } from '../constants/defaults';
import {
    EN_MESSAGES,
    ID_MESSAGES,
    SOP_CATEGORY_LABELS_ID,
    interpolateMessage,
    type AppLang,
    type TranslationKey,
} from './translations';

const LANG_STORAGE_KEY = 'wa-drive-batcher-lang';

function getInitialLang(): AppLang {
    try {
        const stored = window.localStorage.getItem(LANG_STORAGE_KEY);
        if (stored === 'id' || stored === 'en') return stored;
    } catch {
        // Ignore storage errors
    }
    return 'id';
}

interface I18nContextValue {
    lang: AppLang;
    setLang: (next: AppLang) => void;
    t: (key: TranslationKey, vars?: Record<string, string | number>) => string;
    sopLabel: (categoryId?: string | null) => string;
}

const I18nContext = createContext<I18nContextValue | null>(null);

export function I18nProvider({ children }: { children: ReactNode }) {
    const [lang, setLangState] = useState<AppLang>(getInitialLang);

    const setLang = useCallback((next: AppLang) => {
        setLangState(next);
        try {
            window.localStorage.setItem(LANG_STORAGE_KEY, next);
        } catch {
            // Ignore storage errors
        }
    }, []);

    useEffect(() => {
        document.documentElement.lang = lang;
    }, [lang]);

    const t = useCallback(
        (key: TranslationKey, vars?: Record<string, string | number>): string => {
            const table = lang === 'id' ? ID_MESSAGES : EN_MESSAGES;
            const raw = table[key] ?? EN_MESSAGES[key] ?? key;
            return interpolateMessage(raw, vars);
        },
        [lang]
    );

    const sopLabel = useCallback(
        (categoryId?: string | null): string => {
            if (!categoryId) return '';
            if (lang === 'id' && SOP_CATEGORY_LABELS_ID[categoryId]) {
                return SOP_CATEGORY_LABELS_ID[categoryId];
            }
            return getSopCategoryShortLabel(categoryId);
        },
        [lang]
    );

    const value = useMemo(() => ({ lang, setLang, t, sopLabel }), [lang, setLang, t, sopLabel]);

    return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
    const ctx = useContext(I18nContext);
    if (!ctx) {
        throw new Error('useI18n must be used within an I18nProvider');
    }
    return ctx;
}
