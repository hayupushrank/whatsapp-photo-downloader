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
import AutoFixHighOutlinedIcon from '@mui/icons-material/AutoFixHighOutlined';
import CheckCircleOutlineIcon from '@mui/icons-material/CheckCircleOutline';
import CloudDownloadOutlinedIcon from '@mui/icons-material/CloudDownloadOutlined';
import FactCheckOutlinedIcon from '@mui/icons-material/FactCheckOutlined';
import FolderOpenOutlinedIcon from '@mui/icons-material/FolderOpenOutlined';
import GroupsOutlinedIcon from '@mui/icons-material/GroupsOutlined';
import PlayArrowIcon from '@mui/icons-material/PlayArrow';
import PreviewOutlinedIcon from '@mui/icons-material/PreviewOutlined';
import SearchOutlinedIcon from '@mui/icons-material/SearchOutlined';
import TableRowsOutlinedIcon from '@mui/icons-material/TableRowsOutlined';
import TableViewOutlinedIcon from '@mui/icons-material/TableViewOutlined';
import TuneOutlinedIcon from '@mui/icons-material/TuneOutlined';
import VerifiedOutlinedIcon from '@mui/icons-material/VerifiedOutlined';
import { finishScanNow } from '../../api';
import { useI18n } from '../../i18n/I18nContext';
import type { WatcherSnapshot } from '../../types';
import { deriveWatcherProgressDisplay } from '../../utils/statusBadges';
import { computeRecommendedWorkflowStep } from '../../utils/workflowSteps';
import { formatDisplayDateRange } from '../DateRangePresetBar';
import { QrCodeCard } from '../QrCodeCard';

interface SimpleHomePageProps {
    snapshot: WatcherSnapshot | null;
    pendingValidationCount: number;
    needCheckCount: number;
    villageFolderCount: number;
    validating?: boolean;
    onStartWatcher: () => void;
    onOpenGroupPicker: () => void;
    onOpenCaptionDownload?: () => void;
    onValidatePending: () => void;
    onGoToInspect: () => void;
    onGoToValidateExceptions: () => void;
    onGoToKdmp: () => void;
    onOpenValidatedFolder: () => void;
    onGoToReport: () => void;
    onOpenSettings: () => void;
    onNotify?: (message: string, severity?: 'success' | 'error' | 'info') => void;
}

export function SimpleHomePage({
    snapshot,
    pendingValidationCount,
    needCheckCount,
    villageFolderCount,
    validating = false,
    onStartWatcher,
    onOpenGroupPicker,
    onOpenCaptionDownload,
    onValidatePending,
    onGoToInspect,
    onGoToValidateExceptions,
    onGoToKdmp,
    onOpenValidatedFolder,
    onGoToReport,
    onOpenSettings,
    onNotify,
}: SimpleHomePageProps) {
    const { t, lang } = useI18n();
    const isId = lang === 'id';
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

    const recommendedStep = computeRecommendedWorkflowStep({
        isRunning,
        hasGroups,
        totalPhotos: totalSaved,
        pendingValidationCount,
        needsReviewCount: needCheckCount,
        validatedCount: villageFolderCount,
        exportedCount: 0,
    });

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
          : pendingValidationCount === 0 && needCheckCount === 0 && totalSaved > 0
            ? t('simple.home.allCaughtUp')
            : t('simple.home.ready');

    const cardSx = (stepNum: number, accent: 'primary' | 'info' | 'warning' | 'success') => (theme: any) => ({
        p: { xs: 1.75, sm: 2.1 },
        borderRadius: 2.75,
        borderWidth: recommendedStep === stepNum ? 2 : 1,
        borderColor: recommendedStep === stepNum ? theme.palette[accent].main : theme.palette.divider,
        bgcolor:
            recommendedStep === stepNum
                ? alpha(theme.palette[accent].main, theme.palette.mode === 'dark' ? 0.08 : 0.03)
                : theme.palette.background.paper,
    });

    const iconBoxSx = (accent: 'primary' | 'info' | 'warning' | 'success') => (theme: any) => ({
        width: 44,
        height: 44,
        borderRadius: 2.25,
        display: 'grid',
        placeItems: 'center',
        flexShrink: 0,
        bgcolor: alpha(theme.palette[accent].main, 0.13),
        color: theme.palette[accent].main,
    });

    return (
        <Box sx={{ width: '100%', display: 'flex', justifyContent: 'center' }}>
            <Box sx={{ width: '100%', maxWidth: 940, py: { xs: 1, md: 2 } }}>
                <Stack spacing={2.5}>
                    {/* Calm Hero Greeting */}
                    <Box sx={{ textAlign: 'center', px: 1 }}>
                        <Typography
                            variant="h4"
                            fontWeight={800}
                            sx={{ fontSize: { xs: '1.45rem', md: '1.8rem' }, letterSpacing: '-0.02em' }}
                        >
                            {t('simple.home.title')}
                        </Typography>
                        <Typography variant="body1" color="text.secondary" sx={{ mt: 0.5 }}>
                            {headlineStatus}
                        </Typography>
                    </Box>

                    {/* Inline QR Code (only when WhatsApp asks to sign in) */}
                    {qrDataUrl && <QrCodeCard qrDataUrl={qrDataUrl} qrUpdatedAt={snapshot?.runtime.qrUpdatedAt} />}

                    {/* Inline Slim Live Progress */}
                    {progressDisplay.active && !qrDataUrl && (
                        <Paper variant="outlined" sx={{ p: 1.75, borderRadius: 2.5, bgcolor: 'background.paper' }}>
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
                                                label={isId ? `${matchedCount} cocok` : `${matchedCount} matched`}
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
                                                {isId ? 'Hentikan & Tinjau' : 'Stop & Review Found'}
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

                    {/* Canonical 5-Step Chronological Automation Cards */}
                    <Stack spacing={1.35}>
                        {/* STEP 1: Download / Browse / Search */}
                        <Paper variant="outlined" sx={cardSx(1, 'primary')}>
                            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems={{ xs: 'stretch', sm: 'center' }} justifyContent="space-between">
                                <Stack direction="row" spacing={1.5} alignItems="center" sx={{ minWidth: 0 }}>
                                    <Box sx={iconBoxSx('primary')}>
                                        <CloudDownloadOutlinedIcon />
                                    </Box>
                                    <Box sx={{ minWidth: 0 }}>
                                        <Stack direction="row" spacing={0.75} alignItems="center" flexWrap="wrap">
                                            <Typography variant="subtitle1" fontWeight={700}>
                                                {t('wf.step1.title')}
                                            </Typography>
                                            {isRunning && (
                                                <Chip size="small" color="success" label={t('pipeline.liveBadge')} sx={{ height: 20, fontSize: '0.67rem', fontWeight: 700 }} />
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
                                    <Button variant="outlined" size="small" startIcon={<GroupsOutlinedIcon />} onClick={onOpenGroupPicker} sx={{ borderRadius: 2 }}>
                                        {t('simple.home.step1.pickGroups')}
                                    </Button>
                                    {onOpenCaptionDownload && !isRunning && (
                                        <Button variant="outlined" size="small" startIcon={<SearchOutlinedIcon fontSize="small" />} onClick={onOpenCaptionDownload} sx={{ borderRadius: 2, whiteSpace: 'nowrap' }}>
                                            {isId ? 'Cari Caption' : 'By Caption'}
                                        </Button>
                                    )}
                                    {!isRunning && (
                                        <Button variant={recommendedStep === 1 ? 'contained' : 'outlined'} size="small" startIcon={<PlayArrowIcon />} onClick={onStartWatcher} sx={{ borderRadius: 2, minWidth: 132 }}>
                                            {t('simple.home.step1.start')}
                                        </Button>
                                    )}
                                </Stack>
                            </Stack>
                        </Paper>

                        {/* STEP 2: Inspect Photos (browse downloads & run auto-pipeline) */}
                        <Paper variant="outlined" sx={cardSx(2, 'info')}>
                            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems={{ xs: 'stretch', sm: 'center' }} justifyContent="space-between">
                                <Stack direction="row" spacing={1.5} alignItems="center" sx={{ minWidth: 0 }}>
                                    <Box sx={iconBoxSx('info')}>
                                        <AutoFixHighOutlinedIcon />
                                    </Box>
                                    <Box sx={{ minWidth: 0 }}>
                                        <Stack direction="row" spacing={0.75} alignItems="center" flexWrap="wrap">
                                            <Typography variant="subtitle1" fontWeight={700}>
                                                {t('wf.step2.title')}
                                            </Typography>
                                            <Chip
                                                size="small"
                                                color={pendingValidationCount > 0 ? 'info' : 'success'}
                                                variant={pendingValidationCount > 0 ? 'filled' : 'outlined'}
                                                label={
                                                    pendingValidationCount > 0
                                                        ? isId
                                                            ? `${pendingValidationCount} menunggu`
                                                            : `${pendingValidationCount} pending`
                                                        : isId
                                                          ? 'Selesai ✓'
                                                          : 'All checked ✓'
                                                }
                                                sx={{ height: 20, fontSize: '0.67rem', fontWeight: 700 }}
                                            />
                                        </Stack>
                                        <Typography variant="body2" color="text.secondary">
                                            {t('wf.step2.desc')}
                                        </Typography>
                                    </Box>
                                </Stack>
                                <Stack direction="row" spacing={1} flexShrink={0} flexWrap="wrap" useFlexGap>
                                    <Button variant="outlined" size="small" onClick={onGoToInspect} sx={{ borderRadius: 2 }}>
                                        {isId ? 'Lihat Foto' : 'Browse'}
                                    </Button>
                                    <Button
                                        variant={recommendedStep === 2 ? 'contained' : 'outlined'}
                                        color="info"
                                        size="small"
                                        disabled={validating || pendingValidationCount === 0}
                                        startIcon={validating ? <CircularProgress size={14} color="inherit" /> : <AutoFixHighOutlinedIcon fontSize="small" />}
                                        onClick={onValidatePending}
                                        sx={{ borderRadius: 2, whiteSpace: 'nowrap' }}
                                    >
                                        {validating
                                            ? isId
                                                ? 'Memvalidasi…'
                                                : 'Validating…'
                                            : isId
                                              ? `Validasi Otomatis (${pendingValidationCount})`
                                              : `Validate Pending (${pendingValidationCount})`}
                                    </Button>
                                </Stack>
                            </Stack>
                        </Paper>

                        {/* STEP 3: Validate Exceptions (manual human approval only for failures) */}
                        <Paper variant="outlined" sx={cardSx(3, needCheckCount > 0 ? 'warning' : 'success')}>
                            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems={{ xs: 'stretch', sm: 'center' }} justifyContent="space-between">
                                <Stack direction="row" spacing={1.5} alignItems="center" sx={{ minWidth: 0 }}>
                                    <Box sx={iconBoxSx(needCheckCount > 0 ? 'warning' : 'success')}>
                                        {needCheckCount > 0 ? <FactCheckOutlinedIcon /> : <CheckCircleOutlineIcon />}
                                    </Box>
                                    <Box sx={{ minWidth: 0 }}>
                                        <Stack direction="row" spacing={0.75} alignItems="center" flexWrap="wrap">
                                            <Typography variant="subtitle1" fontWeight={700}>
                                                {t('wf.step3.title')}
                                            </Typography>
                                            <Chip
                                                size="small"
                                                color={needCheckCount > 0 ? 'warning' : 'success'}
                                                variant={needCheckCount > 0 ? 'filled' : 'outlined'}
                                                label={
                                                    needCheckCount > 0
                                                        ? isId
                                                            ? `${needCheckCount} perlu cek`
                                                            : `${needCheckCount} exception(s)`
                                                        : isId
                                                          ? 'Bersih ✓'
                                                          : 'All clear ✓'
                                                }
                                                sx={{ height: 20, fontSize: '0.67rem', fontWeight: 700 }}
                                            />
                                        </Stack>
                                        <Typography variant="body2" color="text.secondary">
                                            {t('wf.step3.desc')}
                                        </Typography>
                                    </Box>
                                </Stack>
                                <Button
                                    variant={recommendedStep === 3 ? 'contained' : 'outlined'}
                                    color={needCheckCount > 0 ? 'warning' : 'success'}
                                    size="small"
                                    endIcon={<ArrowForwardIcon />}
                                    onClick={onGoToValidateExceptions}
                                    sx={{ borderRadius: 2, minWidth: 145, flexShrink: 0 }}
                                >
                                    {isId ? 'Buka Pengecualian' : 'Open Exceptions'}
                                </Button>
                            </Stack>
                        </Paper>

                        {/* STEP 4: Review (KDMP 34-SOP Hub) */}
                        <Paper variant="outlined" sx={cardSx(4, 'primary')}>
                            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems={{ xs: 'stretch', sm: 'center' }} justifyContent="space-between">
                                <Stack direction="row" spacing={1.5} alignItems="center" sx={{ minWidth: 0 }}>
                                    <Box sx={iconBoxSx('primary')}>
                                        <TableRowsOutlinedIcon />
                                    </Box>
                                    <Box sx={{ minWidth: 0 }}>
                                        <Stack direction="row" spacing={0.75} alignItems="center" flexWrap="wrap">
                                            <Typography variant="subtitle1" fontWeight={700}>
                                                {t('wf.step4.title')}
                                            </Typography>
                                            <Chip
                                                size="small"
                                                variant="outlined"
                                                icon={<VerifiedOutlinedIcon sx={{ fontSize: '0.85rem !important' }} />}
                                                label={`${villageFolderCount} ${t('common.folders')}`}
                                                sx={{ height: 20, fontSize: '0.67rem', fontWeight: 600 }}
                                            />
                                        </Stack>
                                        <Typography variant="body2" color="text.secondary">
                                            {t('wf.step4.desc')}
                                        </Typography>
                                    </Box>
                                </Stack>
                                <Button
                                    variant={recommendedStep === 4 ? 'contained' : 'outlined'}
                                    size="small"
                                    endIcon={<ArrowForwardIcon />}
                                    onClick={onGoToKdmp}
                                    sx={{ borderRadius: 2, minWidth: 145, flexShrink: 0 }}
                                >
                                    {isId ? 'Buka Daftar KDMP' : 'Open KDMP List'}
                                </Button>
                            </Stack>
                        </Paper>

                        {/* STEP 5: Report & Export */}
                        <Paper variant="outlined" sx={cardSx(5, 'success')}>
                            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems={{ xs: 'stretch', sm: 'center' }} justifyContent="space-between">
                                <Stack direction="row" spacing={1.5} alignItems="center" sx={{ minWidth: 0 }}>
                                    <Box sx={iconBoxSx('success')}>
                                        <TableViewOutlinedIcon />
                                    </Box>
                                    <Box sx={{ minWidth: 0 }}>
                                        <Typography variant="subtitle1" fontWeight={700}>
                                            {t('wf.step5.title')}
                                        </Typography>
                                        <Typography variant="body2" color="text.secondary">
                                            {t('wf.step5.desc')}
                                        </Typography>
                                    </Box>
                                </Stack>
                                <Stack direction="row" spacing={1} flexShrink={0} flexWrap="wrap" useFlexGap>
                                    <Button variant="outlined" size="small" startIcon={<FolderOpenOutlinedIcon />} onClick={onOpenValidatedFolder} sx={{ borderRadius: 2 }}>
                                        {t('simple.home.step3.openFolder')}
                                    </Button>
                                    <Button
                                        variant={recommendedStep === 5 ? 'contained' : 'outlined'}
                                        color="success"
                                        size="small"
                                        startIcon={<TableViewOutlinedIcon />}
                                        onClick={onGoToReport}
                                        sx={{ borderRadius: 2 }}
                                    >
                                        {isId ? 'Ekspor Laporan' : 'Export Report'}
                                    </Button>
                                </Stack>
                            </Stack>
                        </Paper>
                    </Stack>

                    {/* Quiet 3-Number Summary Strip */}
                    <Stack direction="row" spacing={2} justifyContent="center" alignItems="center" flexWrap="wrap" useFlexGap sx={{ pt: 0.5 }}>
                        {[
                            { label: t('simple.home.stat.saved'), value: totalSaved },
                            { label: isId ? 'Menunggu Validasi' : 'Pending Check', value: pendingValidationCount },
                            { label: t('simple.home.stat.needCheck'), value: needCheckCount },
                            { label: t('simple.home.stat.folders'), value: villageFolderCount },
                        ].map((stat) => (
                            <Paper key={stat.label} variant="outlined" sx={{ px: 2.25, py: 1, minWidth: 132, borderRadius: 2.25, textAlign: 'center' }}>
                                <Typography variant="h6" fontWeight={800} lineHeight={1.2}>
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
