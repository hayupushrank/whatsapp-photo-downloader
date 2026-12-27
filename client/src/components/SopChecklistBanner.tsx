import { useState } from 'react';
import {
    Alert,
    Box,
    Chip,
    Collapse,
    Stack,
    Tooltip,
    Typography,
} from '@mui/material';
import CheckCircleOutlineIcon from '@mui/icons-material/CheckCircleOutline';
import ExpandLessIcon from '@mui/icons-material/ExpandLess';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import WarningAmberIcon from '@mui/icons-material/WarningAmber';
import { useI18n } from '../i18n/I18nContext';
import type { SopChecklistSummary } from '../types';

interface SopChecklistBannerProps {
    checklist?: SopChecklistSummary | null;
}

export function SopChecklistBanner({ checklist }: SopChecklistBannerProps) {
    const { t } = useI18n();
    const [open, setOpen] = useState(false);

    if (!checklist) return null;
    if (
        checklist.classifiedCount === 0 &&
        checklist.docAuditWarnings.length === 0 &&
        checklist.rejectedCount === 0
    ) {
        return null;
    }

    const completeColor =
        (checklist.completedRequiredPhotos ?? checklist.completedRequired) >=
        (checklist.totalRequiredPhotos ?? checklist.totalRequiredCategories)
            ? 'success'
            : (checklist.completedRequiredPhotos ?? checklist.completedRequired) > 0
              ? 'info'
              : 'default';
    const photoProgressLabel = t('sop.banner.summary', {
        done: checklist.completedRequiredPhotos ?? checklist.completedRequired,
        total: checklist.totalRequiredPhotos ?? checklist.totalRequiredCategories,
        pct: checklist.photoCompletenessPct ?? checklist.completenessPct,
        cats: checklist.completedRequired,
        totalCats: checklist.totalRequiredCategories,
    });

    return (
        <Box
            sx={{
                mb: 1.5,
                p: 1.25,
                borderRadius: 1.5,
                border: 1,
                borderColor: 'divider',
                bgcolor: 'background.paper',
            }}
        >
            <Stack
                direction="row"
                alignItems="center"
                justifyContent="space-between"
                spacing={1}
                flexWrap="wrap"
                useFlexGap
                sx={{ cursor: 'pointer' }}
                onClick={() => setOpen((prev) => !prev)}
            >
                <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                    <Chip
                        size="small"
                        color={completeColor}
                        icon={<CheckCircleOutlineIcon sx={{ fontSize: '0.9rem !important' }} />}
                        label={photoProgressLabel}
                        sx={{ fontWeight: 700, fontSize: '0.72rem' }}
                    />
                    {checklist.docAuditWarnings.length > 0 && (
                        <Chip
                            size="small"
                            color="warning"
                            icon={<WarningAmberIcon sx={{ fontSize: '0.9rem !important' }} />}
                            label={t('sop.banner.warnings', { count: checklist.docAuditWarnings.length })}
                            sx={{ fontWeight: 700, fontSize: '0.72rem' }}
                        />
                    )}
                    {checklist.missingCategories.length > 0 && (
                        <Typography variant="caption" color="text.secondary">
                            Missing:{' '}
                            {checklist.missingCategories
                                .slice(0, 4)
                                .map((m) => m.shortLabel)
                                .join(', ')}
                            {checklist.missingCategories.length > 4
                                ? ` +${checklist.missingCategories.length - 4} more`
                                : ''}
                        </Typography>
                    )}
                </Stack>
                <Stack direction="row" alignItems="center" spacing={0.25}>
                    <Typography variant="caption" color="primary.main" fontWeight={600}>
                        {open ? 'Hide 15-item checklist' : 'Inspect 15-item / 34-photo checklist'}
                    </Typography>
                    {open ? <ExpandLessIcon fontSize="small" /> : <ExpandMoreIcon fontSize="small" />}
                </Stack>
            </Stack>

            <Collapse in={open} unmountOnExit>
                <Stack spacing={1} sx={{ mt: 1.25 }}>
                    <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap>
                        {checklist.categories.map((cat) => (
                            <Tooltip
                                key={cat.id}
                                title={`${cat.label} — Found ${cat.count}${cat.conditional ? ' (conditional)' : ` / min ${cat.minExpectedCount}`}`}
                            >
                                <Chip
                                    size="small"
                                    variant={cat.met ? 'filled' : 'outlined'}
                                    color={cat.met ? 'success' : cat.partial ? 'warning' : 'default'}
                                    label={`${cat.shortLabel} (${cat.count}${cat.conditional ? '' : `/${cat.minExpectedCount}`})`}
                                    sx={{ height: 22, fontSize: '0.68rem', fontWeight: cat.met ? 700 : 500 }}
                                />
                            </Tooltip>
                        ))}
                    </Stack>

                    {checklist.docAuditWarnings.length > 0 && (
                        <Alert severity="warning" sx={{ py: 0.5 }}>
                            <Typography variant="caption" fontWeight={700} display="block">
                                Document 1 Compliance Warnings (BAPB / Surat Jalan / Delivery Note):
                            </Typography>
                            {checklist.docAuditWarnings.map((w, i) => (
                                <Typography key={`${w.filename}-${i}`} variant="caption" display="block">
                                    • <strong>{w.filename}</strong> ({w.docType}): {w.issues.join(' | ')}
                                </Typography>
                            ))}
                        </Alert>
                    )}
                </Stack>
            </Collapse>
        </Box>
    );
}
