import { Box, Grid, Paper, Stack, Typography, useTheme } from '@mui/material';
import { PieChart } from '@mui/x-charts/PieChart';

interface PipelineDonutsCardProps {
    validationBreakdown: {
        validated: number;
        pending: number;
        needsReview: number;
        rejected?: number;
        error: number;
    };
    sheetsBreakdown: {
        withDriveUrl: number;
        exportedLocalOnly: number;
        notExported: number;
    };
    onDrillValidationStatus: (search?: string) => void;
    onDrillBatches: () => void;
}

export function PipelineDonutsCard({
    validationBreakdown,
    sheetsBreakdown,
    onDrillValidationStatus,
    onDrillBatches,
}: PipelineDonutsCardProps) {
    const theme = useTheme();

    const validationData = [
        { id: 'validated', value: validationBreakdown.validated, label: 'Validated', color: theme.palette.success.main },
        { id: 'pending', value: validationBreakdown.pending, label: 'Pending', color: theme.palette.info.main },
        { id: 'needsReview', value: validationBreakdown.needsReview, label: 'Needs Review', color: theme.palette.warning.main },
        { id: 'rejected', value: validationBreakdown.rejected || 0, label: 'Rejected', color: theme.palette.error.dark },
        { id: 'error', value: validationBreakdown.error, label: 'Error', color: theme.palette.error.light },
    ].filter((d) => d.value > 0);

    const sheetsData = [
        { id: 'driveUrl', value: sheetsBreakdown.withDriveUrl, label: 'Drive URL Synced', color: theme.palette.success.main },
        { id: 'localOnly', value: sheetsBreakdown.exportedLocalOnly, label: 'Local Path Only', color: theme.palette.primary.main },
        { id: 'notExported', value: sheetsBreakdown.notExported, label: 'Not Exported', color: theme.palette.grey[500] },
    ].filter((d) => d.value > 0);

    return (
        <Paper sx={{ p: 2.25, height: '100%', display: 'flex', flexDirection: 'column' }}>
            <Stack spacing={0.25} sx={{ mb: 1.5 }}>
                <Typography variant="subtitle1" fontWeight={700}>
                    Pipeline Health
                </Typography>
                <Typography variant="caption" color="text.secondary">
                    OCR validation progress &amp; Google Sheets / Drive URL sync coverage (click slices to inspect)
                </Typography>
            </Stack>

            <Grid container spacing={1.5} sx={{ flex: 1, alignItems: 'center' }}>
                <Grid size={{ xs: 12, sm: 6 }}>
                    <Typography variant="caption" fontWeight={700} color="text.secondary" align="center" display="block">
                        Validation Status
                    </Typography>
                    {validationData.length === 0 ? (
                        <Box sx={{ py: 6, textAlign: 'center' }}>
                            <Typography variant="caption" color="text.secondary">
                                No photos yet
                            </Typography>
                        </Box>
                    ) : (
                        <PieChart
                            height={220}
                            series={[
                                {
                                    data: validationData,
                                    innerRadius: 42,
                                    outerRadius: 72,
                                    paddingAngle: 2,
                                    cornerRadius: 4,
                                },
                            ]}
                            onItemClick={(_ev, params) => {
                                const clicked = validationData[params.dataIndex];
                                if (!clicked) return;
                                if (clicked.id === 'needsReview') {
                                    onDrillValidationStatus('_needs_review');
                                } else if (clicked.id === 'rejected') {
                                    onDrillValidationStatus('_rejected');
                                } else {
                                    onDrillValidationStatus();
                                }
                            }}
                            slotProps={{
                                legend: {
                                    direction: 'horizontal',
                                    position: { vertical: 'bottom', horizontal: 'center' },
                                },
                            }}
                        />
                    )}
                </Grid>

                <Grid size={{ xs: 12, sm: 6 }}>
                    <Typography variant="caption" fontWeight={700} color="text.secondary" align="center" display="block">
                        Sheets &amp; Drive Export
                    </Typography>
                    {sheetsData.length === 0 ? (
                        <Box sx={{ py: 6, textAlign: 'center' }}>
                            <Typography variant="caption" color="text.secondary">
                                No photos yet
                            </Typography>
                        </Box>
                    ) : (
                        <PieChart
                            height={220}
                            series={[
                                {
                                    data: sheetsData,
                                    innerRadius: 42,
                                    outerRadius: 72,
                                    paddingAngle: 2,
                                    cornerRadius: 4,
                                },
                            ]}
                            onItemClick={() => onDrillBatches()}
                            slotProps={{
                                legend: {
                                    direction: 'horizontal',
                                    position: { vertical: 'bottom', horizontal: 'center' },
                                },
                            }}
                        />
                    )}
                </Grid>
            </Grid>
        </Paper>
    );
}
