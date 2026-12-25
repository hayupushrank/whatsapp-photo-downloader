import { useState } from 'react';
import {
    Box,
    Paper,
    Stack,
    ToggleButton,
    ToggleButtonGroup,
    Typography,
    useTheme,
} from '@mui/material';
import { BarChart } from '@mui/x-charts/BarChart';
import type { DistrictStat, VillageStat } from '../../types';

interface GeographicBarCardProps {
    byDistrict: DistrictStat[];
    byVillage: VillageStat[];
    onDrillLocation: (searchTerm: string) => void;
}

export function GeographicBarCard({
    byDistrict,
    byVillage,
    onDrillLocation,
}: GeographicBarCardProps) {
    const theme = useTheme();
    const [mode, setMode] = useState<'district' | 'village'>('district');

    const rows =
        mode === 'district'
            ? byDistrict.slice(0, 10).map((d) => ({
                  label: d.district,
                  count: d.photoCount,
                  drillKey: d.district,
              }))
            : byVillage.slice(0, 10).map((v) => ({
                  label: v.village ? `${v.village} (${v.district || '—'})` : v.folderName,
                  count: v.photoCount,
                  drillKey: v.folderName,
              }));

    const chartHeight = Math.max(240, rows.length * 34 + 52);

    return (
        <Paper sx={{ p: 2.25, height: '100%', display: 'flex', flexDirection: 'column' }}>
            <Stack
                direction="row"
                justifyContent="space-between"
                alignItems="center"
                spacing={1}
                sx={{ mb: 1.5 }}
            >
                <Box>
                    <Typography variant="subtitle1" fontWeight={700}>
                        Geographic Coverage
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                        Top {mode === 'district' ? 'Districts (Kecamatan)' : 'Villages (Desa)'} &middot; Click a bar to drill down
                    </Typography>
                </Box>

                <ToggleButtonGroup
                    size="small"
                    exclusive
                    value={mode}
                    onChange={(_e, next) => {
                        if (next) setMode(next);
                    }}
                >
                    <ToggleButton value="district">Districts</ToggleButton>
                    <ToggleButton value="village">Villages</ToggleButton>
                </ToggleButtonGroup>
            </Stack>

            {rows.length === 0 ? (
                <Box sx={{ py: 7, textAlign: 'center', flex: 1, display: 'grid', placeItems: 'center' }}>
                    <Typography variant="body2" color="text.secondary">
                        No validated District or Village data yet.
                    </Typography>
                </Box>
            ) : (
                <Box sx={{ width: '100%', flex: 1 }}>
                    <BarChart
                        layout="horizontal"
                        height={chartHeight}
                        yAxis={[
                            {
                                scaleType: 'band',
                                data: rows.map((r) => r.label),
                                width: 150,
                            },
                        ]}
                        xAxis={[{ label: 'Photos' }]}
                        series={[
                            {
                                data: rows.map((r) => r.count),
                                label: 'Photos',
                                color: mode === 'district' ? theme.palette.primary.main : theme.palette.info.main,
                            },
                        ]}
                        onItemClick={(_ev, params) => {
                            const item = rows[params.dataIndex];
                            if (item) onDrillLocation(item.drillKey);
                        }}
                        grid={{ vertical: true }}
                        hideLegend
                    />
                </Box>
            )}
        </Paper>
    );
}
