import { Box, Button, Chip, Grid, Paper, Stack, Typography } from '@mui/material';
import ArrowForwardIcon from '@mui/icons-material/ArrowForward';
import AutoFixHighOutlinedIcon from '@mui/icons-material/AutoFixHighOutlined';
import CloudDownloadOutlinedIcon from '@mui/icons-material/CloudDownloadOutlined';
import FactCheckOutlinedIcon from '@mui/icons-material/FactCheckOutlined';
import TableRowsOutlinedIcon from '@mui/icons-material/TableRowsOutlined';
import TableViewOutlinedIcon from '@mui/icons-material/TableViewOutlined';
import { useI18n } from '../../i18n/I18nContext';
import type { DashboardSummary, WatcherSnapshot } from '../../types';
import { computeRecommendedWorkflowStep } from '../../utils/workflowSteps';

interface WorkflowPipelineBarProps {
    snapshot: WatcherSnapshot | null;
    summary?: DashboardSummary | null;
    onGoToDownloads: () => void;
    onGoToInspector: () => void;
    onGoToKdmp: () => void;
    onValidatePending?: () => void;
    validating?: boolean;
    onStartWatcher: () => void;
}

export function WorkflowPipelineBar({
    snapshot,
    summary,
    onGoToDownloads,
    onGoToInspector,
    onGoToKdmp,
    onValidatePending,
    validating = false,
    onStartWatcher,
}: WorkflowPipelineBarProps) {
    const { t, lang } = useI18n();
    const isId = lang === 'id';
    const batchesCount = snapshot?.batches.length ?? summary?.totalBatches ?? 0;
    const totalPhotos = summary?.totalPhotos ?? snapshot?.stats.totalSaved ?? 0;
    const pendingCount = summary?.pendingCount ?? 0;
    const needsReviewCount = summary?.needsReviewCount ?? 0;
    const villagesCount = summary?.villagesCount ?? 0;
    const validatedCount = summary?.validatedCount ?? 0;
    const sheetsRatePct = summary?.sheetsRatePct ?? 0;
    const exportedCount = summary?.exportedCount ?? 0;
    const enabledGroups = (snapshot?.settings.groups || []).filter((g) => g.enabled);
    const hasGroups = enabledGroups.length > 0 || Boolean(snapshot?.settings.groupName?.trim());
    const watcherRunning =
        snapshot?.runtime.state === 'Running' ||
        snapshot?.runtime.state === 'Starting' ||
        snapshot?.runtime.state === 'Waiting for QR' ||
        snapshot?.runtime.state === 'Confirming Download';

    const recommendedStep = computeRecommendedWorkflowStep({
        isRunning: watcherRunning,
        hasGroups,
        totalPhotos,
        pendingValidationCount: pendingCount,
        needsReviewCount,
        validatedCount,
        exportedCount,
    });

    const steps = [
        {
            num: 1,
            title: t('wf.step1.short'),
            icon: <CloudDownloadOutlinedIcon fontSize="small" />,
            metric: `${totalPhotos.toLocaleString()} ${t('common.photos')}`,
            subtext: `${batchesCount} ${t('common.folders')}`,
            badge: watcherRunning ? { label: t('pipeline.liveBadge'), color: 'success' as const } : null,
            ctaLabel: totalPhotos === 0 ? t('pipeline.step1.ctaStart') : t('pipeline.step1.ctaOpen'),
            onClick: totalPhotos === 0 ? onStartWatcher : onGoToDownloads,
        },
        {
            num: 2,
            title: t('wf.step2.short'),
            icon: <AutoFixHighOutlinedIcon fontSize="small" />,
            metric: isId ? `${pendingCount} menunggu` : `${pendingCount} pending`,
            subtext: isId ? 'OCR, GPS & SOP otomatis' : 'Auto OCR, GPS & SOP',
            badge: pendingCount > 0 ? { label: isId ? 'Jalankan' : 'Run Auto', color: 'info' as const } : null,
            ctaLabel: validating
                ? isId
                    ? 'Berjalan…'
                    : 'Running…'
                : pendingCount > 0 && onValidatePending
                  ? isId
                      ? 'Validasi Otomatis'
                      : 'Validate Pending'
                  : isId
                    ? 'Lihat Unduhan'
                    : 'Browse',
            onClick: pendingCount > 0 && onValidatePending ? onValidatePending : onGoToDownloads,
        },
        {
            num: 3,
            title: t('wf.step3.short'),
            icon: <FactCheckOutlinedIcon fontSize="small" />,
            metric: isId ? `${needsReviewCount} pengecualian` : `${needsReviewCount} exceptions`,
            subtext: isId ? 'Gagal validasi otomatis' : 'Failed auto-validation',
            badge:
                needsReviewCount > 0
                    ? { label: t('pipeline.step2.actionNeeded'), color: 'warning' as const }
                    : totalPhotos > 0
                      ? { label: t('pipeline.step2.allClear'), color: 'success' as const }
                      : null,
            ctaLabel: needsReviewCount > 0 ? t('pipeline.step2.ctaInspect') : t('pipeline.step2.ctaOpen'),
            onClick: onGoToInspector,
        },
        {
            num: 4,
            title: t('wf.step4.short'),
            icon: <TableRowsOutlinedIcon fontSize="small" />,
            metric: `${villagesCount.toLocaleString()} ${t('common.villages')}`,
            subtext: `${validatedCount.toLocaleString()} ${t('inspector.filter.validated').toLowerCase()}`,
            badge: null,
            ctaLabel: isId ? 'Daftar KDMP' : 'KDMP List',
            onClick: onGoToKdmp,
        },
        {
            num: 5,
            title: t('wf.step5.short'),
            icon: <TableViewOutlinedIcon fontSize="small" />,
            metric: t('pipeline.step4.exported', { pct: sheetsRatePct }),
            subtext: t('pipeline.step4.syncedRows', { count: exportedCount.toLocaleString() }),
            badge:
                validatedCount > 0 && exportedCount < validatedCount
                    ? { label: t('pipeline.step4.ready'), color: 'success' as const }
                    : null,
            ctaLabel: isId ? 'Ekspor' : 'Export',
            onClick: onGoToKdmp,
        },
    ];

    return (
        <Paper variant="outlined" data-tour="workflow-pipeline" sx={{ p: 1.75, borderRadius: 2 }}>
            <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mb: 1.25 }}>
                <Typography variant="caption" fontWeight={700} color="text.secondary" sx={{ letterSpacing: '0.06em' }}>
                    {isId ? 'ALUR KERJA 5 LANGKAH' : '5-STEP AUTOMATION WORKFLOW'}
                </Typography>
                <Typography variant="caption" color="text.secondary">
                    {t('pipeline.hint')}
                </Typography>
            </Stack>
            <Grid container spacing={1.25} columns={{ xs: 12, sm: 12, lg: 10 }}>
                {steps.map((step) => {
                    const isRecommended = step.num === recommendedStep;
                    return (
                        <Grid key={step.num} size={{ xs: 12, sm: 6, lg: 2 }}>
                            <Box
                                onClick={step.onClick}
                                sx={{
                                    p: 1.35,
                                    height: '100%',
                                    borderRadius: 2,
                                    border: isRecommended ? 2 : 1,
                                    borderColor: isRecommended ? 'primary.main' : 'divider',
                                    bgcolor: isRecommended
                                        ? (theme) =>
                                              theme.palette.mode === 'dark'
                                                  ? 'rgba(59, 130, 246, 0.1)'
                                                  : 'rgba(25, 118, 210, 0.04)'
                                        : 'background.default',
                                    display: 'flex',
                                    flexDirection: 'column',
                                    gap: 0.6,
                                    cursor: 'pointer',
                                    transition: 'border-color 120ms ease, background-color 120ms ease',
                                    '&:hover': { borderColor: 'primary.main', bgcolor: 'action.hover' },
                                }}
                            >
                                <Stack direction="row" alignItems="center" justifyContent="space-between" spacing={0.5}>
                                    <Stack direction="row" spacing={0.6} alignItems="center" color={isRecommended ? 'primary.main' : 'text.secondary'}>
                                        {step.icon}
                                        <Typography variant="caption" fontWeight={700} color="text.primary" noWrap>
                                            {step.title}
                                        </Typography>
                                    </Stack>
                                    {step.badge && (
                                        <Chip
                                            size="small"
                                            color={step.badge.color}
                                            label={step.badge.label}
                                            sx={{ height: 18, fontSize: '0.62rem', fontWeight: 700 }}
                                        />
                                    )}
                                </Stack>

                                <Typography variant="subtitle1" fontWeight={800} lineHeight={1.2}>
                                    {step.metric}
                                </Typography>
                                <Typography variant="caption" color="text.secondary" noWrap>
                                    {step.subtext}
                                </Typography>

                                <Box sx={{ mt: 'auto', pt: 0.4 }}>
                                    <Button
                                        size="small"
                                        variant={isRecommended ? 'contained' : 'text'}
                                        endIcon={<ArrowForwardIcon sx={{ fontSize: '0.85rem !important' }} />}
                                        onClick={(e) => {
                                            e.stopPropagation();
                                            step.onClick();
                                        }}
                                        sx={{ px: isRecommended ? 1.1 : 0.4, py: 0.2, fontSize: '0.72rem', whiteSpace: 'nowrap' }}
                                    >
                                        {step.ctaLabel}
                                    </Button>
                                </Box>
                            </Box>
                        </Grid>
                    );
                })}
            </Grid>
        </Paper>
    );
}
