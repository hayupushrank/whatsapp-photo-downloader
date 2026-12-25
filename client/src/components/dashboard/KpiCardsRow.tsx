import {
    Box,
    Card,
    CardActionArea,
    CardContent,
    Grid,
    Stack,
    Typography,
} from '@mui/material';
import CloudDoneOutlinedIcon from '@mui/icons-material/CloudDoneOutlined';
import ContentCopyOutlinedIcon from '@mui/icons-material/ContentCopyOutlined';
import LocationOnOutlinedIcon from '@mui/icons-material/LocationOnOutlined';
import PhotoLibraryOutlinedIcon from '@mui/icons-material/PhotoLibraryOutlined';
import ReportProblemOutlinedIcon from '@mui/icons-material/ReportProblemOutlined';
import VerifiedOutlinedIcon from '@mui/icons-material/VerifiedOutlined';
import type { DashboardSummary } from '../../types';

interface KpiCardsRowProps {
    summary: DashboardSummary;
    onDrillToBatches: () => void;
    onDrillToValidated: (search?: string) => void;
}

export function KpiCardsRow({
    summary,
    onDrillToBatches,
    onDrillToValidated,
}: KpiCardsRowProps) {
    const cards = [
        {
            title: 'Total Photos',
            value: summary.totalPhotos.toLocaleString(),
            subtitle: `${summary.totalBatches} batch folder(s) · ${summary.uniqueSenders} sender(s)`,
            color: 'primary.main',
            icon: <PhotoLibraryOutlinedIcon fontSize="small" />,
            onClick: onDrillToBatches,
        },
        {
            title: 'Validated',
            value: `${summary.validatedRatePct}%`,
            subtitle: `${summary.validatedCount.toLocaleString()} validated · ${summary.pendingCount.toLocaleString()} pending`,
            color: 'success.main',
            icon: <VerifiedOutlinedIcon fontSize="small" />,
            onClick: () => onDrillToValidated(),
        },
        {
            title: 'Needs Review',
            value: (summary.needsReviewCount + summary.errorCount).toLocaleString(),
            subtitle:
                summary.errorCount > 0
                    ? `${summary.needsReviewCount} review · ${summary.errorCount} error(s)`
                    : 'Click to assign locations',
            color: summary.needsReviewCount + summary.errorCount > 0 ? 'warning.main' : 'text.secondary',
            icon: <ReportProblemOutlinedIcon fontSize="small" />,
            onClick: () => onDrillToValidated('_needs_review'),
        },
        {
            title: 'Districts / Villages',
            value: `${summary.districtsCount} / ${summary.villagesCount}`,
            subtitle: 'Validated Kecamatan & Desa covered',
            color: 'info.main',
            icon: <LocationOnOutlinedIcon fontSize="small" />,
            onClick: () => onDrillToValidated(),
        },
        {
            title: 'Sheets & Drive Sync',
            value: `${summary.sheetsRatePct}%`,
            subtitle: `${summary.exportedCount.toLocaleString()} exported · ${summary.driveUrlCount.toLocaleString()} Drive URLs`,
            color: 'secondary.main',
            icon: <CloudDoneOutlinedIcon fontSize="small" />,
            onClick: onDrillToBatches,
        },
        {
            title: 'Duplicates & Filtered',
            value: summary.duplicatesCount.toLocaleString(),
            subtitle: `dup_ tagged · ${summary.filteredSkipped.toLocaleString()} non-photos skipped`,
            color: summary.duplicatesCount > 0 ? 'warning.main' : 'text.secondary',
            icon: <ContentCopyOutlinedIcon fontSize="small" />,
            onClick: onDrillToBatches,
        },
    ];

    return (
        <Grid container spacing={2}>
            {cards.map((card) => (
                <Grid key={card.title} size={{ xs: 12, sm: 6, lg: 4, xl: 2 }}>
                    <Card variant="outlined" sx={{ height: '100%' }}>
                        <CardActionArea onClick={card.onClick} sx={{ height: '100%' }}>
                            <CardContent sx={{ p: 2 }}>
                                <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1 }}>
                                    <Typography variant="caption" fontWeight={700} color="text.secondary" noWrap>
                                        {card.title}
                                    </Typography>
                                    <Box sx={{ color: card.color, display: 'flex' }}>{card.icon}</Box>
                                </Stack>
                                <Typography
                                    variant="h5"
                                    fontWeight={800}
                                    sx={{ color: card.color, fontVariantNumeric: 'tabular-nums', mb: 0.5 }}
                                >
                                    {card.value}
                                </Typography>
                                <Typography variant="caption" color="text.secondary" sx={{ display: 'block', lineHeight: 1.35 }}>
                                    {card.subtitle}
                                </Typography>
                            </CardContent>
                        </CardActionArea>
                    </Card>
                </Grid>
            ))}
        </Grid>
    );
}
