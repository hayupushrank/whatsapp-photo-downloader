import { Box, Button, Chip, Grid, Paper, Stack, Typography } from '@mui/material';
import ArrowForwardIcon from '@mui/icons-material/ArrowForward';
import CloudDownloadOutlinedIcon from '@mui/icons-material/CloudDownloadOutlined';
import FactCheckOutlinedIcon from '@mui/icons-material/FactCheckOutlined';
import TableViewOutlinedIcon from '@mui/icons-material/TableViewOutlined';
import VerifiedOutlinedIcon from '@mui/icons-material/VerifiedOutlined';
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
            title: '1. Capture',
            icon: <CloudDownloadOutlinedIcon fontSize="small" />,
            metric: `${totalPhotos.toLocaleString()} photo(s)`,
            subtext: `${batchesCount} batch folder(s)`,
            badge: watcherRunning ? { label: 'Live', color: 'success' as const } : null,
            ctaLabel: totalPhotos === 0 ? 'Start Watcher' : 'Open Downloads',
            onClick: totalPhotos === 0 ? onStartWatcher : onGoToDownloads,
        },
        {
            num: 2,
            title: '2. Inspect & Validate',
            icon: <FactCheckOutlinedIcon fontSize="small" />,
            metric: `${attentionCount.toLocaleString()} to review`,
            subtext:
                rejectedCount > 0
                    ? `${needsReviewCount} flagged · ${rejectedCount} rejected`
                    : `${pendingCount} pending · ${needsReviewCount} flagged`,
            badge:
                attentionCount > 0
                    ? { label: 'Action Needed', color: 'warning' as const }
                    : totalPhotos > 0
                      ? { label: 'All Clear', color: 'success' as const }
                      : null,
            ctaLabel: attentionCount > 0 ? 'Inspect Queue' : 'Open Inspector',
            onClick: onGoToInspector,
        },
        {
            num: 3,
            title: '3. Validated Villages',
            icon: <VerifiedOutlinedIcon fontSize="small" />,
            metric: `${villagesCount.toLocaleString()} village(s)`,
            subtext: `${validatedCount.toLocaleString()} validated photo(s)`,
            badge: null,
            ctaLabel: 'Browse Villages',
            onClick: onGoToValidated,
        },
        {
            num: 4,
            title: '4. Export to Sheets',
            icon: <TableViewOutlinedIcon fontSize="small" />,
            metric: `${sheetsRatePct}% exported`,
            subtext: `${exportedCount.toLocaleString()} synced row(s)`,
            badge:
                validatedCount > 0 && exportedCount < validatedCount
                    ? { label: 'Ready', color: 'info' as const }
                    : null,
            ctaLabel: 'Export Sheets',
            onClick: onOpenSheetsExport,
        },
    ];

    return (
        <Paper variant="outlined" sx={{ p: 1.75, borderRadius: 2 }}>
            <Stack
                direction="row"
                alignItems="center"
                justifyContent="space-between"
                sx={{ mb: 1.25 }}
            >
                <Typography variant="caption" fontWeight={700} color="text.secondary" sx={{ letterSpacing: '0.06em' }}>
                    WORKFLOW PIPELINE
                </Typography>
                <Typography variant="caption" color="text.secondary">
                    Follow left to right — highlighted step is recommended next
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
