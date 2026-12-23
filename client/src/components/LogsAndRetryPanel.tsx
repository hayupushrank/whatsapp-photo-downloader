import { useEffect, useMemo, useRef, useState } from 'react';
import {
    createColumnHelper,
    flexRender,
    getCoreRowModel,
    getFilteredRowModel,
    getPaginationRowModel,
    getSortedRowModel,
    useReactTable,
    type SortingState,
} from '@tanstack/react-table';
import {
    Badge,
    Box,
    Button,
    Chip,
    FormControlLabel,
    InputAdornment,
    Paper,
    Stack,
    Switch,
    Tab,
    Table,
    TableBody,
    TableCell,
    TableContainer,
    TableHead,
    TablePagination,
    TableRow,
    TableSortLabel,
    Tabs,
    TextField,
    Tooltip,
    Typography,
} from '@mui/material';
import ClearAllIcon from '@mui/icons-material/ClearAll';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import DescriptionOutlinedIcon from '@mui/icons-material/DescriptionOutlined';
import ReplayIcon from '@mui/icons-material/Replay';
import SearchIcon from '@mui/icons-material/Search';
import { MONO_FONT } from '../theme';
import { formatShortTime } from '../utils/formatters';
import type { LogEntry, LogLevel, RetryItem } from '../types';

interface LogsAndRetryPanelProps {
    logs: LogEntry[];
    retryQueue: RetryItem[];
    isRetrying: boolean;
    onRetryOne: (id: string) => void;
    onDismissOne: (id: string) => void;
    onClearLogs: () => void;
    onOpenLogFile: () => void;
}

function getLogLevelColor(level: LogLevel): string {
    switch (level) {
        case 'success':
            return 'success.main';
        case 'warn':
            return 'warning.main';
        case 'error':
            return 'error.main';
        default:
            return 'info.main';
    }
}

const retryColumnHelper = createColumnHelper<RetryItem>();

const LOG_LEVEL_CHIPS: Array<{
    value: 'all' | LogLevel;
    label: string;
    color: 'primary' | 'info' | 'success' | 'warning' | 'error';
}> = [
    { value: 'all', label: 'All', color: 'primary' },
    { value: 'info', label: 'Info', color: 'info' },
    { value: 'success', label: 'Success', color: 'success' },
    { value: 'warn', label: 'Warn', color: 'warning' },
    { value: 'error', label: 'Error', color: 'error' },
];

export function LogsAndRetryPanel({
    logs,
    retryQueue,
    isRetrying,
    onRetryOne,
    onDismissOne,
    onClearLogs,
    onOpenLogFile,
}: LogsAndRetryPanelProps) {
    const [activeTab, setActiveTab] = useState<'activity' | 'errors'>('activity');
    const [logLevel, setLogLevel] = useState<'all' | LogLevel>('all');
    const [autoScroll, setAutoScroll] = useState(true);
    const logContainerRef = useRef<HTMLDivElement | null>(null);

    const [retrySorting, setRetrySorting] = useState<SortingState>([
        { id: 'lastAttemptAt', desc: true },
    ]);
    const [retrySearch, setRetrySearch] = useState('');
    const [retryPagination, setRetryPagination] = useState({ pageIndex: 0, pageSize: 10 });

    const levelCounts = useMemo(() => {
        const counts: Record<'all' | LogLevel, number> = {
            all: logs.length,
            info: 0,
            success: 0,
            warn: 0,
            error: 0,
        };
        for (const entry of logs) {
            if (entry.level in counts) {
                counts[entry.level] += 1;
            }
        }
        return counts;
    }, [logs]);

    const filteredLogs = useMemo(() => {
        if (logLevel === 'all') return logs;
        return logs.filter((entry) => entry.level === logLevel);
    }, [logs, logLevel]);

    useEffect(() => {
        if (activeTab === 'activity' && autoScroll && logContainerRef.current) {
            logContainerRef.current.scrollTop = logContainerRef.current.scrollHeight;
        }
    }, [filteredLogs, autoScroll, activeTab]);

    const retryColumns = useMemo(
        () => [
            retryColumnHelper.accessor((row) => row.kind || 'photo', {
                id: 'kind',
                header: 'Type',
                cell: (info) => (
                    <Chip
                        size="small"
                        label={info.getValue() === 'album' ? 'Album' : 'Photo'}
                        color={info.getValue() === 'album' ? 'secondary' : 'default'}
                        variant="outlined"
                        sx={{ fontWeight: 600, fontSize: '0.7rem' }}
                    />
                ),
            }),
            retryColumnHelper.accessor((row) => row.senderNumber || row.sender, {
                id: 'sender',
                header: 'Sender',
                cell: (info) => <Typography variant="body2">{info.getValue() || 'UnknownSender'}</Typography>,
            }),
            retryColumnHelper.accessor('lastError', {
                header: 'Last Error',
                cell: ({ row }) => (
                    <Box>
                        <Typography
                            variant="body2"
                            color="error.main"
                            sx={{ fontFamily: MONO_FONT, fontSize: '0.76rem', wordBreak: 'break-word' }}
                        >
                            {row.original.lastError}
                        </Typography>
                        {row.original.messageId && (
                            <Typography variant="caption" color="text.secondary" sx={{ fontFamily: MONO_FONT }}>
                                ID: {row.original.messageId}
                            </Typography>
                        )}
                    </Box>
                ),
            }),
            retryColumnHelper.accessor('attempts', {
                header: 'Attempts',
                cell: (info) => (
                    <Typography variant="body2" fontWeight={700} sx={{ fontVariantNumeric: 'tabular-nums' }}>
                        {info.getValue()}
                    </Typography>
                ),
            }),
            retryColumnHelper.accessor('lastAttemptAt', {
                header: 'Last Tried',
                cell: (info) => (
                    <Typography
                        variant="body2"
                        color="text.secondary"
                        sx={{ whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}
                    >
                        {formatShortTime(info.getValue())}
                    </Typography>
                ),
            }),
            retryColumnHelper.display({
                id: 'actions',
                header: 'Actions',
                cell: ({ row }) => (
                    <Stack direction="row" spacing={0.75} justifyContent="flex-end">
                        <Button
                            size="small"
                            variant="outlined"
                            startIcon={<ReplayIcon />}
                            disabled={isRetrying}
                            onClick={() => onRetryOne(row.original.id)}
                        >
                            Retry
                        </Button>
                        <Button
                            size="small"
                            variant="text"
                            color="error"
                            startIcon={<DeleteOutlineIcon />}
                            onClick={() => onDismissOne(row.original.id)}
                        >
                            Dismiss
                        </Button>
                    </Stack>
                ),
            }),
        ],
        [isRetrying, onDismissOne, onRetryOne]
    );

    const retryTable = useReactTable({
        data: retryQueue,
        columns: retryColumns,
        state: {
            sorting: retrySorting,
            globalFilter: retrySearch,
            pagination: retryPagination,
        },
        getRowId: (row) => row.id,
        onSortingChange: setRetrySorting,
        onGlobalFilterChange: setRetrySearch,
        onPaginationChange: setRetryPagination,
        globalFilterFn: (row, _colId, filterVal) => {
            const q = String(filterVal || '').trim().toLowerCase();
            if (!q) return true;
            return (
                String(row.original.sender || '').toLowerCase().includes(q) ||
                String(row.original.senderNumber || '').toLowerCase().includes(q) ||
                String(row.original.lastError || '').toLowerCase().includes(q) ||
                String(row.original.messageId || '').toLowerCase().includes(q)
            );
        },
        getCoreRowModel: getCoreRowModel(),
        getSortedRowModel: getSortedRowModel(),
        getFilteredRowModel: getFilteredRowModel(),
        getPaginationRowModel: getPaginationRowModel(),
    });

    return (
        <Paper sx={{ overflow: 'hidden' }}>
            <Stack
                direction={{ xs: 'column', sm: 'row' }}
                justifyContent="space-between"
                alignItems={{ xs: 'stretch', sm: 'center' }}
                spacing={1}
                sx={{ px: 2, pt: 1, borderBottom: 1, borderColor: 'divider' }}
            >
                <Tabs
                    value={activeTab}
                    onChange={(_e, val: 'activity' | 'errors') => setActiveTab(val)}
                >
                    <Tab value="activity" label="Activity Log" />
                    <Tab
                        value="errors"
                        label={
                            <Badge badgeContent={retryQueue.length} color="error" max={99} sx={{ pr: 1.5 }}>
                                <span>Errors &amp; Retry Queue</span>
                            </Badge>
                        }
                    />
                </Tabs>

                {activeTab === 'activity' ? (
                    <Stack
                        direction="row"
                        spacing={1}
                        alignItems="center"
                        flexWrap="wrap"
                        useFlexGap
                        sx={{ pb: 1 }}
                    >
                        <Stack direction="row" spacing={0.75} alignItems="center" flexWrap="wrap" useFlexGap>
                            {LOG_LEVEL_CHIPS.map((chip) => {
                                const selected = logLevel === chip.value;
                                const count = levelCounts[chip.value];
                                return (
                                    <Chip
                                        key={chip.value}
                                        size="small"
                                        clickable
                                        color={chip.color}
                                        variant={selected ? 'filled' : 'outlined'}
                                        label={`${chip.label} (${count})`}
                                        onClick={() => setLogLevel(chip.value)}
                                        sx={{
                                            fontWeight: selected ? 700 : 500,
                                            fontVariantNumeric: 'tabular-nums',
                                        }}
                                    />
                                );
                            })}
                        </Stack>

                        <FormControlLabel
                            sx={{ ml: 0.5, mr: 0 }}
                            control={
                                <Switch
                                    size="small"
                                    checked={autoScroll}
                                    onChange={(e) => setAutoScroll(e.target.checked)}
                                />
                            }
                            label={<Typography variant="body2">Auto-scroll</Typography>}
                        />

                        <Tooltip title="Open persistent data/txt.log file">
                            <Button
                                size="small"
                                variant="text"
                                startIcon={<DescriptionOutlinedIcon fontSize="small" />}
                                onClick={onOpenLogFile}
                                sx={{ whiteSpace: 'nowrap' }}
                            >
                                txt.log
                            </Button>
                        </Tooltip>

                        <Tooltip title="Clears panel view only — full log history stays saved in data/txt.log">
                            <span>
                                <Button
                                    size="small"
                                    variant="outlined"
                                    color="inherit"
                                    startIcon={<ClearAllIcon fontSize="small" />}
                                    disabled={logs.length === 0}
                                    onClick={onClearLogs}
                                    sx={{ whiteSpace: 'nowrap' }}
                                >
                                    Clear History
                                </Button>
                            </span>
                        </Tooltip>
                    </Stack>
                ) : (
                    <Box sx={{ pb: 1 }}>
                        <TextField
                            size="small"
                            placeholder="Filter retry errors…"
                            value={retrySearch}
                            onChange={(e) => {
                                setRetrySearch(e.target.value);
                                setRetryPagination((p) => ({ ...p, pageIndex: 0 }));
                            }}
                            slotProps={{
                                input: {
                                    startAdornment: (
                                        <InputAdornment position="start">
                                            <SearchIcon fontSize="small" />
                                        </InputAdornment>
                                    ),
                                },
                            }}
                            sx={{ minWidth: 220 }}
                        />
                    </Box>
                )}
            </Stack>

            {activeTab === 'activity' ? (
                <Box
                    ref={logContainerRef}
                    sx={{
                        height: 310,
                        overflowY: 'auto',
                        p: 1.5,
                        bgcolor: 'background.default',
                        fontFamily: MONO_FONT,
                        fontSize: '0.78rem',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 0.5,
                    }}
                >
                    {filteredLogs.length === 0 ? (
                        <Typography variant="body2" color="text.secondary" align="center" sx={{ py: 6 }}>
                            No activity log entries yet.
                        </Typography>
                    ) : (
                        filteredLogs.map((entry) => (
                            <Box
                                key={entry.id}
                                sx={{
                                    display: 'grid',
                                    gridTemplateColumns: '76px 64px minmax(0, 1fr)',
                                    gap: 1.25,
                                    alignItems: 'baseline',
                                    px: 0.75,
                                    py: 0.35,
                                    borderRadius: 1,
                                    '&:hover': { bgcolor: 'action.hover' },
                                }}
                            >
                                <Box component="span" sx={{ color: 'text.secondary', fontVariantNumeric: 'tabular-nums' }}>
                                    {formatShortTime(entry.timestamp)}
                                </Box>
                                <Box
                                    component="span"
                                    sx={{
                                        color: getLogLevelColor(entry.level),
                                        fontWeight: 700,
                                        textTransform: 'uppercase',
                                        fontSize: '0.7rem',
                                    }}
                                >
                                    {entry.level}
                                </Box>
                                <Box component="span" sx={{ color: 'text.primary', wordBreak: 'break-word' }}>
                                    {entry.message}
                                </Box>
                            </Box>
                        ))
                    )}
                </Box>
            ) : (
                <>
                    <TableContainer>
                        <Table size="small">
                            <TableHead>
                                {retryTable.getHeaderGroups().map((hg) => (
                                    <TableRow key={hg.id}>
                                        {hg.headers.map((header) => {
                                            const canSort = header.column.getCanSort();
                                            const sorted = header.column.getIsSorted();
                                            const alignRight =
                                                header.id === 'attempts' || header.id === 'actions';
                                            return (
                                                <TableCell key={header.id} align={alignRight ? 'right' : 'left'}>
                                                    {header.isPlaceholder ? null : canSort && header.id !== 'actions' ? (
                                                        <TableSortLabel
                                                            active={Boolean(sorted)}
                                                            direction={sorted === 'asc' ? 'asc' : 'desc'}
                                                            onClick={header.column.getToggleSortingHandler()}
                                                        >
                                                            {flexRender(
                                                                header.column.columnDef.header,
                                                                header.getContext()
                                                            )}
                                                        </TableSortLabel>
                                                    ) : (
                                                        flexRender(header.column.columnDef.header, header.getContext())
                                                    )}
                                                </TableCell>
                                            );
                                        })}
                                    </TableRow>
                                ))}
                            </TableHead>
                            <TableBody>
                                {retryTable.getRowModel().rows.length === 0 ? (
                                    <TableRow>
                                        <TableCell colSpan={retryColumns.length} align="center" sx={{ py: 5 }}>
                                            <Typography variant="body2" color="text.secondary">
                                                No failed items. Every processed photo and album succeeded cleanly.
                                            </Typography>
                                        </TableCell>
                                    </TableRow>
                                ) : (
                                    retryTable.getRowModel().rows.map((row) => (
                                        <TableRow key={row.id} hover>
                                            {row.getVisibleCells().map((cell) => {
                                                const alignRight =
                                                    cell.column.id === 'attempts' || cell.column.id === 'actions';
                                                return (
                                                    <TableCell key={cell.id} align={alignRight ? 'right' : 'left'}>
                                                        {flexRender(cell.column.columnDef.cell, cell.getContext())}
                                                    </TableCell>
                                                );
                                            })}
                                        </TableRow>
                                    ))
                                )}
                            </TableBody>
                        </Table>
                    </TableContainer>
                    <TablePagination
                        component="div"
                        count={retryTable.getFilteredRowModel().rows.length}
                        page={retryPagination.pageIndex}
                        rowsPerPage={retryPagination.pageSize}
                        rowsPerPageOptions={[10, 25, 50]}
                        onPageChange={(_e, p) => setRetryPagination((prev) => ({ ...prev, pageIndex: p }))}
                        onRowsPerPageChange={(e) =>
                            setRetryPagination({ pageIndex: 0, pageSize: parseInt(e.target.value, 10) })
                        }
                    />
                </>
            )}
        </Paper>
    );
}
