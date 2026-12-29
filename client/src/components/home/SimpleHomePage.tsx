import { useState } from 'react';
import {
    alpha,
    Box,
    Button,
    Chip,
    CircularProgress,
    LinearProgress,
    Paper,
    Stack,
    Typography,
} from '@mui/material';
import ArrowForwardIcon from '@mui/icons-material/ArrowForward';
import CheckCircleOutlineIcon from '@mui/icons-material/CheckCircleOutline';
import CloudDownloadOutlinedIcon from '@mui/icons-material/CloudDownloadOutlined';
import FactCheckOutlinedIcon from '@mui/icons-material/FactCheckOutlined';
import FolderOpenOutlinedIcon from '@mui/icons-material/FolderOpenOutlined';
import GroupsOutlinedIcon from '@mui/icons-material/GroupsOutlined';
import PlayArrowIcon from '@mui/icons-material/PlayArrow';
import PreviewOutlinedIcon from '@mui/icons-material/PreviewOutlined';
import SearchOutlinedIcon from '@mui/icons-material/SearchOutlined';
import TableViewOutlinedIcon from '@mui/icons-material/TableViewOutlined';
import TuneOutlinedIcon from '@mui/icons-material/TuneOutlined';
import { finishScanNow } from '../../api';
import { useI18n } from '../../i18n/I18nContext';
import type { WatcherSnapshot } from '../../types';
import { deriveWatcherProgressDisplay } from '../../utils/statusBadges';
import { formatDisplayDateRange } from '../DateRangePresetBar';
import { QrCodeCard } from '../QrCodeCard';

interface SimpleHomePageProps {
    snapshot: WatcherSnapshot | null;
    needCheckCount: number;
    villageFolderCount: number;
    onStartWatcher: () => void;
    onOpenGroupPicker: () => void;
    onOpenCaptionDownload?: () => void;
    onGoToReview: () => void;
    onOpenValidatedFolder: () => void;
    onOpenSheetsExport: () => void;
    onOpenSettings: () => void;
    onNotify?: (message: string, severity?: 'success' | 'error' | 'info') => void;
}

export function SimpleHomePage({
    snapshot,
    needCheckCount,
    villageFolderCount,
    onStartWatcher,
    onOpenGroupPicker,
    onOpenCaptionDownload,
    onGoToReview,
    onOpenValidatedFolder,
    onOpenSheetsExport,
    onOpenSettings,
    onNotify,
}: SimpleHomePageProps) {
    const { t, lang } = useI18n();
    const [finishingScan, setFinishingScan] = useState(false);
    const state = snapshot?.runtime.state ?? 'Idle';
    const progressPhase = snapshot?.runtime.progress?.phase ?? 'idle';
    const matchedCount = snapshot?.runtime.progress?.matchedCount ?? 0;
    const isScanning = progressPhase === 'scanning';
    const qrDataUrl = snapshot?.runtime.qrDataUrl || null;
    const progressDisplay = deriveWatcherProgressDisplay(snapshot);

    const enabledGroups = (snapshot?.settings.groups || []).filter((g) => g.enabled);
    const hasGroups = enabledGroups.length > 0 || Boolean(snapshot?.settings.groupName?.trim());
    const groupCount = enabledGroups.length > 0 ? enabledGroups.length : hasGroups ? 1 : 0;
    const totalSaved = snapshot?.stats.totalSaved ?? 0;

    const rangeLabel = formatDisplayDateRange(
        snapshot?.settings.downloadDateFrom,
        snapshot?.settings.downloadDateTo,
        t('dateRange.allDatesLabel')
    );

    const isRunning =
        state === 'Running' ||
        state === 'Starting' ||
        state === 'Waiting for QR' ||
        state === 'Selecting Groups' ||
        state === 'Confirming Download';

    const recommendedStep = isRunning || !hasGroups || totalSaved === 0 ? 1 : needCheckCount > 0 ? 2 : 3;

    const handleFinishScanEarly = async () => {
        setFinishingScan(true);
        try {
            const res = await finishScanNow();
            onNotify?.(res.message, 'info');
        } catch (err: unknown) {
            onNotify?.(err instanceof Error ? err.message : 'Failed to stop scan early.', 'error');
        } finally {
            setFinishingScan(false);
        }
    };

    const headlineStatus = isRunning
        ? t('simple.home.running')
        : !hasGroups
          ? t('simple.home.needGroups')
          : needCheckCount === 0 && totalSaved > 0
            ? t('simple.home.allCaughtUp')
            : t('simple.home.ready');

    return (
        <Box sx={{ width: '100%', display: 'flex', justifyContent: 'center' }}>
        <Box sx={{ width: '100%', maxWidth: 920, py: { xs: 1, md: 2.5 } }}>
            <Stack spacing={3}>
                {/* Calm Hero Greeting */}
                <Box sx={{ textAlign: 'center', px: 1 }}>
                    <Typography variant="h4" fontWeight={800} sx={{ fontSize: { xs: '1.5rem', md: '1.85rem' }, letterSpacing: '-0.02em' }}>
                        {t('simple.home.title')}
                    </Typography>
                    <Typography variant="body1" color="text.secondary" sx={{ mt: 0.65 }}>
                        {headlineStatus}
                    </Typography>
                </Box>

                {/* Inline QR Code (only when WhatsApp asks to sign in) */}
                {qrDataUrl && <QrCodeCard qrDataUrl={qrDataUrl} qrUpdatedAt={snapshot?.runtime.qrUpdatedAt} />}

                {/* Inline Slim Live Progress (only when actively downloading / validating) */}
                {progressDisplay.active && !qrDataUrl && (
                    <Paper
                        variant="outlined"
                        sx={{ p: 2, borderRadius: 2.5, bgcolor: 'background.paper' }}
                    >
                        <Stack spacing={1}>
                            <Stack direction="row" spacing={1} alignItems="center" justifyContent="space-between" flexWrap="wrap" useFlexGap>
                                <Stack direction="row" spacing={1} alignItems="center" sx={{ minWidth: 0, flex: 1 }}>
                                    <Box
                                        sx={{
                                            width: 9,
                                            height: 9,
                                            borderRadius: '50%',
                                            bgcolor:
                                                progressDisplay.color === 'error'
                                                    ? 'error.main'
                                                    : progressDisplay.color === 'warning'
                                                      ? 'warning.main'
                                                      : 'success.main',
                                            flexShrink: 0,
                                        }}
                                    />
                                    <Typography variant="body2" fontWeight={600} noWrap>
                                        {progressDisplay.label}
                                    </Typography>
                                    {isScanning && matchedCount > 0 && (
                                        <Chip
                                            size="small"
                                            color="primary"
                                            label={lang === 'id' ? `${matchedCount} cocok` : `${matchedCount} matched`}
                                            sx={{ height: 20, fontSize: '0.68rem', fontWeight: 700, flexShrink: 0 }}
                                        />
                                    )}
                                </Stack>
                                <Stack direction="row" spacing={1} alignItems="center" flexShrink={0}>
                                    {isScanning && (
                                        <Button
                                            size="small"
                                            variant="outlined"
                                            color="warning"
                                            disabled={finishingScan}
                                            startIcon={
                                                finishingScan ? (
                                                    <CircularProgress size={12} color="inherit" />
                                                ) : (
                                                    <PreviewOutlinedIcon fontSize="small" />
                                                )
                                            }
                                            onClick={() => void handleFinishScanEarly()}
                                            sx={{ borderRadius: 1.5, py: 0.25, px: 1.15, fontSize: '0.72rem', fontWeight: 700, whiteSpace: 'nowrap' }}
                                        >
                                            {lang === 'id' ? 'Hentikan & Tinjau' : 'Stop & Review Found'}
                                        </Button>
                                    )}
                                    {progressDisplay.showBar && !progressDisplay.indeterminate && (
                                        <Typography variant="caption" fontWeight={700} color="primary.main">
                                            {Math.round(progressDisplay.percent)}%
                                        </Typography>
                                    )}
                                </Stack>
                            </Stack>
                            {progressDisplay.showBar && (
                                <LinearProgress
                                    variant={progressDisplay.indeterminate ? 'indeterminate' : 'determinate'}
                                    value={Math.max(0, Math.min(100, progressDisplay.percent))}
                                    sx={{ height: 6, borderRadius: 999 }}
                                />
                            )}
                        </Stack>
                    </Paper>
                )}

                {/* 3 Big Clear Workflow Cards */}
                <Stack spacing={1.75}>
                    {/* STEP 1: Collect Photos */}
                    <Paper
                        variant="outlined"
                        sx={(theme) => ({
                            p: { xs: 2, sm: 2.5 },
                            borderRadius: 3,
                            borderWidth: recommendedStep === 1 ? 2 : 1,
                            borderColor: recommendedStep === 1 ? theme.palette.primary.main : theme.palette.divider,
                            bgcolor:
                                recommendedStep === 1
                                    ? alpha(theme.palette.primary.main, theme.palette.mode === 'dark' ? 0.08 : 0.03)
                                    : theme.palette.background.paper,
                        })}
                    >
                        <Stack
                            direction={{ xs: 'column', sm: 'row' }}
                            spacing={2}
                            alignItems={{ xs: 'stretch', sm: 'center' }}
                            justifyContent="space-between"
                        >
                            <Stack direction="row" spacing={1.75} alignItems="center" sx={{ minWidth: 0 }}>
                                <Box
                                    sx={(theme) => ({
                                        width: 48,
                                        height: 48,
                                        borderRadius: 2.5,
                                        display: 'grid',
                                        placeItems: 'center',
                                        flexShrink: 0,
                                        bgcolor: alpha(theme.palette.primary.main, 0.12),
                                        color: theme.palette.primary.main,
                                    })}
                                >
                                    <CloudDownloadOutlinedIcon />
                                </Box>
                                <Box sx={{ minWidth: 0 }}>
                                    <Stack direction="row" spacing={1} alignItems="center">
                                        <Typography variant="subtitle1" fontWeight={700}>
                                            1. {t('simple.home.step1.title')}
                                        </Typography>
                                        {isRunning && (
                                            <Chip size="small" color="success" label={t('pipeline.liveBadge')} sx={{ height: 20, fontSize: '0.68rem', fontWeight: 700 }} />
                                        )}
                                    </Stack>
                                    <Typography variant="body2" color="text.secondary">
                                        {hasGroups
                                            ? t('simple.home.step1.desc', { groups: groupCount, range: rangeLabel })
                                            : t('simple.home.step1.noGroups')}
                                    </Typography>
                                </Box>
                            </Stack>

                            <Stack direction="row" spacing={1} flexShrink={0} flexWrap="wrap" useFlexGap>
                                <Button
                                    variant="outlined"
                                    size="medium"
                                    startIcon={<GroupsOutlinedIcon />}
                                    onClick={onOpenGroupPicker}
                                    sx={{ borderRadius: 2 }}
                                >
                                    {t('simple.home.step1.pickGroups')}
                                </Button>
                                {!isRunning && (
                                    <Button
                                        variant="contained"
                                        size="medium"
                                        startIcon={<PlayArrowIcon />}
                                        onClick={onStartWatcher}
                                        sx={{ borderRadius: 2, minWidth: 155 }}
                                    >
                                        {t('simple.home.step1.start')}
                                    </Button>
                                )}
                                {onOpenCaptionDownload && !isRunning && (
                                    <Button
                                        variant="text"
                                        size="small"
                                        startIcon={<SearchOutlinedIcon fontSize="small" />}
                                        onClick={onOpenCaptionDownload}
                                        sx={{ borderRadius: 2, whiteSpace: 'nowrap' }}
                                    >
                                        {lang === 'id' ? 'Unduh per Caption' : 'By Caption'}
                                    </Button>
                                )}
                            </Stack>
                        </Stack>
                    </Paper>

                    {/* STEP 2: Check Photos */}
                    <Paper
                        variant="outlined"
                        sx={(theme) => ({
                            p: { xs: 2, sm: 2.5 },
                            borderRadius: 3,
                            borderWidth: recommendedStep === 2 ? 2 : 1,
                            borderColor: recommendedStep === 2 ? theme.palette.warning.main : theme.palette.divider,
                            bgcolor:
                                recommendedStep === 2
                                    ? alpha(theme.palette.warning.main, theme.palette.mode === 'dark' ? 0.08 : 0.03)
                                    : theme.palette.background.paper,
                        })}
                    >
                        <Stack
                            direction={{ xs: 'column', sm: 'row' }}
                            spacing={2}
                            alignItems={{ xs: 'stretch', sm: 'center' }}
                            justifyContent="space-between"
                        >
                            <Stack direction="row" spacing={1.75} alignItems="center" sx={{ minWidth: 0 }}>
                                <Box
                                    sx={(theme) => ({
                                        width: 48,
                                        height: 48,
                                        borderRadius: 2.5,
                                        display: 'grid',
                                        placeItems: 'center',
                                        flexShrink: 0,
                                        bgcolor: alpha(
                                            needCheckCount > 0 ? theme.palette.warning.main : theme.palette.success.main,
                                            0.14
                                        ),
                                        color: needCheckCount > 0 ? theme.palette.warning.main : theme.palette.success.main,
                                    })}
                                >
                                    {needCheckCount > 0 ? <FactCheckOutlinedIcon /> : <CheckCircleOutlineIcon />}
                                </Box>
                                <Box sx={{ minWidth: 0 }}>
                                    <Typography variant="subtitle1" fontWeight={700}>
                                        2. {t('simple.home.step2.title')}
                                    </Typography>
                                    <Typography variant="body2" color="text.secondary">
                                        {needCheckCount > 0
                                            ? t('simple.home.step2.descNeed', { count: needCheckCount })
                                            : t('simple.home.step2.descClear')}
                                    </Typography>
                                </Box>
                            </Stack>

                            <Button
                                variant={recommendedStep === 2 ? 'contained' : 'outlined'}
                                color={recommendedStep === 2 ? 'warning' : 'primary'}
                                size="medium"
                                endIcon={<ArrowForwardIcon />}
                                onClick={onGoToReview}
                                sx={{ borderRadius: 2, minWidth: 155, flexShrink: 0 }}
                            >
                                {t('simple.home.step2.cta')}
                            </Button>
                        </Stack>
                    </Paper>

                    {/* STEP 3: Open & Share */}
                    <Paper
                        variant="outlined"
                        sx={(theme) => ({
                            p: { xs: 2, sm: 2.5 },
                            borderRadius: 3,
                            borderWidth: recommendedStep === 3 ? 2 : 1,
                            borderColor: recommendedStep === 3 ? theme.palette.success.main : theme.palette.divider,
                            bgcolor:
                                recommendedStep === 3
                                    ? alpha(theme.palette.success.main, theme.palette.mode === 'dark' ? 0.08 : 0.03)
                                    : theme.palette.background.paper,
                        })}
                    >
                        <Stack
                            direction={{ xs: 'column', sm: 'row' }}
                            spacing={2}
                            alignItems={{ xs: 'stretch', sm: 'center' }}
                            justifyContent="space-between"
                        >
                            <Stack direction="row" spacing={1.75} alignItems="center" sx={{ minWidth: 0 }}>
                                <Box
                                    sx={(theme) => ({
                                        width: 48,
                                        height: 48,
                                        borderRadius: 2.5,
                                        display: 'grid',
                                        placeItems: 'center',
                                        flexShrink: 0,
                                        bgcolor: alpha(theme.palette.success.main, 0.14),
                                        color: theme.palette.success.main,
                                    })}
                                >
                                    <FolderOpenOutlinedIcon />
                                </Box>
                                <Box sx={{ minWidth: 0 }}>
                                    <Typography variant="subtitle1" fontWeight={700}>
                                        3. {t('simple.home.step3.title')}
                                    </Typography>
                                    <Typography variant="body2" color="text.secondary">
                                        {t('simple.home.step3.desc', { count: villageFolderCount })}
                                    </Typography>
                                </Box>
                            </Stack>

                            <Stack direction="row" spacing={1} flexShrink={0} flexWrap="wrap" useFlexGap>
                                <Button
                                    variant="outlined"
                                    size="medium"
                                    startIcon={<FolderOpenOutlinedIcon />}
                                    onClick={onOpenValidatedFolder}
                                    sx={{ borderRadius: 2 }}
                                >
                                    {t('simple.home.step3.openFolder')}
                                </Button>
                                <Button
                                    variant={recommendedStep === 3 ? 'contained' : 'outlined'}
                                    color="success"
                                    size="medium"
                                    startIcon={<TableViewOutlinedIcon />}
                                    onClick={onOpenSheetsExport}
                                    sx={{ borderRadius: 2 }}
                                >
                                    {t('simple.home.step3.exportSheets')}
                                </Button>
                            </Stack>
                        </Stack>
                    </Paper>
                </Stack>

                {/* Quiet 3-Number Summary Strip */}
                <Stack
                    direction="row"
                    spacing={2}
                    justifyContent="center"
                    alignItems="center"
                    flexWrap="wrap"
                    useFlexGap
                    sx={{ pt: 0.5 }}
                >
                    {[
                        { label: t('simple.home.stat.saved'), value: totalSaved },
                        { label: t('simple.home.stat.needCheck'), value: needCheckCount },
                        { label: t('simple.home.stat.folders'), value: villageFolderCount },
                    ].map((stat) => (
                        <Paper
                            key={stat.label}
                            variant="outlined"
                            sx={{
                                px: 2.5,
                                py: 1.25,
                                minWidth: 140,
                                borderRadius: 2.5,
                                textAlign: 'center',
                            }}
                        >
                            <Typography variant="h5" fontWeight={800} lineHeight={1.2}>
                                {stat.value.toLocaleString()}
                            </Typography>
                            <Typography variant="caption" color="text.secondary">
                                {stat.label}
                            </Typography>
                        </Paper>
                    ))}
                </Stack>

                {/* Subtle link to unlock Advanced Mode */}
                <Stack direction="row" spacing={0.75} justifyContent="center" alignItems="center">
                    <Typography variant="caption" color="text.secondary">
                        {t('simple.home.advancedHint')}
                    </Typography>
                    <Button
                        size="small"
                        variant="text"
                        startIcon={<TuneOutlinedIcon sx={{ fontSize: '0.9rem !important' }} />}
                        onClick={onOpenSettings}
                        sx={{ textTransform: 'none', fontSize: '0.75rem', py: 0.1 }}
                    >
                        {t('simple.home.openAdvanced')}
                    </Button>
                </Stack>
            </Stack>
        </Box>
        </Box>
    );
}
