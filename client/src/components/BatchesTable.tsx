import { Fragment, useEffect, useMemo, useState } from 'react';
import {
    createColumnHelper,
    flexRender,
    getCoreRowModel,
    getExpandedRowModel,
    getFilteredRowModel,
    getPaginationRowModel,
    getSortedRowModel,
    useReactTable,
    type ExpandedState,
    type SortingState,
} from '@tanstack/react-table';
import {
    Alert,
    Box,
    Button,
    Card,
    CardActionArea,
    CardContent,
    CardMedia,
    Chip,
    CircularProgress,
    Collapse,
    Dialog,
    DialogActions,
    DialogContent,
    DialogContentText,
    DialogTitle,
    FormControl,
    Grid,
    IconButton,
    InputAdornment,
    InputLabel,
    MenuItem,
    Paper,
    Select,
    Stack,
    Table,
    TableBody,
    TableCell,
    TableContainer,
    TableHead,
    TablePagination,
    TableRow,
    TableSortLabel,
    TextField,
    Tooltip,
    Typography,
} from '@mui/material';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import FactCheckOutlinedIcon from '@mui/icons-material/FactCheckOutlined';
import FolderOpenIcon from '@mui/icons-material/FolderOpen';
import KeyboardArrowDownIcon from '@mui/icons-material/KeyboardArrowDown';
import KeyboardArrowRightIcon from '@mui/icons-material/KeyboardArrowRight';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import PlayArrowIcon from '@mui/icons-material/PlayArrow';
import SearchIcon from '@mui/icons-material/Search';
import SettingsOutlinedIcon from '@mui/icons-material/SettingsOutlined';
import SyncIcon from '@mui/icons-material/Sync';
import TableViewIcon from '@mui/icons-material/TableView';
import VerifiedOutlinedIcon from '@mui/icons-material/VerifiedOutlined';
import WarningAmberIcon from '@mui/icons-material/WarningAmber';
import { fetchBatchDetail, getBatchPhotoUrl } from '../api';
import { getSopCategoryShortLabel } from '../constants/defaults';
import { useI18n } from '../i18n/I18nContext';
import { MONO_FONT } from '../theme';
import { formatDateRange } from '../utils/formatters';
import { getBatchStatusChip, getValidationStatusChip } from '../utils/statusBadges';
import type { BatchDetail, BatchSummary, PhotoEntry } from '../types';
import { SopChecklistBanner } from './SopChecklistBanner';

interface BatchesTableProps {
    batches: BatchSummary[];
    onOpenBatchFolder: (batch: BatchSummary) => void;
    onSyncDisk: () => Promise<void> | void;
    onDeleteBatch: (batch: BatchSummary, deleteFiles: boolean) => Promise<void> | void;
    onOpenSheetsExport: (options: { batch: BatchSummary | null; filteredBatchIds: string[] }) => void;
    onOpenCaptionDownload?: () => void;
    onValidateBatch: (batch: BatchSummary) => void;
    onInspectPhoto?: (target: { batchId: string; filename: string }) => void;
    onStartWatcher?: () => void;
    onOpenSettings?: () => void;
    validating?: boolean;
    syncingDisk?: boolean;
    initialGroupFilter?: string;
    initialSearch?: string;
    filterNonce?: number;
}

interface BatchPhotosExpandPanelProps {
    batch: BatchSummary;
    onInspectPhoto?: (target: { batchId: string; filename: string }) => void;
}

function BatchPhotosExpandPanel({ batch, onInspectPhoto }: BatchPhotosExpandPanelProps) {
    const [detail, setDetail] = useState<BatchDetail | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        let cancelled = false;
        setLoading(true);
        setError(null);
        fetchBatchDetail(batch.batchId)
            .then((data) => {
                if (!cancelled) setDetail(data);
            })
            .catch((err: unknown) => {
                if (!cancelled) {
                    setError(err instanceof Error ? err.message : 'Failed to load batch photos');
                }
            })
            .finally(() => {
                if (!cancelled) setLoading(false);
            });
        return () => {
            cancelled = true;
        };
    }, [batch.batchId, batch.photoCount]);

    if (loading && !detail) {
        return (
            <Stack direction="row" spacing={1.5} alignItems="center" sx={{ py: 2, px: 2 }}>
                <CircularProgress size={18} />
                <Typography variant="body2" color="text.secondary">
                    Loading saved photos in {batch.folderName}…
                </Typography>
            </Stack>
        );
    }

    if (error) {
        return (
            <Box sx={{ p: 2 }}>
                <Alert severity="error">{error}</Alert>
            </Box>
        );
    }

    const photos = detail?.photos ?? [];
    if (photos.length === 0) {
        return (
            <Typography variant="body2" color="text.secondary" sx={{ p: 2 }}>
                No photos recorded in this batch yet.
            </Typography>
        );
    }

    return (
        <Box sx={{ p: 2, bgcolor: 'action.hover' }}>
            <SopChecklistBanner checklist={detail?.sopChecklist} />
            <Typography variant="subtitle2" sx={{ mb: 1.5 }} color="text.secondary">
                Saved Photos ({photos.length}) &middot; Click any photo to open in Inspect &amp; Validate
            </Typography>
            <Grid container spacing={1.5}>
                {photos.map((photo: PhotoEntry, idx: number) => {
                    const imgUrl = getBatchPhotoUrl(batch.batchId, photo.filename, { thumb: true });
                    const valChip = getValidationStatusChip(photo.validationStatus);
                    const sopLabel = getSopCategoryShortLabel(photo.sopCategory);
                    const hasDocWarn = Boolean(photo.docAudit?.issues && photo.docAudit.issues.length > 0);
                    return (
                        <Grid key={`${photo.filename}-${idx}`} size={{ xs: 6, sm: 4, md: 3, lg: 2 }}>
                            <Card variant="outlined" sx={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
                                <CardActionArea
                                    onClick={() =>
                                        onInspectPhoto?.({ batchId: batch.batchId, filename: photo.filename })
                                    }
                                    sx={{ flexGrow: 1, display: 'flex', flexDirection: 'column', alignItems: 'stretch' }}
                                >
                                    <CardMedia
                                        component="img"
                                        height="130"
                                        image={imgUrl}
                                        alt={photo.filename}
                                        loading="lazy"
                                        sx={{ objectFit: 'cover', bgcolor: 'background.default' }}
                                    />
                                    <CardContent sx={{ p: 1, '&:last-child': { pb: 1 } }}>
                                        <Stack direction="row" spacing={0.5} alignItems="center" flexWrap="wrap" useFlexGap>
                                            <Typography
                                                variant="caption"
                                                noWrap
                                                title={photo.filename}
                                                sx={{ fontFamily: MONO_FONT, fontWeight: 600, maxWidth: '100%' }}
                                            >
                                                {photo.filename}
                                            </Typography>
                                            {photo.validationStatus && photo.validationStatus !== 'pending' && (
                                                <Chip
                                                    label={valChip.label}
                                                    size="small"
                                                    color={valChip.color}
                                                    sx={{ height: 18, fontSize: '0.62rem', fontWeight: 700 }}
                                                />
                                            )}
                                            {photo.isDuplicate && (
                                                <Tooltip
                                                    title={
                                                        photo.duplicateOf
                                                            ? `Duplicate of ${photo.duplicateOf}`
                                                            : 'Duplicate image'
                                                    }
                                                >
                                                    <Chip
                                                        label="dup_"
                                                        size="small"
                                                        color="warning"
                                                        sx={{ height: 18, fontSize: '0.62rem', fontWeight: 700 }}
                                                    />
                                                </Tooltip>
                                            )}
                                            {sopLabel && (
                                                <Chip
                                                    label={sopLabel}
                                                    size="small"
                                                    color={photo.sopCategory === 'non_sop' ? 'error' : 'info'}
                                                    variant="outlined"
                                                    sx={{ height: 18, fontSize: '0.62rem', fontWeight: 600 }}
                                                />
                                            )}
                                            {hasDocWarn && (
                                                <Tooltip title={photo.docAudit?.issues.join(' • ') || 'Document 1 warning'}>
                                                    <Chip
                                                        icon={<WarningAmberIcon sx={{ fontSize: '0.72rem !important' }} />}
                                                        label="Doc-1"
                                                        size="small"
                                                        color="warning"
                                                        sx={{ height: 18, fontSize: '0.62rem', fontWeight: 700 }}
                                                    />
                                                </Tooltip>
                                            )}
                                            {photo.sheetExportedAt && (
                                                <Tooltip title={`Exported to Google Sheets at ${photo.sheetExportedAt}`}>
                                                    <Chip
                                                        label="Sheet"
                                                        size="small"
                                                        color="success"
                                                        variant="outlined"
                                                        sx={{ height: 18, fontSize: '0.62rem', fontWeight: 600 }}
                                                    />
                                                </Tooltip>
                                            )}
                                        </Stack>
                                        {photo.caption && (
                                            <Typography
                                                variant="caption"
                                                color="text.secondary"
                                                sx={{
                                                    display: '-webkit-box',
                                                    WebkitLineClamp: 2,
                                                    WebkitBoxOrient: 'vertical',
                                                    overflow: 'hidden',
                                                    mt: 0.5,
                                                    lineHeight: 1.3,
                                                }}
                                            >
                                                {photo.caption}
                                            </Typography>
                                        )}
                                    </CardContent>
                                </CardActionArea>
                                {(onInspectPhoto || photo.driveUrl) && (
                                    <Stack direction="row" spacing={0.5} sx={{ px: 1, pb: 0.75, pt: 0.25 }} alignItems="center">
                                        {onInspectPhoto && (
                                            <Button
                                                size="small"
                                                fullWidth
                                                variant="outlined"
                                                startIcon={<FactCheckOutlinedIcon sx={{ fontSize: '0.88rem !important' }} />}
                                                onClick={() =>
                                                    onInspectPhoto({ batchId: batch.batchId, filename: photo.filename })
                                                }
                                                sx={{ fontSize: '0.68rem', py: 0.2 }}
                                            >
                                                Inspect
                                            </Button>
                                        )}
                                        {photo.driveUrl && (
                                            <Tooltip title="Open in Google Drive">
                                                <IconButton
                                                    size="small"
                                                    color="info"
                                                    component="a"
                                                    href={photo.driveUrl}
                                                    target="_blank"
                                                    rel="noopener noreferrer"
                                                >
                                                    <OpenInNewIcon sx={{ fontSize: '0.9rem' }} />
                                                </IconButton>
                                            </Tooltip>
                                        )}
                                    </Stack>
                                )}
                            </Card>
                        </Grid>
                    );
                })}
            </Grid>
        </Box>
    );
}

const columnHelper = createColumnHelper<BatchSummary>();

export function BatchesTable({
    batches,
    onOpenBatchFolder,
    onSyncDisk,
    onDeleteBatch,
    onOpenSheetsExport,
    onOpenCaptionDownload,
    onValidateBatch,
    onInspectPhoto,
    onStartWatcher,
    onOpenSettings,
    validating = false,
    syncingDisk = false,
    initialGroupFilter,
    initialSearch,
    filterNonce = 0,
}: BatchesTableProps) {
    const { t } = useI18n();
    const [sorting, setSorting] = useState<SortingState>([
        { id: 'lastTimestamp', desc: true },
    ]);
    const [globalFilter, setGlobalFilter] = useState(initialSearch || '');
    const [statusFilter, setStatusFilter] = useState<string>('all');
    const [groupFilter, setGroupFilter] = useState<string>(initialGroupFilter || 'all');
    const [expanded, setExpanded] = useState<ExpandedState>({});
    const [pagination, setPagination] = useState({ pageIndex: 0, pageSize: 10 });

    useEffect(() => {
        if (filterNonce > 0) {
            setGroupFilter(initialGroupFilter || 'all');
            setGlobalFilter(initialSearch || '');
            setPagination((p) => ({ ...p, pageIndex: 0 }));
        }
    }, [filterNonce, initialGroupFilter, initialSearch]);

    const [deleteTarget, setDeleteTarget] = useState<BatchSummary | null>(null);
    const [deleting, setDeleting] = useState(false);

    const handleConfirmDelete = async (deleteFiles: boolean) => {
        if (!deleteTarget || deleting) return;
        setDeleting(true);
        try {
            await onDeleteBatch(deleteTarget, deleteFiles);
            setDeleteTarget(null);
        } finally {
            setDeleting(false);
        }
    };

    const availableGroups = useMemo(() => {
        const set = new Set<string>();
        for (const b of batches) {
            if (b.groupName && b.groupName.trim()) {
                set.add(b.groupName.trim());
            }
        }
        return Array.from(set).sort((a, b) => a.localeCompare(b));
    }, [batches]);

    const filteredData = useMemo(() => {
        return batches.filter((b) => {
            if (statusFilter !== 'all' && b.status !== statusFilter) return false;
            if (groupFilter !== 'all' && (b.groupName || '') !== groupFilter) return false;
            return true;
        });
    }, [batches, statusFilter, groupFilter]);

    const columns = useMemo(
        () => [
            columnHelper.display({
                id: 'expand',
                header: () => null,
                cell: ({ row }) => (
                    <IconButton
                        size="small"
                        onClick={row.getToggleExpandedHandler()}
                        aria-label={row.getIsExpanded() ? 'Collapse batch photos' : 'Expand batch photos'}
                    >
                        {row.getIsExpanded() ? (
                            <KeyboardArrowDownIcon fontSize="small" />
                        ) : (
                            <KeyboardArrowRightIcon fontSize="small" />
                        )}
                    </IconButton>
                ),
            }),
            columnHelper.accessor('folderName', {
                header: t('batches.col.folder'),
                cell: (info) => (
                    <Typography
                        variant="body2"
                        sx={{ fontFamily: MONO_FONT, fontSize: '0.8rem', fontWeight: 500, wordBreak: 'break-word' }}
                    >
                        {info.getValue()}
                    </Typography>
                ),
            }),
            columnHelper.accessor((row) => row.groupName || '—', {
                id: 'groupName',
                header: t('batches.col.group'),
                cell: (info) =>
                    info.getValue() === '—' ? (
                        <Typography variant="body2" color="text.secondary">
                            —
                        </Typography>
                    ) : (
                        <Chip
                            size="small"
                            label={info.getValue()}
                            variant="outlined"
                            sx={{ maxWidth: 180 }}
                        />
                    ),
            }),
            columnHelper.accessor('sender', {
                header: t('batches.col.sender'),
                cell: (info) => <Typography variant="body2">{info.getValue()}</Typography>,
            }),
            columnHelper.accessor('photoCount', {
                header: t('batches.col.photos'),
                cell: ({ row }) => {
                    const total = row.original.photoCount;
                    const val = row.original.validatedCount || 0;
                    return (
                        <Stack direction="row" spacing={0.75} justifyContent="flex-end" alignItems="center">
                            <Typography variant="body2" fontWeight={700} sx={{ fontVariantNumeric: 'tabular-nums' }}>
                                {total}
                            </Typography>
                            {val > 0 && (
                                <Tooltip title={`${val}/${total} validated`}>
                                    <Chip
                                        size="small"
                                        color={val >= total ? 'success' : 'info'}
                                        variant="outlined"
                                        label={`${val}/${total}`}
                                        sx={{ height: 18, fontSize: '0.65rem', fontWeight: 600 }}
                                    />
                                </Tooltip>
                            )}
                        </Stack>
                    );
                },
            }),
            columnHelper.accessor('lastTimestamp', {
                header: t('batches.col.dateRange'),
                cell: ({ row }) => (
                    <Typography
                        variant="body2"
                        color="text.secondary"
                        sx={{ whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}
                    >
                        {formatDateRange(row.original.firstTimestamp, row.original.lastTimestamp)}
                    </Typography>
                ),
            }),
            columnHelper.accessor('status', {
                header: t('batches.col.status'),
                cell: (info) => (
                    <Chip
                        label={info.getValue()}
                        color={getBatchStatusChip(info.getValue()).color}
                        size="small"
                        sx={{ fontWeight: 700, fontSize: '0.72rem' }}
                    />
                ),
            }),
            columnHelper.display({
                id: 'actions',
                header: t('batches.col.actions'),
                cell: ({ row }) => (
                    <Stack direction="row" spacing={0.25} justifyContent="flex-end" alignItems="center">
                        <Tooltip title={`Open ${row.original.folderName}`}>
                            <IconButton
                                size="small"
                                color="primary"
                                onClick={() => onOpenBatchFolder(row.original)}
                            >
                                <FolderOpenIcon fontSize="small" />
                            </IconButton>
                        </Tooltip>
                        <Tooltip title={`Validate photos in ${row.original.folderName} (OCR GPS -> KDKMP folder)`}>
                            <span>
                                <IconButton
                                    size="small"
                                    color="info"
                                    disabled={validating || row.original.status === 'Saving'}
                                    onClick={() => onValidateBatch(row.original)}
                                    aria-label={`Validate ${row.original.folderName}`}
                                >
                                    <VerifiedOutlinedIcon fontSize="small" />
                                </IconButton>
                            </span>
                        </Tooltip>
                        <Tooltip title={`Export ${row.original.folderName} to Google Sheets`}>
                            <IconButton
                                size="small"
                                color="success"
                                onClick={() =>
                                    onOpenSheetsExport({
                                        batch: row.original,
                                        filteredBatchIds: [row.original.batchId],
                                    })
                                }
                                aria-label={`Export ${row.original.folderName} to Google Sheets`}
                            >
                                <TableViewIcon fontSize="small" />
                            </IconButton>
                        </Tooltip>
                        <Tooltip
                            title={
                                row.original.status === 'Saving'
                                    ? 'Wait for batch to finish saving'
                                    : `Delete ${row.original.folderName}`
                            }
                        >
                            <span>
                                <IconButton
                                    size="small"
                                    color="error"
                                    disabled={row.original.status === 'Saving'}
                                    onClick={() => setDeleteTarget(row.original)}
                                    aria-label={`Delete ${row.original.folderName}`}
                                >
                                    <DeleteOutlineIcon fontSize="small" />
                                </IconButton>
                            </span>
                        </Tooltip>
                    </Stack>
                ),
            }),
        ],
        [onOpenBatchFolder, onOpenSheetsExport, onValidateBatch, t, validating]
    );

    const table = useReactTable({
        data: filteredData,
        columns,
        state: {
            sorting,
            globalFilter,
            expanded,
            pagination,
        },
        getRowId: (row) => row.batchId,
        onSortingChange: setSorting,
        onGlobalFilterChange: setGlobalFilter,
        onExpandedChange: setExpanded,
        onPaginationChange: setPagination,
        globalFilterFn: (row, _columnId, filterValue) => {
            const q = String(filterValue || '').trim().toLowerCase();
            if (!q) return true;
            return (
                row.original.folderName.toLowerCase().includes(q) ||
                row.original.sender.toLowerCase().includes(q) ||
                String(row.original.groupName || '').toLowerCase().includes(q) ||
                String(row.original.anchorKey || '').toLowerCase().includes(q)
            );
        },
        getCoreRowModel: getCoreRowModel(),
        getSortedRowModel: getSortedRowModel(),
        getFilteredRowModel: getFilteredRowModel(),
        getPaginationRowModel: getPaginationRowModel(),
        getExpandedRowModel: getExpandedRowModel(),
    });

    return (
        <Paper sx={{ overflow: 'hidden' }}>
            {/* Table Toolbar */}
            <Stack
                direction={{ xs: 'column', sm: 'row' }}
                justifyContent="space-between"
                alignItems={{ xs: 'stretch', sm: 'center' }}
                spacing={1.5}
                sx={{ p: 2, borderBottom: 1, borderColor: 'divider' }}
            >
                <Box>
                    <Typography variant="h6" fontWeight={700} fontSize="1.05rem">
                        {t('batches.title')}
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                        {t('batches.subtitle')}
                    </Typography>
                </Box>

                <Stack direction="row" spacing={1.25} alignItems="center" flexWrap="wrap" useFlexGap>
                    <TextField
                        size="small"
                        placeholder={t('batches.searchPlaceholder')}
                        value={globalFilter}
                        onChange={(e) => {
                            setGlobalFilter(e.target.value);
                            setPagination((p) => ({ ...p, pageIndex: 0 }));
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
                        sx={{ minWidth: 230 }}
                    />

                    <FormControl size="small" sx={{ minWidth: 165 }}>
                        <InputLabel id="batch-group-filter-label">{t('batches.col.group')}</InputLabel>
                        <Select
                            labelId="batch-group-filter-label"
                            label={t('batches.col.group')}
                            value={groupFilter}
                            onChange={(e) => {
                                setGroupFilter(e.target.value);
                                setPagination((p) => ({ ...p, pageIndex: 0 }));
                            }}
                        >
                            <MenuItem value="all">{t('batches.allGroups')}</MenuItem>
                            {availableGroups.map((g) => (
                                <MenuItem key={g} value={g}>
                                    {g}
                                </MenuItem>
                            ))}
                        </Select>
                    </FormControl>

                    <FormControl size="small" sx={{ minWidth: 150 }}>
                        <InputLabel id="batch-status-filter-label">Status</InputLabel>
                        <Select
                            labelId="batch-status-filter-label"
                            label="Status"
                            value={statusFilter}
                            onChange={(e) => {
                                setStatusFilter(e.target.value);
                                setPagination((p) => ({ ...p, pageIndex: 0 }));
                            }}
                        >
                            <MenuItem value="all">All statuses</MenuItem>
                            <MenuItem value="Queued">Queued</MenuItem>
                            <MenuItem value="Saving">Saving</MenuItem>
                            <MenuItem value="Done">Done</MenuItem>
                            <MenuItem value="Partial/Error">Partial/Error</MenuItem>
                        </Select>
                    </FormControl>

                    {onOpenCaptionDownload && (
                        <Tooltip title="Download only WhatsApp photos matching a caption">
                            <Button
                                size="small"
                                variant="outlined"
                                startIcon={<SearchIcon fontSize="small" />}
                                onClick={onOpenCaptionDownload}
                                sx={{ whiteSpace: 'nowrap' }}
                            >
                                By Caption
                            </Button>
                        </Tooltip>
                    )}

                    <Tooltip title="Export photo paths and/or Google Drive URLs to Google Sheets">
                        <span>
                            <Button
                                size="small"
                                variant="outlined"
                                color="success"
                                startIcon={<TableViewIcon fontSize="small" />}
                                disabled={batches.length === 0}
                                onClick={() =>
                                    onOpenSheetsExport({
                                        batch: null,
                                        filteredBatchIds: table
                                            .getFilteredRowModel()
                                            .rows.map((r) => r.original.batchId),
                                    })
                                }
                                sx={{ whiteSpace: 'nowrap', height: 40 }}
                            >
                                {t('batches.exportSheets')}
                            </Button>
                        </span>
                    </Tooltip>

                    <Tooltip title="Scan disk now and remove deleted folders or missing photos from the list">
                        <span>
                            <Button
                                size="small"
                                variant="outlined"
                                startIcon={
                                    syncingDisk ? (
                                        <CircularProgress size={14} color="inherit" />
                                    ) : (
                                        <SyncIcon fontSize="small" />
                                    )
                                }
                                disabled={syncingDisk}
                                onClick={() => void onSyncDisk()}
                                sx={{ whiteSpace: 'nowrap', height: 40 }}
                            >
                                {syncingDisk ? t('batches.syncing') : t('batches.syncDisk')}
                            </Button>
                        </span>
                    </Tooltip>
                </Stack>
            </Stack>

            {/* MUI Table powered by TanStack Table */}
            <TableContainer>
                <Table size="small">
                    <TableHead>
                        {table.getHeaderGroups().map((headerGroup) => (
                            <TableRow key={headerGroup.id}>
                                {headerGroup.headers.map((header) => {
                                    const canSort = header.column.getCanSort();
                                    const sorted = header.column.getIsSorted();
                                    const isNumeric = header.id === 'photoCount';
                                    const isAction = header.id === 'actions' || header.id === 'expand';
                                    return (
                                        <TableCell
                                            key={header.id}
                                            align={isNumeric || header.id === 'actions' ? 'right' : 'left'}
                                            sx={header.id === 'expand' ? { width: 44, px: 1 } : undefined}
                                        >
                                            {header.isPlaceholder ? null : canSort && !isAction ? (
                                                <TableSortLabel
                                                    active={Boolean(sorted)}
                                                    direction={sorted === 'asc' ? 'asc' : 'desc'}
                                                    onClick={header.column.getToggleSortingHandler()}
                                                >
                                                    {flexRender(header.column.columnDef.header, header.getContext())}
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
                        {table.getRowModel().rows.length === 0 ? (
                            <TableRow>
                                <TableCell colSpan={columns.length} align="center" sx={{ py: 5 }}>
                                    <Stack spacing={1.25} alignItems="center">
                                        <Typography variant="body2" color="text.secondary">
                                            {batches.length === 0
                                                ? 'No downloaded batch folders yet. Start the watcher to scan and save photos from your WhatsApp groups.'
                                                : 'No batch folders match your search or status filter.'}
                                        </Typography>
                                        {batches.length === 0 && (onStartWatcher || onOpenSettings) && (
                                            <Stack direction="row" spacing={1}>
                                                {onStartWatcher && (
                                                    <Button
                                                        size="small"
                                                        variant="contained"
                                                        startIcon={<PlayArrowIcon />}
                                                        onClick={onStartWatcher}
                                                    >
                                                        Start Watcher
                                                    </Button>
                                                )}
                                                {onOpenSettings && (
                                                    <Button
                                                        size="small"
                                                        variant="outlined"
                                                        startIcon={<SettingsOutlinedIcon />}
                                                        onClick={onOpenSettings}
                                                    >
                                                        Configure Groups
                                                    </Button>
                                                )}
                                            </Stack>
                                        )}
                                    </Stack>
                                </TableCell>
                            </TableRow>
                        ) : (
                            table.getRowModel().rows.map((row) => (
                                <Fragment key={row.id}>
                                    <TableRow hover>
                                        {row.getVisibleCells().map((cell) => {
                                            const alignRight =
                                                cell.column.id === 'photoCount' || cell.column.id === 'actions';
                                            return (
                                                <TableCell
                                                    key={cell.id}
                                                    align={alignRight ? 'right' : 'left'}
                                                    sx={cell.column.id === 'expand' ? { px: 1 } : undefined}
                                                >
                                                    {flexRender(cell.column.columnDef.cell, cell.getContext())}
                                                </TableCell>
                                            );
                                        })}
                                    </TableRow>
                                    <TableRow>
                                        <TableCell colSpan={columns.length} sx={{ p: 0, borderBottom: row.getIsExpanded() ? undefined : 0 }}>
                                            <Collapse in={row.getIsExpanded()} timeout="auto" unmountOnExit>
                                                <BatchPhotosExpandPanel
                                                    batch={row.original}
                                                    onInspectPhoto={onInspectPhoto}
                                                />
                                            </Collapse>
                                        </TableCell>
                                    </TableRow>
                                </Fragment>
                            ))
                        )}
                    </TableBody>
                </Table>
            </TableContainer>

            <TablePagination
                component="div"
                count={table.getFilteredRowModel().rows.length}
                page={pagination.pageIndex}
                rowsPerPage={pagination.pageSize}
                rowsPerPageOptions={[10, 25, 50]}
                onPageChange={(_e, newPage) => setPagination((p) => ({ ...p, pageIndex: newPage }))}
                onRowsPerPageChange={(e) =>
                    setPagination({ pageIndex: 0, pageSize: parseInt(e.target.value, 10) })
                }
            />

            {/* Delete Batch Confirmation Dialog */}
            <Dialog
                open={Boolean(deleteTarget)}
                onClose={() => {
                    if (!deleting) setDeleteTarget(null);
                }}
                maxWidth="sm"
                fullWidth
            >
                {deleteTarget && (
                    <>
                        <DialogTitle>Remove Batch Folder?</DialogTitle>
                        <DialogContent>
                            <DialogContentText component="div">
                                <Stack spacing={1.25}>
                                    <Typography variant="body2">
                                        Choose how to remove{' '}
                                        <code style={{ fontFamily: MONO_FONT, fontWeight: 600 }}>
                                            {deleteTarget.folderName}
                                        </code>{' '}
                                        ({deleteTarget.photoCount}{' '}
                                        {deleteTarget.photoCount === 1 ? 'photo' : 'photos'}):
                                    </Typography>
                                    <Alert severity="info" variant="outlined">
                                        Both options clear this batch&apos;s download history and duplicate hashes so
                                        its photos can be cleanly re-downloaded on the next rescan.
                                    </Alert>
                                </Stack>
                            </DialogContentText>
                        </DialogContent>
                        <DialogActions sx={{ px: 3, pb: 2, flexWrap: 'wrap', gap: 1 }}>
                            <Button
                                onClick={() => setDeleteTarget(null)}
                                disabled={deleting}
                                color="inherit"
                            >
                                Cancel
                            </Button>
                            <Button
                                variant="outlined"
                                color="warning"
                                disabled={deleting}
                                onClick={() => void handleConfirmDelete(false)}
                            >
                                Remove from List Only
                            </Button>
                            <Button
                                variant="contained"
                                color="error"
                                disabled={deleting}
                                startIcon={
                                    deleting ? (
                                        <CircularProgress size={14} color="inherit" />
                                    ) : (
                                        <DeleteOutlineIcon fontSize="small" />
                                    )
                                }
                                onClick={() => void handleConfirmDelete(true)}
                            >
                                Delete Folder &amp; List
                            </Button>
                        </DialogActions>
                    </>
                )}
            </Dialog>
        </Paper>
    );
}
