import { Box, Button, Chip, Grid, Paper, Stack, Typography } from '@mui/material';
import ArrowForwardIcon from '@mui/icons-material/ArrowForward';
import CloudDownloadOutlinedIcon from '@mui/icons-material/CloudDownloadOutlined';
import FactCheckOutlinedIcon from '@mui/icons-material/FactCheckOutlined';
import TableViewOutlinedIcon from '@mui/icons-material/TableViewOutlined';
import VerifiedOutlinedIcon from '@mui/icons-material/VerifiedOutlined';
import { useI18n } from '../../i18n/I18nContext';
import type { DashboardSummary, WatcherSnapshot } from '../../types';

interface WorkflowPipelineBarProps {
    snapshot: WatcherSnapshot | null;
    summary?: DashboardSummary | null;
    onGoToDownloads: () => void;
    onGoToInspector: () => void;
    onGoToValidated: () => void;
    onOpenSheetsExport: () => void;
    onStartWatcher: () => void;
}

export function WorkflowPipelineBar({
    snapshot,
    summary,
    onGoToDownloads,
    onGoToInspector,
    onGoToValidated,
    onOpenSheetsExport,
    onStartWatcher,
}: WorkflowPipelineBarProps) {
    const { t } = useI18n();
    const batchesCount = snapshot?.batches.length ?? summary?.totalBatches ?? 0;
    const totalPhotos = summary?.totalPhotos ?? snapshot?.stats.totalSaved ?? 0;
    const pendingCount = summary?.pendingCount ?? 0;
    const needsReviewCount = summary?.needsReviewCount ?? 0;
    const rejectedCount = summary?.rejectedCount ?? 0;
    const attentionCount = pendingCount + needsReviewCount;
    const villagesCount = summary?.villagesCount ?? 0;
    const validatedCount = summary?.validatedCount ?? 0;
    const sheetsRatePct = summary?.sheetsRatePct ?? 0;
    const exportedCount = summary?.exportedCount ?? 0;
    const watcherRunning =
        snapshot?.runtime.state === 'Running' ||
        snapshot?.runtime.state === 'Starting' ||
        snapshot?.runtime.state === 'Waiting for QR';

    // Determine which single step should be visually highlighted as the recommended next action
    const recommendedStep =
        totalPhotos === 0
            ? 1
            : attentionCount > 0
              ? 2
              : validatedCount > 0 && exportedCount < validatedCount
                ? 4
                : 3;

    const steps = [
        {
            num: 1,
            title: t('pipeline.step1.title'),
            icon: <CloudDownloadOutlinedIcon fontSize="small" />,
            metric: `${totalPhotos.toLocaleString()} ${t('common.photos')}`,
            subtext: `${batchesCount} ${t('common.folders')}`,
            badge: watcherRunning ? { label: t('pipeline.liveBadge'), color: 'success' as const } : null,
            ctaLabel: totalPhotos === 0 ? t('pipeline.step1.ctaStart') : t('pipeline.step1.ctaOpen'),
            onClick: totalPhotos === 0 ? onStartWatcher : onGoToDownloads,
        },
        {
            num: 2,
            title: t('pipeline.step2.title'),
            icon: <FactCheckOutlinedIcon fontSize="small" />,
            metric: t('pipeline.step2.toReview', { count: attentionCount.toLocaleString() }),
            subtext:
                rejectedCount > 0
                    ? `${needsReviewCount} ${t('inspector.filter.needs_review').toLowerCase()} · ${rejectedCount} ${t('inspector.filter.rejected').toLowerCase()}`
                    : `${pendingCount} ${t('inspector.filter.pending').toLowerCase()} · ${needsReviewCount} ${t('inspector.filter.needs_review').toLowerCase()}`,
            badge:
                attentionCount > 0
                    ? { label: t('pipeline.step2.actionNeeded'), color: 'warning' as const }
                    : totalPhotos > 0
                      ? { label: t('pipeline.step2.allClear'), color: 'success' as const }
                      : null,
            ctaLabel: attentionCount > 0 ? t('pipeline.step2.ctaInspect') : t('pipeline.step2.ctaOpen'),
            onClick: onGoToInspector,
        },
        {
            num: 3,
            title: t('pipeline.step3.title'),
            icon: <VerifiedOutlinedIcon fontSize="small" />,
            metric: `${villagesCount.toLocaleString()} ${t('common.villages')}`,
            subtext: `${validatedCount.toLocaleString()} ${t('inspector.filter.validated').toLowerCase()}`,
            badge: null,
            ctaLabel: t('pipeline.step3.cta'),
            onClick: onGoToValidated,
        },
        {
            num: 4,
            title: t('pipeline.step4.title'),
            icon: <TableViewOutlinedIcon fontSize="small" />,
            metric: t('pipeline.step4.exported', { pct: sheetsRatePct }),
            subtext: t('pipeline.step4.syncedRows', { count: exportedCount.toLocaleString() }),
            badge:
                validatedCount > 0 && exportedCount < validatedCount
                    ? { label: t('pipeline.step4.ready'), color: 'info' as const }
                    : null,
            ctaLabel: t('pipeline.step4.cta'),
            onClick: onOpenSheetsExport,
        },
    ];

    return (
        <Paper variant="outlined" data-tour="workflow-pipeline" sx={{ p: 1.75, borderRadius: 2 }}>
            <Stack
                direction="row"
                alignItems="center"
                justifyContent="space-between"
                sx={{ mb: 1.25 }}
            >
                <Typography variant="caption" fontWeight={700} color="text.secondary" sx={{ letterSpacing: '0.06em' }}>
                    {t('pipeline.heading')}
                </Typography>
                <Typography variant="caption" color="text.secondary">
                    {t('pipeline.hint')}
                </Typography>
            </Stack>
            <Grid container spacing={1.5}>
                {steps.map((step) => {
                    const isRecommended = step.num === recommendedStep;
                    return (
                        <Grid key={step.num} size={{ xs: 12, sm: 6, lg: 3 }}>
                            <Box
                                onClick={step.onClick}
                                sx={{
                                    p: 1.5,
                                    height: '100%',
                                    borderRadius: 2,
                                    border: 1,
                                    borderColor: isRecommended ? 'primary.main' : 'divider',
                                    bgcolor: isRecommended
                                        ? (theme) =>
                                              theme.palette.mode === 'dark'
                                                  ? 'rgba(59, 130, 246, 0.1)'
                                                  : 'rgba(25, 118, 210, 0.04)'
                                        : 'background.default',
                                    display: 'flex',
                                    flexDirection: 'column',
                                    gap: 0.75,
                                    cursor: 'pointer',
                                    transition: 'border-color 120ms ease, background-color 120ms ease',
                                    '&:hover': {
                                        borderColor: 'primary.main',
                                        bgcolor: 'action.hover',
                                    },
                                }}
                            >
                                <Stack direction="row" alignItems="center" justifyContent="space-between" spacing={0.5}>
                                    <Stack direction="row" spacing={0.75} alignItems="center" color={isRecommended ? 'primary.main' : 'text.secondary'}>
                                        {step.icon}
                                        <Typography variant="caption" fontWeight={700} color="text.primary">
                                            {step.title}
                                        </Typography>
                                    </Stack>
                                    {step.badge && (
                                        <Chip
                                            size="small"
                                            color={step.badge.color}
                                            label={step.badge.label}
                                            sx={{ height: 18, fontSize: '0.64rem', fontWeight: 700 }}
                                        />
                                    )}
                                </Stack>

                                <Typography variant="h6" fontWeight={700} lineHeight={1.2}>
                                    {step.metric}
                                </Typography>
                                <Typography variant="caption" color="text.secondary" noWrap>
                                    {step.subtext}
                                </Typography>

                                <Box sx={{ mt: 'auto', pt: 0.5 }}>
                                    <Button
                                        size="small"
                                        variant={isRecommended ? 'contained' : 'text'}
                                        endIcon={<ArrowForwardIcon sx={{ fontSize: '0.85rem !important' }} />}
                                        onClick={(e) => {
                                            e.stopPropagation();
                                            step.onClick();
                                        }}
                                        sx={{ px: isRecommended ? 1.25 : 0.5, py: 0.25, fontSize: '0.74rem' }}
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
