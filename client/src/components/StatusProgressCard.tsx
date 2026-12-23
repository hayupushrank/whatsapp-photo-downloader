import {
    Box,
    Button,
    Chip,
    Grid,
    LinearProgress,
    Paper,
    Stack,
    Typography,
} from '@mui/material';
import GroupsIcon from '@mui/icons-material/Groups';
import { MONO_FONT } from '../theme';
import type { ProgressState, WatcherSnapshot, WatcherState } from '../types';
import { QrCodeCard } from './QrCodeCard';

interface StatusProgressCardProps {
    snapshot: WatcherSnapshot | null;
    onOpenGroupPicker?: () => void;
}

function getStateChipColor(
    state: WatcherState
): 'default' | 'primary' | 'info' | 'success' | 'warning' | 'error' {
    switch (state) {
        case 'Running':
        case 'Starting':
            return 'success';
        case 'Selecting Groups':
            return 'info';
        case 'Paused':
        case 'Pausing':
        case 'Waiting for QR':
            return 'warning';
        case 'Error':
            return 'error';
        default:
            return 'default';
    }
}

function getPhaseDisplay(progress: ProgressState, watcherState: WatcherState) {
    if (progress.phase === 'scanning') {
        return {
            label: 'Step 1/2 · Scanning',
            color: 'info' as const,
            counter: `Found ${progress.scannedTotal} (${progress.totalToDownload} to download)`,
            text:
                progress.currentLabel ||
                'Scanning group history to count undownloaded photos...',
            indeterminate: true,
            percent: 0,
        };
    }
    if (progress.phase === 'downloading') {
        const pct = Math.max(0, Math.min(100, Number(progress.percent) || 0));
        return {
            label: watcherState === 'Paused' ? 'Step 2/2 · Paused' : 'Step 2/2 · Downloading',
            color: 'warning' as const,
            counter: `${progress.completed} / ${progress.totalToDownload} (${pct}%)`,
            text:
                progress.currentLabel ||
                `Downloading ${progress.completed} of ${progress.totalToDownload} photos...`,
            indeterminate: false,
            percent: pct,
        };
    }
    if (progress.phase === 'monitoring') {
        return {
            label: 'Synced · Monitoring',
            color: 'success' as const,
            counter:
                progress.totalToDownload > 0
                    ? `${progress.completed} / ${progress.totalToDownload} (100%)`
                    : 'Up to date (100%)',
            text:
                progress.currentLabel ||
                'History synced. Monitoring group for newly arriving photos...',
            indeterminate: false,
            percent: 100,
        };
    }
    return {
        label: 'Idle',
        color: 'default' as const,
        counter: '0 / 0 (0%)',
        text: 'Click Start Watcher to scan group history, count undownloaded photos, and download oldest to latest.',
        indeterminate: false,
        percent: 0,
    };
}

export function StatusProgressCard({ snapshot, onOpenGroupPicker }: StatusProgressCardProps) {
    const state: WatcherState = snapshot?.runtime.state ?? 'Idle';
    const statusDetail = snapshot?.runtime.statusDetail ?? 'Ready to start';
    const currentBatch = snapshot?.runtime.currentBatch ?? null;
    const qrDataUrl = snapshot?.runtime.qrDataUrl ?? null;
    const qrUpdatedAt = snapshot?.runtime.qrUpdatedAt ?? null;
    const totalSaved = snapshot?.stats.totalSaved ?? 0;
    const dupesCount = snapshot?.stats.duplicatesTagged ?? snapshot?.stats.duplicatesSkipped ?? 0;
    const failedCount = snapshot?.retryQueue.length ?? 0;

    const progress: ProgressState = snapshot?.runtime.progress ?? {
        phase: 'idle',
        scannedTotal: 0,
        alreadyDownloaded: 0,
        totalToDownload: 0,
        completed: 0,
        savedCount: 0,
        duplicateCount: 0,
        failedCount: 0,
        percent: 0,
        scrollSteps: 0,
        currentLabel: '',
    };

    const phaseUi = getPhaseDisplay(progress, state);

    const enabledGroups = (snapshot?.settings.groups || []).filter((g) => g.enabled);
    const activeGroupLabel =
        progress.currentGroup && (progress.totalGroups || 0) > 1
            ? `Group ${progress.groupIndex}/${progress.totalGroups} · ${progress.currentGroup}`
            : progress.currentGroup
              ? `Group: ${progress.currentGroup}`
              : enabledGroups.length > 1
                ? `${enabledGroups.length} Groups Enabled`
                : enabledGroups[0]?.name
                  ? `Group: ${enabledGroups[0].name}`
                  : null;

    return (
        <Paper sx={{ p: 2.5 }}>
            <Grid container spacing={2.5} alignItems="center">
                {/* Left: State + Status Detail */}
                <Grid size={{ xs: 12, md: 7 }}>
                    <Stack spacing={1}>
                        <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                            <Chip
                                label={state}
                                color={getStateChipColor(state)}
                                size="small"
                                sx={{ fontWeight: 700 }}
                            />
                            {activeGroupLabel && (
                                <Chip
                                    label={activeGroupLabel}
                                    size="small"
                                    color={progress.currentGroup ? 'primary' : 'default'}
                                    variant="outlined"
                                    sx={{ fontWeight: 600 }}
                                />
                            )}
                            {currentBatch && (
                                <Chip
                                    label={currentBatch}
                                    size="small"
                                    color="primary"
                                    variant="outlined"
                                    sx={{ fontFamily: MONO_FONT, fontSize: '0.74rem' }}
                                />
                            )}
                            {state === 'Selecting Groups' && onOpenGroupPicker && (
                                <Button
                                    size="small"
                                    variant="contained"
                                    startIcon={<GroupsIcon fontSize="small" />}
                                    onClick={onOpenGroupPicker}
                                >
                                    Choose Groups
                                </Button>
                            )}
                        </Stack>
                        <Typography variant="body1" fontWeight={500}>
                            {statusDetail}
                        </Typography>
                    </Stack>
                </Grid>

                {/* Right: 3 KPI Tiles */}
                <Grid size={{ xs: 12, md: 5 }}>
                    <Grid container spacing={1.5}>
                        <Grid size={{ xs: 4 }}>
                            <Paper
                                variant="outlined"
                                sx={{ p: 1.5, bgcolor: 'action.hover', textAlign: 'center' }}
                            >
                                <Typography variant="caption" color="text.secondary" fontWeight={600}>
                                    Photos Saved
                                </Typography>
                                <Typography
                                    variant="h5"
                                    fontWeight={700}
                                    sx={{ fontVariantNumeric: 'tabular-nums' }}
                                >
                                    {totalSaved}
                                </Typography>
                            </Paper>
                        </Grid>
                        <Grid size={{ xs: 4 }}>
                            <Paper
                                variant="outlined"
                                sx={{ p: 1.5, bgcolor: 'action.hover', textAlign: 'center' }}
                            >
                                <Typography variant="caption" color="text.secondary" fontWeight={600}>
                                    Duplicates (dup_)
                                </Typography>
                                <Typography
                                    variant="h5"
                                    fontWeight={700}
                                    color={dupesCount > 0 ? 'warning.main' : 'text.primary'}
                                    sx={{ fontVariantNumeric: 'tabular-nums' }}
                                >
                                    {dupesCount}
                                </Typography>
                            </Paper>
                        </Grid>
                        <Grid size={{ xs: 4 }}>
                            <Paper
                                variant="outlined"
                                sx={{ p: 1.5, bgcolor: 'action.hover', textAlign: 'center' }}
                            >
                                <Typography variant="caption" color="text.secondary" fontWeight={600}>
                                    Failed / Queue
                                </Typography>
                                <Typography
                                    variant="h5"
                                    fontWeight={700}
                                    color={failedCount > 0 ? 'error.main' : 'text.primary'}
                                    sx={{ fontVariantNumeric: 'tabular-nums' }}
                                >
                                    {failedCount}
                                </Typography>
                            </Paper>
                        </Grid>
                    </Grid>
                </Grid>

                {/* Live WhatsApp QR Code (Headless / Docker & Desktop) */}
                {qrDataUrl && (
                    <Grid size={{ xs: 12 }}>
                        <QrCodeCard qrDataUrl={qrDataUrl} qrUpdatedAt={qrUpdatedAt} />
                    </Grid>
                )}

                {/* Full-Width Progress Bar */}
                <Grid size={{ xs: 12 }}>
                    <Box
                        sx={{
                            pt: 1.75,
                            borderTop: 1,
                            borderColor: 'divider',
                            display: 'flex',
                            flexDirection: 'column',
                            gap: 1.25,
                        }}
                    >
                        <Stack
                            direction={{ xs: 'column', sm: 'row' }}
                            justifyContent="space-between"
                            alignItems={{ xs: 'flex-start', sm: 'center' }}
                            spacing={1}
                        >
                            <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                                <Chip
                                    size="small"
                                    label={phaseUi.label}
                                    color={phaseUi.color}
                                    sx={{ fontWeight: 700, fontSize: '0.72rem' }}
                                />
                                <Typography variant="body2" color="text.primary">
                                    {phaseUi.text}
                                </Typography>
                            </Stack>
                            <Typography
                                variant="body2"
                                fontWeight={700}
                                color="primary.main"
                                sx={{
                                    fontFamily: MONO_FONT,
                                    whiteSpace: 'nowrap',
                                    fontVariantNumeric: 'tabular-nums',
                                }}
                            >
                                {phaseUi.counter}
                            </Typography>
                        </Stack>

                        <LinearProgress
                            variant={phaseUi.indeterminate ? 'indeterminate' : 'determinate'}
                            value={phaseUi.percent}
                            color={progress.phase === 'monitoring' ? 'success' : 'primary'}
                            sx={{ height: 9, borderRadius: 999 }}
                        />

                        <Stack
                            direction="row"
                            spacing={2}
                            flexWrap="wrap"
                            useFlexGap
                            sx={{ fontSize: '0.78rem', color: 'text.secondary', fontVariantNumeric: 'tabular-nums' }}
                        >
                            <span>
                                Scanned: <strong>{progress.scannedTotal}</strong>
                            </span>
                            <span>
                                Already downloaded: <strong>{progress.alreadyDownloaded}</strong>
                            </span>
                            <span>
                                To download: <strong>{progress.totalToDownload}</strong>
                            </span>
                            <span>
                                Saved: <strong>{progress.savedCount}</strong>
                            </span>
                            <span>
                                Tagged <code style={{ fontFamily: MONO_FONT }}>dup_</code>:{' '}
                                <strong>{progress.duplicateCount}</strong>
                            </span>
                            <span>
                                Failed: <strong>{progress.failedCount}</strong>
                            </span>
                        </Stack>
                    </Box>
                </Grid>
            </Grid>
        </Paper>
    );
}
