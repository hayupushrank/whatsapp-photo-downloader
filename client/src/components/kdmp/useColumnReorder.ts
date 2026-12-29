import { useCallback, useEffect, useRef, useState } from 'react';
import type { ColumnOrderState } from '@tanstack/react-table';

export interface ColumnDragState {
    colId: string;
    label: string;
    ghostX: number;
    ghostY: number;
    indicatorLeft: number | null;
    targetColId: string | null;
    placeAfter: boolean;
}

const NON_DRAGGABLE_COLS = new Set(['rowNum', 'actions']);

/**
 * Smooth Google Sheets-style pointer-based column drag-to-reorder hook.
 * Shows a floating ghost header chip and a crisp full-height vertical blue drop guide line.
 */
export function useColumnReorder({
    containerRef,
    columnOrder,
    setColumnOrder,
}: {
    containerRef: React.RefObject<HTMLDivElement | null>;
    columnOrder: ColumnOrderState;
    setColumnOrder: React.Dispatch<React.SetStateAction<ColumnOrderState>>;
}) {
    const [dragState, setDragState] = useState<ColumnDragState | null>(null);
    const activeRef = useRef<{
        colId: string;
        label: string;
        startX: number;
        startY: number;
        moved: boolean;
        targetColId: string | null;
        placeAfter: boolean;
    } | null>(null);
    const orderRef = useRef(columnOrder);
    orderRef.current = columnOrder;

    const findDropSlot = useCallback(
        (clientX: number, draggingColId: string) => {
            const container = containerRef.current;
            if (!container) return { targetColId: null, placeAfter: false, indicatorLeft: null };
            const containerRect = container.getBoundingClientRect();
            const headers = Array.from(
                container.querySelectorAll<HTMLElement>('th[data-col-id]')
            ).filter((el) => {
                const id = el.dataset.colId || '';
                return !NON_DRAGGABLE_COLS.has(id);
            });
            if (headers.length === 0) return { targetColId: null, placeAfter: false, indicatorLeft: null };

            let chosen = headers[0];
            let placeAfter = false;
            for (const el of headers) {
                const r = el.getBoundingClientRect();
                const mid = r.left + r.width / 2;
                if (clientX < mid) {
                    chosen = el;
                    placeAfter = false;
                    break;
                }
                chosen = el;
                placeAfter = true;
            }
            const targetId = chosen.dataset.colId || null;
            const chosenRect = chosen.getBoundingClientRect();
            const indicatorLeft =
                (placeAfter ? chosenRect.right : chosenRect.left) -
                containerRect.left +
                container.scrollLeft;

            if (!targetId || targetId === draggingColId) {
                return { targetColId: null, placeAfter: false, indicatorLeft: null };
            }
            return { targetColId: targetId, placeAfter, indicatorLeft };
        },
        [containerRef]
    );

    const startColumnDrag = useCallback(
        (colId: string, label: string, e: React.PointerEvent<HTMLElement>) => {
            if (e.button !== 0 || NON_DRAGGABLE_COLS.has(colId)) return;
            const target = e.target as HTMLElement | null;
            if (target && target.closest('button, input, [data-resize-handle="true"]')) return;
            e.preventDefault();

            activeRef.current = {
                colId,
                label,
                startX: e.clientX,
                startY: e.clientY,
                moved: false,
                targetColId: null,
                placeAfter: false,
            };
        },
        []
    );

    useEffect(() => {
        const handleMove = (e: PointerEvent) => {
            const active = activeRef.current;
            if (!active) return;
            if (!active.moved && Math.abs(e.clientX - active.startX) < 5 && Math.abs(e.clientY - active.startY) < 5) {
                return;
            }
            active.moved = true;
            const slot = findDropSlot(e.clientX, active.colId);
            active.targetColId = slot.targetColId;
            active.placeAfter = slot.placeAfter;
            setDragState({
                colId: active.colId,
                label: active.label,
                ghostX: e.clientX,
                ghostY: e.clientY,
                indicatorLeft: slot.indicatorLeft,
                targetColId: slot.targetColId,
                placeAfter: slot.placeAfter,
            });
        };

        const handleUp = () => {
            const active = activeRef.current;
            if (!active) return;
            activeRef.current = null;
            setDragState(null);

            if (active.moved && active.targetColId && active.targetColId !== active.colId) {
                setColumnOrder((prev) => {
                    const next = prev.filter((id) => id !== active.colId);
                    let insertIdx = next.indexOf(active.targetColId!);
                    if (insertIdx === -1) return prev;
                    if (active.placeAfter) insertIdx += 1;
                    next.splice(insertIdx, 0, active.colId);
                    return next;
                });
            }
        };

        window.addEventListener('pointermove', handleMove);
        window.addEventListener('pointerup', handleUp);
        window.addEventListener('pointercancel', handleUp);
        return () => {
            window.removeEventListener('pointermove', handleMove);
            window.removeEventListener('pointerup', handleUp);
            window.removeEventListener('pointercancel', handleUp);
        };
    }, [findDropSlot, setColumnOrder]);

    return {
        columnDragState: dragState,
        startColumnDrag,
    };
}
