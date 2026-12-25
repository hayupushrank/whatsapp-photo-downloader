import {
    Box,
    Chip,
    Grid,
    Paper,
    Stack,
    Table,
    TableBody,
    TableCell,
    TableContainer,
    TableHead,
    TableRow,
    Typography,
    useTheme,
} from '@mui/material';
import { BarChart } from '@mui/x-charts/BarChart';
import type { GroupStat, SenderStat } from '../../types';

interface GroupAndSenderCardProps {
    byGroup: GroupStat[];
    topSenders: SenderStat[];
    onDrillGroup: (groupName: string) => void;
    onDrillSender: (senderSearch: string) => void;
}

export function GroupAndSenderCard({
    byGroup,
    topSenders,
    onDrillGroup,
    onDrillSender,
}: GroupAndSenderCardProps) {
    const theme = useTheme();
    const topGroups = byGroup.slice(0, 8);
    const groupChartHeight = Math.max(220, topGroups.length * 36 + 52);

    return (
        <Grid container spacing={2}>
            {/* Photos by WhatsApp Group */}
            <Grid size={{ xs: 12, lg: 6 }}>
                <Paper sx={{ p: 2.25, height: '100%', display: 'flex', flexDirection: 'column' }}>
                    <Stack spacing={0.25} sx={{ mb: 1.5 }}>
                        <Typography variant="subtitle1" fontWeight={700}>
                            Photos by WhatsApp Group
                        </Typography>
                        <Typography variant="caption" color="text.secondary">
                            Total vs Validated photos per group &middot; Click a bar to filter Batches
                        </Typography>
                    </Stack>

                    {topGroups.length === 0 ? (
                        <Box sx={{ py: 6, textAlign: 'center', flex: 1, display: 'grid', placeItems: 'center' }}>
                            <Typography variant="body2" color="text.secondary">
                                No WhatsApp group data yet.
                            </Typography>
                        </Box>
                    ) : (
                        <Box sx={{ width: '100%', flex: 1 }}>
                            <BarChart
                                layout="horizontal"
                                height={groupChartHeight}
                                yAxis={[
                                    {
                                        scaleType: 'band',
                                        data: topGroups.map((g) => g.groupName),
                                        width: 150,
                                    },
                                ]}
                                series={[
                                    {
                                        data: topGroups.map((g) => g.photoCount),
                                        label: 'Total Photos',
                                        color: theme.palette.primary.main,
                                    },
                                    {
                                        data: topGroups.map((g) => g.validatedCount),
                                        label: 'Validated',
                                        color: theme.palette.success.main,
                                    },
                                ]}
                                onItemClick={(_ev, params) => {
                                    const g = topGroups[params.dataIndex];
                                    if (g && g.groupName !== '(Ungrouped)') {
                                        onDrillGroup(g.groupName);
                                    }
                                }}
                                grid={{ vertical: true }}
                            />
                        </Box>
                    )}
                </Paper>
            </Grid>

            {/* Top Senders Leaderboard */}
            <Grid size={{ xs: 12, lg: 6 }}>
                <Paper sx={{ p: 2.25, height: '100%', display: 'flex', flexDirection: 'column' }}>
                    <Stack spacing={0.25} sx={{ mb: 1.5 }}>
                        <Typography variant="subtitle1" fontWeight={700}>
                            Top Contributors (Senders)
                        </Typography>
                        <Typography variant="caption" color="text.secondary">
                            Click any sender row to inspect their downloaded batches
                        </Typography>
                    </Stack>

                    {topSenders.length === 0 ? (
                        <Box sx={{ py: 6, textAlign: 'center', flex: 1, display: 'grid', placeItems: 'center' }}>
                            <Typography variant="body2" color="text.secondary">
                                No sender statistics available yet.
                            </Typography>
                        </Box>
                    ) : (
                        <TableContainer>
                            <Table size="small">
                                <TableHead>
                                    <TableRow>
                                        <TableCell>#</TableCell>
                                        <TableCell>Sender</TableCell>
                                        <TableCell align="right">Photos</TableCell>
                                        <TableCell align="right">Validated</TableCell>
                                    </TableRow>
                                </TableHead>
                                <TableBody>
                                    {topSenders.map((s, idx) => {
                                        const pct =
                                            s.photoCount > 0
                                                ? Math.round((s.validatedCount / s.photoCount) * 100)
                                                : 0;
                                        return (
                                            <TableRow
                                                key={s.sender}
                                                hover
                                                onClick={() => onDrillSender(s.senderNumber || s.sender)}
                                                sx={{ cursor: 'pointer' }}
                                            >
                                                <TableCell sx={{ width: 36, color: 'text.secondary', fontWeight: 700 }}>
                                                    {idx + 1}
                                                </TableCell>
                                                <TableCell>
                                                    <Typography variant="body2" fontWeight={600} noWrap>
                                                        {s.senderName || s.sender}
                                                    </Typography>
                                                    {s.senderName && s.senderNumber && s.senderName !== s.senderNumber && (
                                                        <Typography variant="caption" color="text.secondary" display="block">
                                                            {s.senderNumber}
                                                        </Typography>
                                                    )}
                                                </TableCell>
                                                <TableCell align="right" sx={{ fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>
                                                    {s.photoCount}
                                                </TableCell>
                                                <TableCell align="right">
                                                    <Chip
                                                        size="small"
                                                        label={`${s.validatedCount} (${pct}%)`}
                                                        color={pct === 100 ? 'success' : pct > 0 ? 'info' : 'default'}
                                                        variant="outlined"
                                                        sx={{ height: 20, fontSize: '0.7rem', fontWeight: 600 }}
                                                    />
                                                </TableCell>
                                            </TableRow>
                                        );
                                    })}
                                </TableBody>
                            </Table>
                        </TableContainer>
                    )}
                </Paper>
            </Grid>
        </Grid>
    );
}
