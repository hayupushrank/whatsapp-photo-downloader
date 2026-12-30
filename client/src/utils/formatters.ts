export function formatDateRange(firstIso: string, lastIso?: string): string {
    if (!firstIso) return '—';
    const a = new Date(firstIso);
    const b = new Date(lastIso || firstIso);
    if (Number.isNaN(a.getTime())) return '—';
    const datePart = a.toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' });
    const t1 = a.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const t2 = b.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    return t1 === t2 ? `${datePart}, ${t1}` : `${datePart}, ${t1}–${t2}`;
}

export function formatShortTime(iso: string): string {
    if (!iso) return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '—';
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export function formatTerminalTime(iso: string): string {
    if (!iso) return '--:--:--';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '--:--:--';
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    const ss = String(d.getSeconds()).padStart(2, '0');
    return `${hh}:${mm}:${ss}`;
}

export function formatShortDateTime(iso: string): string {
    if (!iso) return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleString([], {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
    });
}

export function formatLocalDateTimeMinute(iso: string | null | undefined): string {
    if (!iso) return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '—';
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    return `${y}-${m}-${day} ${hh}:${mm}`;
}
