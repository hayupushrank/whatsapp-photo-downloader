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
    IconButton,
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
import CheckIcon from '@mui/icons-material/Check';
import ClearAllIcon from '@mui/icons-material/ClearAll';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import DeleteSweepOutlinedIcon from '@mui/icons-material/DeleteSweepOutlined';
import DescriptionOutlinedIcon from '@mui/icons-material/DescriptionOutlined';
import DownloadOutlinedIcon from '@mui/icons-material/DownloadOutlined';
import KeyboardArrowDownIcon from '@mui/icons-material/KeyboardArrowDown';
import KeyboardArrowRightIcon from '@mui/icons-material/KeyboardArrowRight';
import ReplayIcon from '@mui/icons-material/Replay';
import SearchIcon from '@mui/icons-material/Search';
import TerminalIcon from '@mui/icons-material/Terminal';
import VerticalAlignBottomIcon from '@mui/icons-material/VerticalAlignBottom';
import WrapTextIcon from '@mui/icons-material/WrapText';
import { getLogDownloadUrl } from '../api';
import type { StreamHealth } from '../hooks/useWatcherStream';
import { useI18n } from '../i18n/I18nContext';
import type { TranslationKey } from '../i18n/translations';
import { MONO_FONT } from '../theme';
import { formatShortTime, formatTerminalTime } from '../utils/formatters';
import type { LogEntry, LogLevel, RetryItem } from '../types';

interface LogsAndRetryPanelProps {
    logs: LogEntry[];
    retryQueue: RetryItem[];
    isRetrying: boolean;
    streamHealth?: StreamHealth;
    onRetryOne: (id: string) => void;
    onDismissOne: (id: string) => void;
    onClearRetryQueue: (mode: 'all' | 'permanent') => void;
    onClearLogs: () => void;
    onOpenLogFile: () => void;
}

const TERM = {
    bg: '#0d1117',
    chromeBg: '#161b22',
    border: '#30363d',
    gutterBorder: '#21262d',
    gutterText: '#484f58',
    timeText: '#6e7681',
    moduleText: '#79c0ff',
    text: '#e6edf3',
    mutedText: '#8b949e',
    codeText: '#f0883e',
    hoverBg: 'rgba(110, 118, 129, 0.14)',
    warnBg: 'rgba(210, 153, 34, 0.08)',
    errorBg: 'rgba(248, 81, 73, 0.11)',
    info: '#58a6ff',
    success: '#3fb950',
    warn: '#d29922',
    error: '#f85149',
    debug: '#8b949e',
};

function getTerminalLevelStyle(level: LogLevel): { color: string; label: string; rowBg?: string } {
    switch (level) {
        case 'success':
            return { color: TERM.success, label: 'OK' };
        case 'warn':
            return { color: TERM.warn, label: 'WARN', rowBg: TERM.warnBg };
        case 'error':
            return { color: TERM.error, label: 'ERROR', rowBg: TERM.errorBg };
        case 'debug':
            return { color: TERM.debug, label: 'DEBUG' };
        default:
            return { color: TERM.info, label: 'INFO' };
    }
}

function formatTerminalLogLine(entry: LogEntry): string {
    const ts = formatTerminalTime(entry.timestamp);
    const lvl = entry.level.toUpperCase().padEnd(7, ' ');
    const mod = `[${entry.module || 'app'}]`;
    const codeSuffix = entry.code ? ` (${entry.code})` : '';
    return `${ts}  ${lvl}  ${mod}  ${entry.message}${codeSuffix}`;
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
    streamHealth = 'live',
    onRetryOne,
    onDismissOne,
    onClearRetryQueue,
    onClearLogs,
    onOpenLogFile,
}: LogsAndRetryPanelProps) {
    const { t } = useI18n();
    const [activeTab, setActiveTab] = useState<'activity' | 'errors'>('activity');
    const [logLevel, setLogLevel] = useState<'all' | LogLevel>('all');
    const [logModule, setLogModule] = useState<string>('all');
    const [logSearch, setLogSearch] = useState('');
    const [expandedLogId, setExpandedLogId] = useState<string | null>(null);
    const [autoScroll, setAutoScroll] = useState(true);
    const [wrapLines, setWrapLines] = useState(true);
    const [isAtBottom, setIsAtBottom] = useState(true);
    const [copiedAll, setCopiedAll] = useState(false);
    const [copiedLineId, setCopiedLineId] = useState<string | null>(null);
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
            setIsAtBottom(true);
        }
    }, [filteredLogs, autoScroll, activeTab]);

    const handleTerminalScroll = () => {
        const el = logContainerRef.current;
        if (!el) return;
        const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
        const nearBottom = distanceFromBottom <= 36;
        setIsAtBottom(nearBottom);
        if (!nearBottom && autoScroll) {
            setAutoScroll(false);
        }
    };

    const handleJumpToBottom = () => {
        const el = logContainerRef.current;
        if (el) {
            el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
        }
        setAutoScroll(true);
        setIsAtBottom(true);
    };

    const handleCopyAll = async () => {
        if (filteredLogs.length === 0) return;
        const text = filteredLogs.map((entry) => formatTerminalLogLine(entry)).join('\n');
        try {
            await navigator.clipboard.writeText(text);
            setCopiedAll(true);
            setTimeout(() => setCopiedAll(false), 1500);
        } catch {
            // Clipboard permission fallback
        }
    };

    const handleCopyLine = async (entry: LogEntry, e: React.MouseEvent) => {
        e.stopPropagation();
        let text = formatTerminalLogLine(entry);
        if (entry.meta || entry.requestId) {
            text += `\n${JSON.stringify(
                {
                    ...(entry.code ? { code: entry.code } : {}),
                    ...(entry.requestId ? { requestId: entry.requestId } : {}),
                    ...(entry.meta ? { meta: entry.meta } : {}),
                },
                null,
                2
            )}`;
        }
        try {
            await navigator.clipboard.writeText(text);
            setCopiedLineId(entry.id);
            setTimeout(() => setCopiedLineId((cur) => (cur === entry.id ? null : cur)), 1500);
        } catch {
            // Clipboard permission fallback
        }
    };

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

    const lineDigits = Math.max(3, String(filteredLogs.length).length);
    const gutterWidthPx = Math.max(40, lineDigits * 8 + 18);
    const isStreamLive = streamHealth === 'live';
    const isStreamOffline = streamHealth === 'offline';
    const streamBadgeLabel =
        streamHealth === 'live'
            ? 'LIVE'
            : streamHealth === 'polling'
              ? 'POLLING'
              : streamHealth === 'offline'
                ? 'OFFLINE'
                : 'CONNECTING';
    const streamBadgeColor = isStreamLive
        ? TERM.success
        : isStreamOffline
          ? TERM.error
          : TERM.warn;

    return (
        <Paper
            sx={{
                flex: 1,
                minHeight: { xs: '70vh', md: 0 },
                display: 'flex',
                flexDirection: 'column',
                overflow: 'hidden',
            }}
        >
            <Stack
                direction={{ xs: 'column', lg: 'row' }}
                justifyContent="space-between"
                alignItems={{ xs: 'stretch', lg: 'center' }}
                spacing={1}
                sx={{ px: 2, pt: 0.75, borderBottom: 1, borderColor: 'divider', flexShrink: 0 }}
            >
                <Tabs
                    value={activeTab}
                    onChange={(_e, val: 'activity' | 'errors') => setActiveTab(val)}
                >
                    <Tab value="activity" label={t('logs.tab.activity')} />
                    <Tab
                        value="errors"
                        label={
                            <Badge badgeContent={retryQueue.length} color="error" max={99} sx={{ pr: 1.5 }}>
                                <span>{t('logs.tab.errors')}</span>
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
                            placeholder={t('logs.searchPlaceholder')}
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
                            <InputLabel id="log-module-filter">{t('logs.moduleLabel')}</InputLabel>
                            <Select
                                labelId="log-module-filter"
                                label={t('logs.moduleLabel')}
                                value={logModule}
                                onChange={(e) => setLogModule(e.target.value)}
                            >
                                <MenuItem value="all">{t('logs.allModules')}</MenuItem>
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
                            label={<Typography variant="body2">{t('logs.autoScroll')}</Typography>}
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
                                {t('logs.openFile')}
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
                                    {t('logs.clear')}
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
                    sx={{ px: 2, py: 0.75, borderBottom: 1, borderColor: 'divider', flexShrink: 0 }}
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
                                label={`${t(`logs.level.${chip.value}` as TranslationKey)} (${count})`}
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
                    sx={{
                        flex: 1,
                        minHeight: 0,
                        display: 'flex',
                        flexDirection: 'column',
                        bgcolor: TERM.bg,
                        color: TERM.text,
                        position: 'relative',
                        overflow: 'hidden',
                    }}
                >
                    {/* Authentic Terminal Title / Status Bar */}
                    <Stack
                        direction="row"
                        alignItems="center"
                        justifyContent="space-between"
                        spacing={1}
                        sx={{
                            px: 1.5,
                            py: 0.65,
                            bgcolor: TERM.chromeBg,
                            borderBottom: `1px solid ${TERM.border}`,
                            flexShrink: 0,
                            userSelect: 'none',
                        }}
                    >
                        <Stack direction="row" alignItems="center" spacing={1} sx={{ minWidth: 0 }}>
                            <Stack direction="row" spacing={0.65} alignItems="center">
                                <Box sx={{ width: 10, height: 10, borderRadius: '50%', bgcolor: '#ff5f56' }} />
                                <Box sx={{ width: 10, height: 10, borderRadius: '50%', bgcolor: '#ffbd2e' }} />
                                <Box sx={{ width: 10, height: 10, borderRadius: '50%', bgcolor: '#27c93f' }} />
                            </Stack>
                            <TerminalIcon sx={{ fontSize: 15, color: TERM.mutedText, ml: 0.5 }} />
                            <Typography
                                variant="caption"
                                noWrap
                                sx={{
                                    fontFamily: MONO_FONT,
                                    fontSize: '0.73rem',
                                    color: TERM.text,
                                    fontWeight: 600,
                                }}
                            >
                                wa-drive-batcher — live log stream
                            </Typography>
                            <Box
                                component="span"
                                sx={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: 0.5,
                                    px: 0.75,
                                    py: 0.15,
                                    borderRadius: 1,
                                    fontFamily: MONO_FONT,
                                    fontSize: '0.65rem',
                                    fontWeight: 700,
                                    bgcolor: isStreamLive
                                        ? 'rgba(63, 185, 80, 0.14)'
                                        : isStreamOffline
                                          ? 'rgba(248, 81, 73, 0.16)'
                                          : 'rgba(210, 153, 34, 0.18)',
                                    color: streamBadgeColor,
                                    border: `1px solid ${
                                        isStreamLive
                                            ? 'rgba(63, 185, 80, 0.35)'
                                            : isStreamOffline
                                              ? 'rgba(248, 81, 73, 0.4)'
                                              : 'rgba(210, 153, 34, 0.4)'
                                    }`,
                                }}
                            >
                                <Box
                                    component="span"
                                    sx={{
                                        width: 6,
                                        height: 6,
                                        borderRadius: '50%',
                                        bgcolor: 'currentColor',
                                    }}
                                />
                                {streamBadgeLabel}
                            </Box>
                        </Stack>

                        <Stack direction="row" alignItems="center" spacing={0.75} sx={{ flexShrink: 0 }}>
                            <Typography
                                variant="caption"
                                sx={{
                                    fontFamily: MONO_FONT,
                                    fontSize: '0.7rem',
                                    color: TERM.mutedText,
                                    fontVariantNumeric: 'tabular-nums',
                                    display: { xs: 'none', sm: 'inline' },
                                }}
                            >
                                {filteredLogs.length === logs.length
                                    ? t('logs.term.lines', { count: logs.length })
                                    : t('logs.term.filteredLines', { shown: filteredLogs.length, total: logs.length })}
                            </Typography>

                            <Tooltip title={wrapLines ? 'Switch to single-line horizontal scroll' : 'Wrap long lines'}>
                                <Button
                                    size="small"
                                    onClick={() => setWrapLines((w) => !w)}
                                    startIcon={<WrapTextIcon sx={{ fontSize: '14px !important' }} />}
                                    sx={{
                                        minWidth: 0,
                                        px: 0.9,
                                        py: 0.2,
                                        fontSize: '0.7rem',
                                        fontFamily: MONO_FONT,
                                        textTransform: 'none',
                                        color: wrapLines ? TERM.info : TERM.mutedText,
                                        bgcolor: wrapLines ? 'rgba(88, 166, 255, 0.12)' : 'transparent',
                                        border: `1px solid ${wrapLines ? 'rgba(88, 166, 255, 0.35)' : TERM.border}`,
                                        '&:hover': { bgcolor: 'rgba(110, 118, 129, 0.2)' },
                                    }}
                                >
                                    {t('logs.term.wrap')}
                                </Button>
                            </Tooltip>

                            <Tooltip title="Copy all visible terminal output">
                                <span>
                                    <Button
                                        size="small"
                                        disabled={filteredLogs.length === 0}
                                        onClick={() => void handleCopyAll()}
                                        startIcon={
                                            copiedAll ? (
                                                <CheckIcon sx={{ fontSize: '14px !important' }} />
                                            ) : (
                                                <ContentCopyIcon sx={{ fontSize: '14px !important' }} />
                                            )
                                        }
                                        sx={{
                                            minWidth: 0,
                                            px: 0.9,
                                            py: 0.2,
                                            fontSize: '0.7rem',
                                            fontFamily: MONO_FONT,
                                            textTransform: 'none',
                                            color: copiedAll ? TERM.success : TERM.text,
                                            border: `1px solid ${copiedAll ? 'rgba(63, 185, 80, 0.45)' : TERM.border}`,
                                            '&:hover': { bgcolor: 'rgba(110, 118, 129, 0.2)' },
                                            '&.Mui-disabled': { color: TERM.gutterText, borderColor: TERM.gutterBorder },
                                        }}
                                    >
                                        {copiedAll ? t('logs.term.copied') : t('logs.term.copyAll')}
                                    </Button>
                                </span>
                            </Tooltip>

                            {!isAtBottom && filteredLogs.length > 0 && (
                                <Button
                                    size="small"
                                    onClick={handleJumpToBottom}
                                    startIcon={<VerticalAlignBottomIcon sx={{ fontSize: '14px !important' }} />}
                                    sx={{
                                        minWidth: 0,
                                        px: 0.9,
                                        py: 0.2,
                                        fontSize: '0.7rem',
                                        fontFamily: MONO_FONT,
                                        textTransform: 'none',
                                        color: TERM.bg,
                                        bgcolor: TERM.info,
                                        fontWeight: 700,
                                        '&:hover': { bgcolor: '#79c0ff' },
                                    }}
                                >
                                    {t('logs.term.bottom')}
                                </Button>
                            )}
                        </Stack>
                    </Stack>

                    {/* Scrollable Terminal Body */}
                    <Box
                        ref={logContainerRef}
                        onScroll={handleTerminalScroll}
                        sx={{
                            flex: 1,
                            minHeight: 0,
                            overflowY: 'auto',
                            overflowX: wrapLines ? 'hidden' : 'auto',
                            py: 1,
                            fontFamily: MONO_FONT,
                            fontSize: '0.8rem',
                            lineHeight: 1.55,
                            '&::-webkit-scrollbar': { width: 10, height: 10 },
                            '&::-webkit-scrollbar-track': { bgcolor: TERM.bg },
                            '&::-webkit-scrollbar-thumb': {
                                bgcolor: TERM.border,
                                borderRadius: 5,
                                border: `2px solid ${TERM.bg}`,
                                '&:hover': { bgcolor: '#484f58' },
                            },
                        }}
                    >
                        {filteredLogs.length === 0 ? (
                            <Box sx={{ px: 2.5, py: 4, color: TERM.mutedText }}>
                                <Box component="span" sx={{ color: TERM.success, mr: 1 }}>
                                    $
                                </Box>
                                {logs.length === 0
                                    ? 'Waiting for activity log output...'
                                    : 'No log entries match your active level, module, or search filter.'}
                            </Box>
                        ) : (
                            filteredLogs.map((entry, idx) => {
                                const hasDetails = Boolean(entry.meta || entry.code || entry.requestId);
                                const expanded = expandedLogId === entry.id;
                                const lvl = getTerminalLevelStyle(entry.level);
                                const lineNum = String(idx + 1).padStart(lineDigits, '0');
                                const isCopied = copiedLineId === entry.id;

                                return (
                                    <Box
                                        key={entry.id}
                                        sx={{
                                            bgcolor: lvl.rowBg || 'transparent',
                                            '&:hover': { bgcolor: TERM.hoverBg },
                                            '&:hover .term-copy-btn': { opacity: 1 },
                                        }}
                                    >
                                        <Box
                                            onClick={() => hasDetails && setExpandedLogId(expanded ? null : entry.id)}
                                            sx={{
                                                display: 'flex',
                                                alignItems: 'flex-start',
                                                pr: 1.5,
                                                py: 0.25,
                                                cursor: hasDetails ? 'pointer' : 'text',
                                                minWidth: wrapLines ? 0 : 'max-content',
                                            }}
                                        >
                                            {/* Line Number Gutter */}
                                            <Box
                                                component="span"
                                                sx={{
                                                    width: gutterWidthPx,
                                                    flexShrink: 0,
                                                    pr: 1.25,
                                                    mr: 1.25,
                                                    textAlign: 'right',
                                                    color: TERM.gutterText,
                                                    borderRight: `1px solid ${TERM.gutterBorder}`,
                                                    fontVariantNumeric: 'tabular-nums',
                                                    userSelect: 'none',
                                                    fontSize: '0.73rem',
                                                }}
                                            >
                                                {lineNum}
                                            </Box>

                                            {/* Timestamp (24h HH:mm:ss, never wraps) */}
                                            <Box
                                                component="span"
                                                sx={{
                                                    color: TERM.timeText,
                                                    fontVariantNumeric: 'tabular-nums',
                                                    whiteSpace: 'nowrap',
                                                    flexShrink: 0,
                                                    mr: 1.25,
                                                }}
                                            >
                                                {formatTerminalTime(entry.timestamp)}
                                            </Box>

                                            {/* ANSI Level Tag */}
                                            <Box
                                                component="span"
                                                sx={{
                                                    width: 48,
                                                    flexShrink: 0,
                                                    color: lvl.color,
                                                    fontWeight: 700,
                                                    fontSize: '0.74rem',
                                                    whiteSpace: 'nowrap',
                                                    mr: 1,
                                                }}
                                            >
                                                {lvl.label}
                                            </Box>

                                            {/* Module Tag */}
                                            <Box
                                                component="span"
                                                sx={{
                                                    color: TERM.moduleText,
                                                    fontSize: '0.76rem',
                                                    whiteSpace: 'nowrap',
                                                    flexShrink: 0,
                                                    mr: 1.25,
                                                }}
                                            >
                                                [{entry.module || 'app'}]
                                            </Box>

                                            {/* Log Message */}
                                            <Box
                                                component="span"
                                                sx={{
                                                    flex: 1,
                                                    minWidth: 0,
                                                    color: TERM.text,
                                                    whiteSpace: wrapLines ? 'pre-wrap' : 'pre',
                                                    wordBreak: wrapLines ? 'break-word' : 'normal',
                                                }}
                                            >
                                                {entry.message}
                                                {entry.code && (
                                                    <Box
                                                        component="span"
                                                        sx={{
                                                            ml: 0.75,
                                                            px: 0.6,
                                                            py: 0.05,
                                                            borderRadius: 0.75,
                                                            bgcolor: 'rgba(240, 136, 62, 0.14)',
                                                            color: TERM.codeText,
                                                            fontSize: '0.72rem',
                                                        }}
                                                    >
                                                        {entry.code}
                                                    </Box>
                                                )}
                                                {hasDetails && (
                                                    <Box
                                                        component="span"
                                                        sx={{
                                                            display: 'inline-flex',
                                                            verticalAlign: 'middle',
                                                            ml: 0.5,
                                                            color: TERM.mutedText,
                                                        }}
                                                    >
                                                        {expanded ? (
                                                            <KeyboardArrowDownIcon sx={{ fontSize: 15 }} />
                                                        ) : (
                                                            <KeyboardArrowRightIcon sx={{ fontSize: 15 }} />
                                                        )}
                                                    </Box>
                                                )}
                                            </Box>

                                            {/* Inline Copy Line Action */}
                                            <Tooltip title={isCopied ? 'Copied!' : 'Copy line'}>
                                                <IconButton
                                                    className="term-copy-btn"
                                                    size="small"
                                                    onClick={(e) => void handleCopyLine(entry, e)}
                                                    sx={{
                                                        opacity: isCopied ? 1 : 0,
                                                        transition: 'opacity 120ms ease',
                                                        ml: 0.75,
                                                        p: 0.25,
                                                        flexShrink: 0,
                                                        color: isCopied ? TERM.success : TERM.mutedText,
                                                        '&:hover': { color: TERM.text, bgcolor: 'rgba(255,255,255,0.08)' },
                                                    }}
                                                >
                                                    {isCopied ? (
                                                        <CheckIcon sx={{ fontSize: 13 }} />
                                                    ) : (
                                                        <ContentCopyIcon sx={{ fontSize: 13 }} />
                                                    )}
                                                </IconButton>
                                            </Tooltip>
                                        </Box>

                                        {hasDetails && (
                                            <Collapse in={expanded} unmountOnExit>
                                                <Box
                                                    component="pre"
                                                    sx={{
                                                        m: 0,
                                                        ml: `${gutterWidthPx + 12}px`,
                                                        mr: 2,
                                                        mb: 0.75,
                                                        mt: 0.25,
                                                        p: 1,
                                                        borderRadius: 1,
                                                        bgcolor: TERM.chromeBg,
                                                        border: `1px solid ${TERM.border}`,
                                                        color: '#c9d1d9',
                                                        fontSize: '0.74rem',
                                                        fontFamily: MONO_FONT,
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

                        {/* Live Terminal Prompt Footer */}
                        <Box
                            sx={{
                                display: 'flex',
                                alignItems: 'center',
                                pt: 0.75,
                                pb: 0.5,
                                color: TERM.mutedText,
                                userSelect: 'none',
                                fontSize: '0.75rem',
                            }}
                        >
                            <Box
                                component="span"
                                sx={{
                                    width: gutterWidthPx,
                                    flexShrink: 0,
                                    pr: 1.25,
                                    mr: 1.25,
                                    textAlign: 'right',
                                    color: TERM.success,
                                    borderRight: `1px solid ${TERM.gutterBorder}`,
                                    fontWeight: 700,
                                }}
                            >
                                $
                            </Box>
                            <Box component="span" sx={{ color: TERM.gutterText }}>
                                {isStreamLive
                                    ? t('logs.term.listening')
                                    : isStreamOffline
                                      ? t('logs.term.offline')
                                      : t('logs.term.connecting')}
                            </Box>
                            <Box
                                component="span"
                                sx={{
                                    display: 'inline-block',
                                    width: 7,
                                    height: 13,
                                    ml: 0.75,
                                    bgcolor: streamBadgeColor,
                                    '@keyframes termBlink': {
                                        '0%, 49%': { opacity: 1 },
                                        '50%, 100%': { opacity: 0 },
                                    },
                                    animation: 'termBlink 1.1s steps(1, end) infinite',
                                }}
                            />
                        </Box>
                    </Box>
                </Box>
            ) : (
                <Box sx={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
                    <TableContainer sx={{ flex: 1, minHeight: 0, overflow: 'auto' }}>
                        <Table stickyHeader size="small">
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
                        sx={{ flexShrink: 0, borderTop: 1, borderColor: 'divider' }}
                        count={retryTable.getFilteredRowModel().rows.length}
                        page={retryPagination.pageIndex}
                        rowsPerPage={retryPagination.pageSize}
                        rowsPerPageOptions={[10, 25, 50]}
                        onPageChange={(_e, p) => setRetryPagination((prev) => ({ ...prev, pageIndex: p }))}
                        onRowsPerPageChange={(e) =>
                            setRetryPagination({ pageIndex: 0, pageSize: parseInt(e.target.value, 10) })
                        }
                    />
                </Box>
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
