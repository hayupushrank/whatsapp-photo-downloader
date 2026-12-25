import { Box, Paper, Stack, Typography, useTheme } from '@mui/material';
import { LineChart } from '@mui/x-charts/LineChart';
import type { DailyActivityPoint } from '../../types';

interface ActivityTrendChartProps {
    data: DailyActivityPoint[];
}

function formatDayLabel(isoDay: string): string {
    const parts = isoDay.split('-');
    if (parts.length !== 3) return isoDay;
    return `${parts[1]}/${parts[2]}`;
}

export function ActivityTrendChart({ data }: ActivityTrendChartProps) {
    const theme = useTheme();
    const recent = data.length > 45 ? data.slice(-45) : data;
    const xLabels = recent.map((d) => formatDayLabel(d.date));

    return (
        <Paper sx={{ p: 2.25, height: '100%', display: 'flex', flexDirection: 'column' }}>
            <Stack spacing={0.25} sx={{ mb: 1.5 }}>
                <Typography variant="subtitle1" fontWeight={700}>
                    Daily Photo Activity
                </Typography>
                <Typography variant="caption" color="text.secondary">
                    Photos uploaded in WhatsApp, downloaded to Drive, and validated per day
                </Typography>
            </Stack>

            {recent.length === 0 ? (
                <Box sx={{ py: 8, textAlign: 'center', flex: 1, display: 'grid', placeItems: 'center' }}>
                    <Typography variant="body2" color="text.secondary">
                        No photo activity recorded for the selected filters yet.
                    </Typography>
                </Box>
            ) : (
                <Box sx={{ width: '100%', flex: 1, minHeight: 270 }}>
                    <LineChart
                        height={270}
                        xAxis={[{ scaleType: 'point', data: xLabels }]}
                        yAxis={[{ min: 0 }]}
                        series={[
                            {
                                id: 'uploaded',
                                label: 'Uploaded (WA)',
                                data: recent.map((d) => d.uploaded),
                                color: theme.palette.primary.main,
                                area: true,
                                showMark: recent.length <= 16,
                            },
                            {
                                id: 'downloaded',
                                label: 'Downloaded',
                                data: recent.map((d) => d.downloaded),
                                color: theme.palette.info.main,
                                showMark: recent.length <= 16,
                            },
                            {
                                id: 'validated',
                                label: 'Validated',
                                data: recent.map((d) => d.validated),
                                color: theme.palette.success.main,
                                showMark: recent.length <= 16,
                            },
                        ]}
                        grid={{ horizontal: true }}
                        sx={{
                            '& .MuiAreaElement-root': {
                                fillOpacity: 0.14,
                            },
                        }}
                    />
                </Box>
            )}
        </Paper>
    );
}
