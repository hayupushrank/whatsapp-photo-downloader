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
    Collapse,
    Dialog,
    DialogActions,
    DialogContent,
    DialogContentText,
    DialogTitle,
    FormControl,
    FormControlLabel,
    InputAdornment,
    InputLabel,
    MenuItem,
    Paper,
    Select,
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
import DeleteSweepOutlinedIcon from '@mui/icons-material/DeleteSweepOutlined';
import DescriptionOutlinedIcon from '@mui/icons-material/DescriptionOutlined';
import DownloadOutlinedIcon from '@mui/icons-material/DownloadOutlined';
import ReplayIcon from '@mui/icons-material/Replay';
import SearchIcon from '@mui/icons-material/Search';
import { getLogDownloadUrl } from '../api';
import { MONO_FONT } from '../theme';
import { formatShortTime } from '../utils/formatters';
import type { LogEntry, LogLevel, RetryItem } from '../types';

interface LogsAndRetryPanelProps {
    logs: LogEntry[];
    retryQueue: RetryItem[];
    isRetrying: boolean;
    onRetryOne: (id: string) => void;
    onDismissOne: (id: string) => void;
    onClearRetryQueue: (mode: 'all' | 'permanent') => void;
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
        case 'debug':
            return 'text.secondary';
        default:
            return 'info.main';
    }
}

function getCategoryChipProps(category?: string): {
    label: string;
    color: 'default' | 'warning' | 'error' | 'info' | 'secondary';
} {
    switch (String(category || '').toUpperCase()) {
        case 'DOM_UNMOUNTED':
            return { label: 'DOM Unmounted', color: 'info' };
        case 'MEDIA_VIEWER':
            return { label: 'Media Viewer', color: 'secondary' };
        case 'TIMEOUT':
            return { label: 'Timeout', color: 'warning' };
        case 'NETWORK':
            return { label: 'Network', color: 'warning' };
        case 'BROWSER_CLOSED':
            return { label: 'Browser Closed', color: 'warning' };
        case 'PERMANENT':
            return { label: 'Permanent', color: 'error' };
        default:
            return { label: 'Error', color: 'default' };
    }
}

const retryColumnHelper = createColumnHelper<RetryItem>();

const LOG_LEVEL_CHIPS: Array<{
    value: 'all' | LogLevel;
    label: string;
    color: 'primary' | 'info' | 'success' | 'warning' | 'error' | 'default';
}> = [
    { value: 'all', label: 'All', color: 'primary' },
    { value: 'debug', label: 'Debug', color: 'default' },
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
    onClearRetryQueue,
    onClearLogs,
    onOpenLogFile,
}: LogsAndRetryPanelProps) {
    const [activeTab, setActiveTab] = useState<'activity' | 'errors'>('activity');
    const [logLevel, setLogLevel] = useState<'all' | LogLevel>('all');
    const [logModule, setLogModule] = useState<string>('all');
    const [logSearch, setLogSearch] = useState('');
    const [expandedLogId, setExpandedLogId] = useState<string | null>(null);
    const [autoScroll, setAutoScroll] = useState(true);
    const logContainerRef = useRef<HTMLDivElement | null>(null);

    const [retrySorting, setRetrySorting] = useState<SortingState>([
        { id: 'lastAttemptAt', desc: true },
    ]);
    const [retrySearch, setRetrySearch] = useState('');
    const [retryPagination, setRetryPagination] = useState({ pageIndex: 0, pageSize: 10 });
    const [confirmClearMode, setConfirmClearMode] = useState<'all' | 'permanent' | null>(null);

    const levelCounts = useMemo(() => {
        const counts: Record<'all' | LogLevel, number> = {
            all: logs.length,
            debug: 0,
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

    const availableModules = useMemo(() => {
        const set = new Set<string>(['watcher', 'whatsapp', 'ocr', 'storage', 'sheets', 'http', 'retry']);
        for (const entry of logs) {
            if (entry.module) set.add(entry.module);
        }
        return Array.from(set).sort((a, b) => a.localeCompare(b));
    }, [logs]);

    const filteredLogs = useMemo(() => {
        const q = logSearch.trim().toLowerCase();
        return logs.filter((entry) => {
            if (logLevel !== 'all' && entry.level !== logLevel) return false;
            if (logModule !== 'all' && (entry.module || 'app') !== logModule) return false;
            if (!q) return true;
            return (
                entry.message.toLowerCase().includes(q) ||
                String(entry.module || '').toLowerCase().includes(q) ||
                String(entry.code || '').toLowerCase().includes(q) ||
                String(entry.requestId || '').toLowerCase().includes(q)
            );
        });
    }, [logs, logLevel, logModule, logSearch]);

    const permanentCount = useMemo(
        () => retryQueue.filter((item) => item.status === 'Permanent' || item.retryable === false).length,
        [retryQueue]
    );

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
                cell: ({ row }) => {
                    const cat = getCategoryChipProps(row.original.errorCategory);
                    const isPermanent =
                        row.original.status === 'Permanent' || row.original.retryable === false;
                    return (
                        <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap>
                            <Chip
                                size="small"
                                label={row.original.kind === 'album' ? 'Album' : 'Photo'}
                                color={row.original.kind === 'album' ? 'secondary' : 'default'}
                                variant="outlined"
                                sx={{ fontWeight: 600, fontSize: '0.68rem', height: 20 }}
                            />
                            <Chip
                                size="small"
                                label={isPermanent ? 'Permanent' : cat.label}
                                color={isPermanent ? 'error' : cat.color}
                                variant={isPermanent ? 'filled' : 'outlined'}
                                sx={{ fontWeight: 600, fontSize: '0.68rem', height: 20 }}
                            />
                        </Stack>
                    );
                },
            }),
            retryColumnHelper.accessor((row) => row.senderNumber || row.sender, {
                id: 'sender',
                header: 'Sender',
                cell: ({ row }) => (
                    <Box>
                        <Typography variant="body2">
                            {row.original.senderNumber || row.original.sender || 'UnknownSender'}
                        </Typography>
                        {row.original.groupName && (
                            <Typography variant="caption" color="text.secondary" noWrap>
                                {row.original.groupName}
                            </Typography>
                        )}
                    </Box>
                ),
            }),
            retryColumnHelper.accessor('lastError', {
                header: 'Last Error',
                cell: ({ row }) => (
                    <Box>
                        <Typography
                            variant="body2"
                            color="error.main"
                            sx={{ fontFamily: MONO_FONT, fontSize: '0.75rem', wordBreak: 'break-word' }}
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
                String(row.original.groupName || '').toLowerCase().includes(q) ||
                String(row.original.lastError || '').toLowerCase().includes(q) ||
                String(row.original.errorCategory || '').toLowerCase().includes(q) ||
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
                direction={{ xs: 'column', lg: 'row' }}
                justifyContent="space-between"
                alignItems={{ xs: 'stretch', lg: 'center' }}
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
                        <TextField
                            size="small"
                            placeholder="Search logs…"
                            value={logSearch}
                            onChange={(e) => setLogSearch(e.target.value)}
                            slotProps={{
                                input: {
                                    startAdornment: (
                                        <InputAdornment position="start">
                                            <SearchIcon fontSize="small" />
                                        </InputAdornment>
                                    ),
                                },
                            }}
                            sx={{ width: 170 }}
                        />

                        <FormControl size="small" sx={{ minWidth: 120 }}>
                            <InputLabel id="log-module-filter">Module</InputLabel>
                            <Select
                                labelId="log-module-filter"
                                label="Module"
                                value={logModule}
                                onChange={(e) => setLogModule(e.target.value)}
                            >
                                <MenuItem value="all">All modules</MenuItem>
                                {availableModules.map((mod) => (
                                    <MenuItem key={mod} value={mod}>
                                        {mod}
                                    </MenuItem>
                                ))}
                            </Select>
                        </FormControl>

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

                        <Tooltip title="Download structured JSONL log for today">
                            <Button
                                size="small"
                                variant="text"
                                component="a"
                                href={getLogDownloadUrl('jsonl')}
                                download
                                startIcon={<DownloadOutlinedIcon fontSize="small" />}
                                sx={{ whiteSpace: 'nowrap' }}
                            >
                                .jsonl
                            </Button>
                        </Tooltip>

                        <Tooltip title="Download persistent txt.log">
                            <Button
                                size="small"
                                variant="text"
                                component="a"
                                href={getLogDownloadUrl('txt')}
                                download
                                startIcon={<DownloadOutlinedIcon fontSize="small" />}
                                sx={{ whiteSpace: 'nowrap' }}
                            >
                                txt.log
                            </Button>
                        </Tooltip>

                        <Tooltip title="Open persistent data/txt.log on host OS">
                            <Button
                                size="small"
                                variant="text"
                                startIcon={<DescriptionOutlinedIcon fontSize="small" />}
                                onClick={onOpenLogFile}
                                sx={{ whiteSpace: 'nowrap' }}
                            >
                                Open
                            </Button>
                        </Tooltip>

                        <Tooltip title="Clears panel view only — rotating disk logs remain preserved">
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
                                    Clear
                                </Button>
                            </span>
                        </Tooltip>
                    </Stack>
                ) : (
                    <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap sx={{ pb: 1 }}>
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
                            sx={{ minWidth: 210 }}
                        />

                        {permanentCount > 0 && (
                            <Button
                                size="small"
                                variant="outlined"
                                color="warning"
                                startIcon={<DeleteSweepOutlinedIcon fontSize="small" />}
                                onClick={() => setConfirmClearMode('permanent')}
                                sx={{ whiteSpace: 'nowrap' }}
                            >
                                Clear Permanent ({permanentCount})
                            </Button>
                        )}

                        <Button
                            size="small"
                            variant="outlined"
                            color="error"
                            startIcon={<DeleteSweepOutlinedIcon fontSize="small" />}
                            disabled={retryQueue.length === 0 || isRetrying}
                            onClick={() => setConfirmClearMode('all')}
                            sx={{ whiteSpace: 'nowrap' }}
                        >
                            Clear All ({retryQueue.length})
                        </Button>
                    </Stack>
                )}
            </Stack>

            {activeTab === 'activity' && (
                <Stack
                    direction="row"
                    spacing={0.75}
                    alignItems="center"
                    flexWrap="wrap"
                    useFlexGap
                    sx={{ px: 2, py: 1, borderBottom: 1, borderColor: 'divider' }}
                >
                    {LOG_LEVEL_CHIPS.filter((c) => c.value !== 'debug' || levelCounts.debug > 0).map((chip) => {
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
            )}

            {activeTab === 'activity' ? (
                <Box
                    ref={logContainerRef}
                    sx={{
                        height: 360,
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
                            {logs.length === 0
                                ? 'No activity log entries yet.'
                                : 'No log entries match your level, module, or search filter.'}
                        </Typography>
                    ) : (
                        filteredLogs.map((entry) => {
                            const hasDetails = Boolean(entry.meta || entry.code || entry.requestId);
                            const expanded = expandedLogId === entry.id;
                            return (
                                <Box
                                    key={entry.id}
                                    onClick={() => hasDetails && setExpandedLogId(expanded ? null : entry.id)}
                                    sx={{
                                        px: 0.75,
                                        py: 0.4,
                                        borderRadius: 1,
                                        cursor: hasDetails ? 'pointer' : 'default',
                                        '&:hover': { bgcolor: 'action.hover' },
                                    }}
                                >
                                    <Box
                                        sx={{
                                            display: 'grid',
                                            gridTemplateColumns: '76px 58px 78px minmax(0, 1fr)',
                                            gap: 1,
                                            alignItems: 'baseline',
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
                                        <Box
                                            component="span"
                                            sx={{
                                                color: 'text.secondary',
                                                fontSize: '0.7rem',
                                                overflow: 'hidden',
                                                textOverflow: 'ellipsis',
                                                whiteSpace: 'nowrap',
                                            }}
                                        >
                                            [{entry.module || 'app'}]
                                        </Box>
                                        <Box component="span" sx={{ color: 'text.primary', wordBreak: 'break-word' }}>
                                            {entry.message}
                                            {entry.code && (
                                                <Box component="span" sx={{ ml: 0.75, color: 'text.secondary', fontSize: '0.7rem' }}>
                                                    ({entry.code})
                                                </Box>
                                            )}
                                        </Box>
                                    </Box>
                                    {hasDetails && (
                                        <Collapse in={expanded} unmountOnExit>
                                            <Box
                                                component="pre"
                                                sx={{
                                                    m: 0,
                                                    mt: 0.75,
                                                    p: 1,
                                                    borderRadius: 1,
                                                    bgcolor: 'background.paper',
                                                    border: 1,
                                                    borderColor: 'divider',
                                                    fontSize: '0.72rem',
                                                    overflowX: 'auto',
                                                    whiteSpace: 'pre-wrap',
                                                }}
                                            >
                                                {JSON.stringify(
                                                    {
                                                        ...(entry.code ? { code: entry.code } : {}),
                                                        ...(entry.requestId ? { requestId: entry.requestId } : {}),
                                                        ...(entry.meta ? { meta: entry.meta } : {}),
                                                    },
                                                    null,
                                                    2
                                                )}
                                            </Box>
                                        </Collapse>
                                    )}
                                </Box>
                            );
                        })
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

            <Dialog
                open={confirmClearMode !== null}
                onClose={() => setConfirmClearMode(null)}
                maxWidth="xs"
                fullWidth
            >
                <DialogTitle>
                    {confirmClearMode === 'permanent'
                        ? `Clear ${permanentCount} Permanent Failure(s)?`
                        : `Clear All ${retryQueue.length} Retry Item(s)?`}
                </DialogTitle>
                <DialogContent>
                    <DialogContentText>
                        {confirmClearMode === 'permanent'
                            ? 'Removes items that reached max retry attempts or failed permanently. Your downloaded photos remain untouched.'
                            : 'Dismisses every item in the Retry Queue. You can still run Rescan later to re-check missed messages.'}
                    </DialogContentText>
                </DialogContent>
                <DialogActions sx={{ px: 2.5, py: 1.5 }}>
                    <Button onClick={() => setConfirmClearMode(null)} color="inherit">
                        Cancel
                    </Button>
                    <Button
                        variant="contained"
                        color="error"
                        onClick={() => {
                            if (confirmClearMode) onClearRetryQueue(confirmClearMode);
                            setConfirmClearMode(null);
                        }}
                    >
                        Confirm Clear
                    </Button>
                </DialogActions>
            </Dialog>
        </Paper>
    );
}
