import { useCallback, useEffect, useRef, useState } from 'react';
import type { ColumnSizingState } from '@tanstack/react-table';

/**
 * Exact 1:1 cursor-tracking column resize hook using pointer events + requestAnimationFrame.
 * Renders a crisp full-height vertical guide line locked pixel-for-pixel to the dragged width.
 */
export function useColumnResize({
    containerRef,
    columnSizing,
    setColumnSizing,
}: {
    containerRef: React.RefObject<HTMLDivElement | null>;
    columnSizing: ColumnSizingState;
    setColumnSizing: React.Dispatch<React.SetStateAction<ColumnSizingState>>;
}) {
    const [resizeGuideLeft, setResizeGuideLeft] = useState<number | null>(null);
    const activeRef = useRef<{
        colId: string;
        startX: number;
        startWidth: number;
        minWidth: number;
        headerLeftOffset: number;
        currentWidth: number;
        rafId: number | null;
    } | null>(null);

    const startColumnResize = useCallback(
        (colId: string, minWidth: number, e: React.PointerEvent<HTMLElement>) => {
            if (e.button !== 0) return;
            e.preventDefault();
            e.stopPropagation();

            const container = containerRef.current;
            const headerEl = e.currentTarget.closest('th') as HTMLElement | null;
            if (!container || !headerEl) return;

            const containerRect = container.getBoundingClientRect();
            const headerRect = headerEl.getBoundingClientRect();
            const startWidth = columnSizing[colId] ?? Math.round(headerRect.width);
            const headerLeftOffset = headerRect.left - containerRect.left + container.scrollLeft;

            activeRef.current = {
                colId,
                startX: e.clientX,
                startWidth,
                minWidth,
                headerLeftOffset,
                currentWidth: startWidth,
                rafId: null,
            };
            setResizeGuideLeft(headerLeftOffset + startWidth);
            document.body.style.cursor = 'col-resize';
            document.body.style.userSelect = 'none';
        },
        [columnSizing, containerRef]
    );

    useEffect(() => {
        const handleMove = (e: PointerEvent) => {
            const active = activeRef.current;
            if (!active) return;
            const dx = e.clientX - active.startX;
            const nextWidth = Math.max(active.minWidth, Math.min(720, Math.round(active.startWidth + dx)));
            active.currentWidth = nextWidth;

            if (active.rafId === null) {
                active.rafId = window.requestAnimationFrame(() => {
                    const cur = activeRef.current;
                    if (!cur) return;
                    cur.rafId = null;
                    setResizeGuideLeft(cur.headerLeftOffset + cur.currentWidth);
                    setColumnSizing((prev) =>
                        prev[cur.colId] === cur.currentWidth
                            ? prev
                            : { ...prev, [cur.colId]: cur.currentWidth }
                    );
                });
            }
        };

        const handleUp = () => {
            const active = activeRef.current;
            if (!active) return;
            if (active.rafId !== null) window.cancelAnimationFrame(active.rafId);
            setColumnSizing((prev) => ({ ...prev, [active.colId]: active.currentWidth }));
            activeRef.current = null;
            setResizeGuideLeft(null);
            document.body.style.cursor = '';
            document.body.style.userSelect = '';
        };

        window.addEventListener('pointermove', handleMove);
        window.addEventListener('pointerup', handleUp);
        window.addEventListener('pointercancel', handleUp);
        return () => {
            window.removeEventListener('pointermove', handleMove);
            window.removeEventListener('pointerup', handleUp);
            window.removeEventListener('pointercancel', handleUp);
        };
    }, [setColumnSizing]);

    return {
        resizeGuideLeft,
        startColumnResize,
    };
}
