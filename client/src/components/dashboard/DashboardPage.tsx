import { useCallback, useEffect, useRef, useState } from 'react';
import {
    Alert,
    Box,
    Button,
    CircularProgress,
    FormControl,
    Grid,
    InputLabel,
    MenuItem,
    Paper,
    Select,
    Stack,
    ToggleButton,
    ToggleButtonGroup,
    Typography,
} from '@mui/material';
import DownloadOutlinedIcon from '@mui/icons-material/DownloadOutlined';
import RefreshIcon from '@mui/icons-material/Refresh';
import { fetchDashboardStats, getDashboardCoverageCsvUrl } from '../../api';
import { useI18n } from '../../i18n/I18nContext';
import type { DashboardRange, DashboardStats, WatcherSnapshot } from '../../types';
import { StatusProgressCard } from '../StatusProgressCard';
import { ActivityTrendChart } from './ActivityTrendChart';
import { GeoCoverageMap } from './GeoCoverageMap';
import { GeographicBarCard } from './GeographicBarCard';
import { GroupAndSenderCard } from './GroupAndSenderCard';
import { KpiCardsRow } from './KpiCardsRow';
import { PipelineDonutsCard } from './PipelineDonutsCard';
import { WorkflowPipelineBar } from './WorkflowPipelineBar';

interface DashboardPageProps {
    snapshot: WatcherSnapshot | null;
    onOpenGroupPicker: () => void;
    onStartWatcher: () => void;
    onDrillToBatches: (options?: { group?: string; search?: string }) => void;
    onDrillToInspector: () => void;
    onDrillToValidated: (search?: string) => void;
    onDrillToKdmp: () => void;
    onValidatePending?: () => void;
    validating?: boolean;
    onOpenSheetsExport: () => void;
}

export function DashboardPage({
    snapshot,
    onOpenGroupPicker,
    onStartWatcher,
    onDrillToBatches,
    onDrillToInspector,
    onDrillToValidated,
    onDrillToKdmp,
    onValidatePending,
    validating = false,
}: DashboardPageProps) {
    const { t } = useI18n();
    const [range, setRange] = useState<DashboardRange>('all');
    const [group, setGroup] = useState<string>('');
    const [stats, setStats] = useState<DashboardStats | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const debounceRef = useRef<number | null>(null);

    const loadStats = useCallback(
        async (showSpinner = false) => {
            if (showSpinner) setLoading(true);
            try {
                const data = await fetchDashboardStats({ range, group });
                setStats(data);
                setError(null);
            } catch (err: unknown) {
                setError(err instanceof Error ? err.message : 'Failed to load dashboard analytics');
            } finally {
                setLoading(false);
            }
        },
        [range, group]
    );

    // Fetch immediately when filter controls change
    useEffect(() => {
        void loadStats(true);
    }, [loadStats]);

    // Debounced auto-refresh only when photo/batch/validated counters change (ignores unrelated log/settings updatedAt ticks)
    const liveSignature = `${snapshot?.stats.totalSaved ?? 0}|${snapshot?.batches.length ?? 0}|${snapshot?.validatedFolders?.length ?? 0}|${snapshot?.runtime.validation?.completed ?? 0}|${snapshot?.runtime.validation?.validatedCount ?? 0}|${snapshot?.runtime.validation?.rejectedCount ?? 0}`;
    useEffect(() => {
        if (debounceRef.current !== null) {
            window.clearTimeout(debounceRef.current);
        }
        debounceRef.current = window.setTimeout(() => {
            void loadStats(false);
        }, 700);
        return () => {
            if (debounceRef.current !== null) {
                window.clearTimeout(debounceRef.current);
            }
        };
    }, [liveSignature, loadStats]);

    const csvUrl = getDashboardCoverageCsvUrl({ range, group });

    return (
        <Stack spacing={2.25}>
            {/* 5-Step Chronological Automation Pipeline Bar */}
            <WorkflowPipelineBar
                snapshot={snapshot}
                summary={stats?.summary}
                onGoToDownloads={() => onDrillToBatches(group ? { group } : undefined)}
                onGoToInspector={onDrillToInspector}
                onGoToKdmp={onDrillToKdmp}
                onValidatePending={onValidatePending}
                validating={validating}
                onStartWatcher={onStartWatcher}
            />

            {/* Full Watcher Status, Live Progress Bar & Live QR Card */}
            <StatusProgressCard snapshot={snapshot} onOpenGroupPicker={onOpenGroupPicker} />

            {/* Global Analytics Filter Bar */}
            <Paper sx={{ px: 2, py: 1.5 }}>
                <Stack
                    direction={{ xs: 'column', md: 'row' }}
                    justifyContent="space-between"
                    alignItems={{ xs: 'stretch', md: 'center' }}
                    spacing={1.5}
                >
                    <Box>
                        <Typography variant="h6" fontWeight={700} fontSize="1.05rem">
                            {t('dashboard.title')}
                        </Typography>
                        <Typography variant="caption" color="text.secondary">
                            {t('dashboard.subtitle')}
                        </Typography>
                    </Box>

                    <Stack direction="row" spacing={1.25} alignItems="center" flexWrap="wrap" useFlexGap>
                        <ToggleButtonGroup
                            size="small"
                            exclusive
                            value={range}
                            onChange={(_e, next: DashboardRange | null) => {
                                if (next) setRange(next);
                            }}
                        >
                            <ToggleButton value="7d">{t('dashboard.range.7d')}</ToggleButton>
                            <ToggleButton value="30d">{t('dashboard.range.30d')}</ToggleButton>
                            <ToggleButton value="all">{t('dashboard.range.all')}</ToggleButton>
                        </ToggleButtonGroup>

                        <FormControl size="small" sx={{ minWidth: 185 }}>
                            <InputLabel id="dashboard-group-filter">{t('batches.col.group')}</InputLabel>
                            <Select
                                labelId="dashboard-group-filter"
                                label={t('batches.col.group')}
                                value={group}
                                onChange={(e) => setGroup(e.target.value)}
                            >
                                <MenuItem value="">{t('dashboard.allGroups')}</MenuItem>
                                {(stats?.availableGroups || []).map((g) => (
                                    <MenuItem key={g} value={g}>
                                        {g}
                                    </MenuItem>
                                ))}
                            </Select>
                        </FormControl>

                        <Button
                            size="small"
                            variant="outlined"
                            startIcon={loading ? <CircularProgress size={14} color="inherit" /> : <RefreshIcon fontSize="small" />}
                            disabled={loading}
                            onClick={() => void loadStats(true)}
                            sx={{ height: 38 }}
                        >
                            {t('common.refresh')}
                        </Button>

                        <Button
                            size="small"
                            variant="contained"
                            color="success"
                            component="a"
                            href={csvUrl}
                            download
                            startIcon={<DownloadOutlinedIcon fontSize="small" />}
                            sx={{ height: 38, whiteSpace: 'nowrap' }}
                        >
                            {t('dashboard.exportCsv')}
                        </Button>
                    </Stack>
                </Stack>
            </Paper>

            {error && <Alert severity="error">{error}</Alert>}

            {!stats && loading ? (
                <Paper sx={{ p: 6, textAlign: 'center' }}>
                    <CircularProgress size={28} />
                    <Typography variant="body2" color="text.secondary" sx={{ mt: 1.5 }}>
                        {t('dashboard.loading')}
                    </Typography>
                </Paper>
            ) : (
                stats && (
                    <>
                        {/* 6 KPI Summary Cards */}
                        <KpiCardsRow
                            summary={stats.summary}
                            onDrillToBatches={() =>
                                onDrillToBatches(group ? { group } : undefined)
                            }
                            onDrillToValidated={(search) => onDrillToValidated(search)}
                        />

                        {/* Row 2: Daily Activity Line Chart + Pipeline Health Donuts */}
                        <Grid container spacing={2}>
                            <Grid size={{ xs: 12, lg: 7 }}>
                                <ActivityTrendChart data={stats.dailyActivity} />
                            </Grid>
                            <Grid size={{ xs: 12, lg: 5 }}>
                                <PipelineDonutsCard
                                    validationBreakdown={stats.validationBreakdown}
                                    sheetsBreakdown={stats.sheetsBreakdown}
                                    onDrillValidationStatus={(search) => onDrillToValidated(search)}
                                    onDrillBatches={() =>
                                        onDrillToBatches(group ? { group } : undefined)
                                    }
                                />
                            </Grid>
                        </Grid>

                        {/* Row 3: Interactive GPS Coverage Map + Geographic Bar Chart */}
                        <Grid container spacing={2}>
                            <Grid size={{ xs: 12, lg: 7 }}>
                                <GeoCoverageMap
                                    clusters={stats.mapClusters}
                                    onInspectFolder={(searchTerm) => onDrillToValidated(searchTerm)}
                                />
                            </Grid>
                            <Grid size={{ xs: 12, lg: 5 }}>
                                <GeographicBarCard
                                    byDistrict={stats.byDistrict}
                                    byVillage={stats.byVillage}
                                    onDrillLocation={(searchTerm) => onDrillToValidated(searchTerm)}
                                />
                            </Grid>
                        </Grid>

                        {/* Row 4: Group Breakdown + Top Senders Leaderboard */}
                        <GroupAndSenderCard
                            byGroup={stats.byGroup}
                            topSenders={stats.topSenders}
                            onDrillGroup={(groupName) => onDrillToBatches({ group: groupName })}
                            onDrillSender={(senderSearch) => onDrillToBatches({ search: senderSearch })}
                        />
                    </>
                )
            )}
        </Stack>
    );
}

export default DashboardPage;
