import type { BatchStatus, WatcherSnapshot, WatcherState } from '../types';

export type BadgeColor = 'default' | 'primary' | 'secondary' | 'info' | 'success' | 'warning' | 'error';

export function getWatcherStateChip(state: WatcherState): { label: string; color: BadgeColor } {
    switch (state) {
        case 'Running':
            return { label: 'Running', color: 'success' };
        case 'Starting':
        case 'Selecting Groups':
            return { label: state, color: 'info' };
        case 'Waiting for QR':
        case 'Confirming Download':
        case 'Paused':
        case 'Pausing':
        case 'Stopping':
            return { label: state === 'Confirming Download' ? 'Confirm Download' : state, color: 'warning' };
        case 'Error':
            return { label: 'Error', color: 'error' };
        default:
            return { label: 'Idle', color: 'default' };
    }
}

export function getValidationStatusChip(status?: string): {
    label: string;
    color: 'success' | 'warning' | 'error' | 'default';
} {
    switch (status) {
        case 'validated':
            return { label: 'Validated', color: 'success' };
        case 'needs_review':
            return { label: 'Needs Review', color: 'warning' };
        case 'rejected':
            return { label: 'Rejected', color: 'error' };
        case 'error':
            return { label: 'Error', color: 'error' };
        default:
            return { label: 'Pending', color: 'default' };
    }
}

export function getBatchStatusChip(status: BatchStatus): {
    label: string;
    color: 'default' | 'info' | 'success' | 'error';
} {
    switch (status) {
        case 'Saving':
            return { label: 'Saving', color: 'info' };
        case 'Done':
            return { label: 'Done', color: 'success' };
        case 'Partial/Error':
            return { label: 'Partial/Error', color: 'error' };
        default:
            return { label: status || 'Queued', color: 'default' };
    }
}

export interface LiveProgressSummary {
    active: boolean;
    label: string;
    percent: number;
    indeterminate: boolean;
    chipLabel: string;
    color: BadgeColor;
    showBar: boolean;
}

/**
 * Derive watcher/download progress independently of background photo validation.
 */
export function deriveWatcherDownloadDisplay(snapshot: WatcherSnapshot | null): LiveProgressSummary {
    if (!snapshot) {
        return {
            active: false,
            label: 'Connecting…',
            percent: 0,
            indeterminate: false,
            chipLabel: 'Idle',
            color: 'default',
            showBar: false,
        };
    }

    const { state, statusDetail, progress } = snapshot.runtime;
    const chip = getWatcherStateChip(state);
    const isWatcherActive = state !== 'Idle';
    return {
        active: isWatcherActive,
        label: progress.currentLabel || statusDetail,
        percent: progress.percent || 0,
        indeterminate:
            progress.phase === 'scanning' ||
            (state === 'Starting' && progress.phase !== 'confirming'),
        chipLabel: chip.label,
        color: chip.color,
        showBar:
            progress.phase === 'scanning' ||
            progress.phase === 'downloading' ||
            state === 'Starting',
    };
}

/**
 * Derive photo validation progress independently of watcher/download state.
 */
export function deriveValidationProgressDisplay(snapshot: WatcherSnapshot | null): LiveProgressSummary {
    const validation = snapshot?.runtime.validation;
    if (!validation?.running) {
        return {
            active: false,
            label: '',
            percent: 0,
            indeterminate: false,
            chipLabel: 'Idle',
            color: 'default',
            showBar: false,
        };
    }

    const done = validation.completed || 0;
    const total = validation.total || 0;
    return {
        active: true,
        label: validation.currentLabel || `Validating ${done}/${total} photos…`,
        percent: validation.percent || 0,
        indeterminate: total === 0,
        chipLabel: `Validating ${done}/${total}`,
        color: 'info',
        showBar: true,
    };
}

/**
 * Derive consistent live progress status across StatusProgressCard and CompactLiveBanner.
 * Never masks active download progress when validation runs at the same time.
 */
export function deriveWatcherProgressDisplay(snapshot: WatcherSnapshot | null): LiveProgressSummary {
    const dl = deriveWatcherDownloadDisplay(snapshot);
    const val = deriveValidationProgressDisplay(snapshot);

    if (dl.active && val.active) {
        return {
            ...dl,
            label: `${dl.label} · ${val.chipLabel}`,
            chipLabel: `${dl.chipLabel} · ${val.chipLabel}`,
        };
    }
    if (val.active) {
        return val;
    }
    return dl;
}
