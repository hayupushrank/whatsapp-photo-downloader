import { useEffect, useMemo, useState } from 'react';
import type { ColumnOrderState, ColumnSizingState, VisibilityState } from '@tanstack/react-table';

const TABLE_PREFS_KEY = 'wa-drive-batcher-kdmp-table-prefs-v3';

export const DEFAULT_COLUMN_ORDER: ColumnOrderState = [
    'rowNum',
    'nikKdmp',
    'namaKdmp',
    'photoCount',
    'status',
    'reason',
    'lastValidatedAt',
    'actions',
];

export const DEFAULT_COLUMN_SIZING: ColumnSizingState = {
    rowNum: 52,
    nikKdmp: 220,
    namaKdmp: 250,
    photoCount: 126,
    status: 132,
    reason: 260,
    lastValidatedAt: 176,
    actions: 116,
};

interface TablePrefs {
    columnOrder?: ColumnOrderState;
    columnSizing?: ColumnSizingState;
    columnVisibility?: VisibilityState;
    hasCustomSizing?: boolean;
}

function readTablePrefs(): TablePrefs {
    try {
        const raw = window.localStorage.getItem(TABLE_PREFS_KEY);
        if (!raw) return {};
        return JSON.parse(raw) as TablePrefs;
    } catch {
        return {};
    }
}

export function useKdmpTablePrefs() {
    const initialPrefs = useMemo(() => readTablePrefs(), []);

    const [columnOrder, setColumnOrder] = useState<ColumnOrderState>(() => {
        const saved = initialPrefs.columnOrder;
        if (Array.isArray(saved) && saved.length > 0) {
            const validMiddle = saved.filter(
                (id) => id !== 'rowNum' && id !== 'actions' && DEFAULT_COLUMN_ORDER.includes(id)
            );
            const missingMiddle = DEFAULT_COLUMN_ORDER.filter(
                (id) => id !== 'rowNum' && id !== 'actions' && !validMiddle.includes(id)
            );
            return ['rowNum', ...validMiddle, ...missingMiddle, 'actions'];
        }
        return DEFAULT_COLUMN_ORDER;
    });

    const [columnSizing, setColumnSizing] = useState<ColumnSizingState>(() => {
        const merged = {
            ...DEFAULT_COLUMN_SIZING,
            ...(initialPrefs.columnSizing || {}),
        };
        merged.rowNum = DEFAULT_COLUMN_SIZING.rowNum;
        merged.actions = Math.max(DEFAULT_COLUMN_SIZING.actions, Number(merged.actions) || DEFAULT_COLUMN_SIZING.actions);
        return merged;
    });

    const [hasCustomSizing, setHasCustomSizing] = useState<boolean>(Boolean(initialPrefs.hasCustomSizing));

    const [columnVisibility, setColumnVisibility] = useState<VisibilityState>(
        () => initialPrefs.columnVisibility || {}
    );

    useEffect(() => {
        try {
            window.localStorage.setItem(
                TABLE_PREFS_KEY,
                JSON.stringify({ columnOrder, columnSizing, columnVisibility, hasCustomSizing })
            );
        } catch {
            // Ignore storage quota errors
        }
    }, [columnOrder, columnSizing, columnVisibility, hasCustomSizing]);

    const resetLayout = () => {
        setColumnOrder(DEFAULT_COLUMN_ORDER);
        setColumnSizing(DEFAULT_COLUMN_SIZING);
        setColumnVisibility({});
        setHasCustomSizing(false);
        try {
            window.localStorage.removeItem(TABLE_PREFS_KEY);
        } catch {
            // Ignore
        }
    };

    return {
        columnOrder,
        setColumnOrder,
        columnSizing,
        setColumnSizing,
        hasCustomSizing,
        setHasCustomSizing,
        columnVisibility,
        setColumnVisibility,
        resetLayout,
    };
}
