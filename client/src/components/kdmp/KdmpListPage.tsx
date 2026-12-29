import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
    flexRender,
    getCoreRowModel,
    useReactTable,
    type ColumnDef,
} from '@tanstack/react-table';
import {
    Alert,
    Box,
    Button,
    Chip,
    CircularProgress,
    Dialog,
    DialogActions,
    DialogContent,
    DialogContentText,
    DialogTitle,
    IconButton,
    Paper,
    Stack,
    Table,
    TableBody,
    TableCell,
    TableContainer,
    TableHead,
    TablePagination,
    TableRow,
    TextField,
    Tooltip,
    Typography,
} from '@mui/material';
import ArrowDownwardIcon from '@mui/icons-material/ArrowDownward';
import ArrowUpwardIcon from '@mui/icons-material/ArrowUpward';
import CheckCircleOutlineIcon from '@mui/icons-material/CheckCircleOutline';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import FactCheckOutlinedIcon from '@mui/icons-material/FactCheckOutlined';
import FilterAltIcon from '@mui/icons-material/FilterAlt';
import FilterAltOutlinedIcon from '@mui/icons-material/FilterAltOutlined';
import {
    deleteKdmpSite,
    exportKdmpToSheets,
    fetchKdmpList,
    syncWhatsAppToKdmp,
    validateKdmp,
} from '../../api';
import { useI18n } from '../../i18n/I18nContext';
import { MONO_FONT } from '../../theme';
import type {
    KdmpListCounts,
    KdmpQueryFilters,
    KdmpSite,
    KdmpSortKey,
    KdmpStatus,
} from '../../types';
import { DriveLinkSyncDialog } from './DriveLinkSyncDialog';
import { KdmpColumnVisibilityPopover } from './KdmpColumnVisibilityPopover';
import { KdmpDetailDialog } from './KdmpDetailDialog';
import { KdmpEditDialog } from './KdmpEditDialog';
import {
    KdmpHeaderFilterPopover,
    type KdmpHeaderFilterOption,
} from './KdmpHeaderFilterPopover';
import { KdmpImportDialog } from './KdmpImportDialog';
import { KdmpStatusSelect } from './KdmpStatusSelect';
import { KdmpToolbar } from './KdmpToolbar';
import { useColumnReorder } from './useColumnReorder';
import { useColumnResize } from './useColumnResize';
import { DEFAULT_COLUMN_SIZING, useKdmpTablePrefs } from './useKdmpTablePrefs';

interface KdmpListPageProps {
    sheetsConfigured: boolean;
    defaultMasterSheetName?: string;
    defaultDriveSourceUrl?: string;
    kdmpRevision?: number;
    onOpenSettings: () => void;
    onNotify: (message: string, severity?: 'success' | 'error' | 'info') => void;
}

const EMPTY_COUNTS: KdmpListCounts = {
    all: 0,
    Waiting: 0,
    Pending: 0,
    Done: 0,
    withPhotos: 0,
};

const SORT_KEY_MAP: Record<string, KdmpSortKey> = {
    nikKdmp: 'nik',
    namaKdmp: 'nama',
    photoCount: 'photos',
    status: 'status',
    reason: 'reason',
    lastValidatedAt: 'updated',
};

function formatShortTimestamp(iso: string | null): string {
    if (!iso) return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '—';
    return d.toISOString().slice(0, 16).replace('T', ' ');
}

export const KdmpListPage = memo(function KdmpListPage({
    sheetsConfigured,
    defaultMasterSheetName = '',
    defaultDriveSourceUrl = '',
    kdmpRevision = 0,
    onOpenSettings,
    onNotify,
}: KdmpListPageProps) {
    const { lang } = useI18n();
    const isId = lang === 'id';
    const tableContainerRef = useRef<HTMLDivElement | null>(null);
    const [containerWidth, setContainerWidth] = useState<number>(0);

    const {
        columnOrder,
        setColumnOrder,
        columnSizing,
        setColumnSizing,
        hasCustomSizing,
        setHasCustomSizing,
        columnVisibility,
        setColumnVisibility,
        resetLayout,
    } = useKdmpTablePrefs();

    // Measure table container so columns autofit 100% screen width until user manually resizes
    useEffect(() => {
        const el = tableContainerRef.current;
        if (!el) return;
        const update = () => setContainerWidth(Math.floor(el.clientWidth));
        update();
        if (typeof ResizeObserver === 'function') {
            const ro = new ResizeObserver(update);
            ro.observe(el);
            return () => ro.disconnect();
        }
        window.addEventListener('resize', update);
        return () => window.removeEventListener('resize', update);
    }, []);

    const { columnDragState, startColumnDrag } = useColumnReorder({
        containerRef: tableContainerRef,
        columnOrder,
        setColumnOrder,
    });

    const handleSetColumnSizing = useCallback<React.Dispatch<React.SetStateAction<typeof columnSizing>>>(
        (updater) => {
            setHasCustomSizing(true);
            setColumnSizing(updater);
        },
        [setColumnSizing, setHasCustomSizing]
    );

    const { resizeGuideLeft, startColumnResize } = useColumnResize({
        containerRef: tableContainerRef,
        columnSizing,
        setColumnSizing: handleSetColumnSizing,
    });

    // Filters & sorting
    const [searchText, setSearchText] = useState('');
    const [debouncedSearch, setDebouncedSearch] = useState('');
    const [statusFilter, setStatusFilter] = useState<'all' | KdmpStatus>('all');
    const [nikFilter, setNikFilter] = useState('');
    const [namaFilter, setNamaFilter] = useState('');
    const [reasonFilter, setReasonFilter] = useState('');
    const [hasPhotosFilter, setHasPhotosFilter] = useState<'all' | 'yes' | 'no' | 'drive' | 'whatsapp'>('all');
    const [sortBy, setSortBy] = useState<KdmpSortKey>('default');
    const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');

    const [page, setPage] = useState(0);
    const [rowsPerPage, setRowsPerPage] = useState(25);

    const [sites, setSites] = useState<KdmpSite[]>([]);
    const [total, setTotal] = useState(0);
    const [counts, setCounts] = useState<KdmpListCounts>(EMPTY_COUNTS);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [hasPendingResort, setHasPendingResort] = useState(false);

    const [exporting, setExporting] = useState(false);
    const [syncingWa, setSyncingWa] = useState(false);
    const [importOpen, setImportOpen] = useState(false);
    const [driveOpen, setDriveOpen] = useState(false);
    const [activeNik, setActiveNik] = useState<string | null>(null);
    const [editingSite, setEditingSite] = useState<KdmpSite | null>(null);
    const [deletingSite, setDeletingSite] = useState<KdmpSite | null>(null);
    const [deletingBusy, setDeletingBusy] = useState(false);

    // Popovers
    const [colMenuAnchor, setColMenuAnchor] = useState<HTMLElement | null>(null);
    const [headerFilter, setHeaderFilter] = useState<{
        colId: string;
        anchorEl: HTMLElement | null;
    }>({ colId: '', anchorEl: null });

    // Inline editing & instant optimistic save indicators
    const [savingCells, setSavingCells] = useState<Record<string, 'saving' | 'saved'>>({});
    const [editingReasonNik, setEditingReasonNik] = useState<string | null>(null);
    const [reasonDraft, setReasonDraft] = useState('');

    // Spreadsheet-style keyboard cell focus
    const [focusedCell, setFocusedCell] = useState<{ row: number; col: number } | null>(null);

    useEffect(() => {
        const timer = window.setTimeout(() => {
            setDebouncedSearch(searchText.trim());
            setPage(0);
        }, 250);
        return () => window.clearTimeout(timer);
    }, [searchText]);

    const activeFilters: KdmpQueryFilters = useMemo(
        () => ({
            search: debouncedSearch || undefined,
            status: statusFilter,
            nik: nikFilter || undefined,
            nama: namaFilter || undefined,
            reason: reasonFilter || undefined,
            hasPhotos: hasPhotosFilter,
            sortBy,
            sortDir,
        }),
        [debouncedSearch, statusFilter, nikFilter, namaFilter, reasonFilter, hasPhotosFilter, sortBy, sortDir]
    );

    const activeHeaderFilterCount =
        (nikFilter ? 1 : 0) +
        (namaFilter ? 1 : 0) +
        (reasonFilter ? 1 : 0) +
        (hasPhotosFilter !== 'all' ? 1 : 0) +
        (sortBy !== 'default' ? 1 : 0);

    const loadList = useCallback(
        async (showSpinner = false) => {
            if (showSpinner) setLoading(true);
            try {
                const res = await fetchKdmpList({
                    ...activeFilters,
                    limit: rowsPerPage,
                    offset: page * rowsPerPage,
                });
                setSites(res.sites);
                setTotal(res.total);
                setCounts(res.counts || EMPTY_COUNTS);
                setHasPendingResort(false);
                setError(null);
            } catch (err: unknown) {
                setError(err instanceof Error ? err.message : 'Failed to load KDMP list');
            } finally {
                setLoading(false);
            }
        },
        [activeFilters, page, rowsPerPage]
    );

    useEffect(() => {
        void loadList(true);
    }, [loadList]);

    // Live SSE auto-refresh without resetting scroll, page, filters, or active inline edits
    const prevKdmpRevisionRef = useRef(kdmpRevision);
    useEffect(() => {
        if (kdmpRevision === prevKdmpRevisionRef.current) return;
        prevKdmpRevisionRef.current = kdmpRevision;
        if (editingReasonNik || Object.keys(savingCells).length > 0) {
            setHasPendingResort(true);
            return;
        }
        void loadList(false);
    }, [kdmpRevision, editingReasonNik, savingCells, loadList]);

    // Optimistic inline update (ZERO row jumping, <20ms server call via skipCollage: true)
    const handleInlineUpdate = useCallback(
        async (row: KdmpSite, nextStatus: KdmpStatus, nextReason: string) => {
            const prevStatus = row.status;
            const prevReason = row.reason;
            if (prevStatus === nextStatus && prevReason === nextReason) return;

            const cellKey = row.nikKdmp;
            setSavingCells((prev) => ({ ...prev, [cellKey]: 'saving' }));

            setSites((prev) =>
                prev.map((item) =>
                    item.nikKdmp === cellKey
                        ? { ...item, status: nextStatus, reason: nextReason, lastValidatedAt: new Date().toISOString() }
                        : item
                )
            );
            if (prevStatus !== nextStatus) {
                setCounts((prev) => ({
                    ...prev,
                    [prevStatus]: Math.max(0, (prev[prevStatus] ?? 0) - 1),
                    [nextStatus]: (prev[nextStatus] ?? 0) + 1,
                }));
                if (statusFilter !== 'all' || sortBy === 'status' || sortBy === 'default') {
                    setHasPendingResort(true);
                }
            }

            try {
                const res = await validateKdmp(cellKey, {
                    status: nextStatus,
                    reason: nextReason,
                    skipCollage: true,
                });
                setSites((prev) =>
                    prev.map((item) => (item.nikKdmp === cellKey ? res.site : item))
                );
                setSavingCells((prev) => ({ ...prev, [cellKey]: 'saved' }));
                window.setTimeout(() => {
                    setSavingCells((prev) => {
                        if (prev[cellKey] !== 'saved') return prev;
                        const next = { ...prev };
                        delete next[cellKey];
                        return next;
                    });
                }, 1400);
            } catch (err: unknown) {
                setSites((prev) =>
                    prev.map((item) =>
                        item.nikKdmp === cellKey ? { ...item, status: prevStatus, reason: prevReason } : item
                    )
                );
                if (prevStatus !== nextStatus) {
                    setCounts((prev) => ({
                        ...prev,
                        [nextStatus]: Math.max(0, (prev[nextStatus] ?? 0) - 1),
                        [prevStatus]: (prev[prevStatus] ?? 0) + 1,
                    }));
                }
                setSavingCells((prev) => {
                    const next = { ...prev };
                    delete next[cellKey];
                    return next;
                });
                onNotify(err instanceof Error ? err.message : 'Inline update failed', 'error');
            }
        },
        [onNotify, sortBy, statusFilter]
    );

    const handleCommitReason = useCallback(
        async (row: KdmpSite) => {
            const trimmed = reasonDraft.trim();
            setEditingReasonNik(null);
            if (trimmed !== (row.reason || '')) {
                await handleInlineUpdate(row, row.status, trimmed);
            }
        },
        [handleInlineUpdate, reasonDraft]
    );

    const handleSyncWa = useCallback(async () => {
        setSyncingWa(true);
        try {
            const res = await syncWhatsAppToKdmp();
            onNotify(res.message, 'success');
            await loadList(false);
        } catch (err: unknown) {
            onNotify(err instanceof Error ? err.message : 'WhatsApp sync failed', 'error');
        } finally {
            setSyncingWa(false);
        }
    }, [loadList, onNotify]);

    const handleConfirmDelete = useCallback(async () => {
        if (!deletingSite) return;
        setDeletingBusy(true);
        try {
            const res = await deleteKdmpSite(deletingSite.nikKdmp);
            setSites((prev) => prev.filter((item) => item.nikKdmp !== deletingSite.nikKdmp));
            setTotal((prev) => Math.max(0, prev - 1));
            setCounts((prev) => ({
                ...prev,
                all: Math.max(0, prev.all - 1),
                [deletingSite.status]: Math.max(0, (prev[deletingSite.status] ?? 0) - 1),
                withPhotos:
                    deletingSite.photoCount > 0 ? Math.max(0, prev.withPhotos - 1) : prev.withPhotos,
            }));
            onNotify(res.message, 'success');
            setDeletingSite(null);
        } catch (err: unknown) {
            onNotify(err instanceof Error ? err.message : 'Delete failed', 'error');
        } finally {
            setDeletingBusy(false);
        }
    }, [deletingSite, onNotify]);

    const handleExportSheets = useCallback(async (doneOnly = false) => {
        if (!sheetsConfigured) {
            onNotify(
                isId
                    ? 'Atur URL Web App Google Sheets di Pengaturan terlebih dahulu.'
                    : 'Configure Google Sheets Web App URL in Settings first.',
                'info'
            );
            onOpenSettings();
            return;
        }
        setExporting(true);
        try {
            const exportFilters = doneOnly ? { ...activeFilters, status: 'Done' as const } : activeFilters;
            const res = await exportKdmpToSheets({ filters: exportFilters, onlyValidated: doneOnly });
            onNotify(res.message, 'success');
            await loadList(false);
        } catch (err: unknown) {
            onNotify(err instanceof Error ? err.message : 'Google Sheets export failed', 'error');
        } finally {
            setExporting(false);
        }
    }, [activeFilters, isId, loadList, onNotify, onOpenSettings, sheetsConfigured]);

    const handleResetFilters = useCallback(() => {
        setNikFilter('');
        setNamaFilter('');
        setReasonFilter('');
        setHasPhotosFilter('all');
        setStatusFilter('all');
        setSearchText('');
        setDebouncedSearch('');
        setSortBy('default');
        setSortDir('asc');
        setPage(0);
    }, []);

    const getColumnTitle = useCallback(
        (colId: string): string => {
            if (colId === 'rowNum') return '#';
            if (colId === 'nikKdmp') return 'NIK KDMP';
            if (colId === 'namaKdmp') return isId ? 'Nama & Lokasi' : 'Name & Location';
            if (colId === 'photoCount') return isId ? 'Foto' : 'Photos';
            if (colId === 'status') return 'Status';
            if (colId === 'reason') return isId ? 'Alasan / Catatan' : 'Reason / Remark';
            if (colId === 'lastValidatedAt') return isId ? 'Terakhir Validasi' : 'Last Validated';
            if (colId === 'actions') return isId ? 'Aksi' : 'Action';
            return '';
        },
        [isId]
    );

    const columns = useMemo<ColumnDef<KdmpSite>[]>(
        () => [
            {
                id: 'rowNum',
                enableResizing: false,
                header: () => '#',
                size: 52,
                cell: ({ row }) => (
                    <Typography
                        variant="caption"
                        color="text.secondary"
                        sx={{
                            display: 'block',
                            textAlign: 'center',
                            fontFamily: MONO_FONT,
                            fontSize: '0.73rem',
                            fontWeight: 600,
                            fontVariantNumeric: 'tabular-nums',
                        }}
                    >
                        {page * rowsPerPage + row.index + 1}
                    </Typography>
                ),
            },
            {
                id: 'nikKdmp',
                accessorKey: 'nikKdmp',
                header: () => 'NIK KDMP',
                minSize: 120,
                size: DEFAULT_COLUMN_SIZING.nikKdmp,
                cell: ({ row }) => (
                    <Tooltip title={row.original.nikKdmp} arrow placement="top" enterDelay={350}>
                        <Typography
                            variant="caption"
                            sx={{ fontFamily: MONO_FONT, fontWeight: 700, fontSize: '0.78rem', display: 'block' }}
                            noWrap
                        >
                            {row.original.nikKdmp}
                        </Typography>
                    </Tooltip>
                ),
            },
            {
                id: 'namaKdmp',
                accessorKey: 'namaKdmp',
                header: () => (isId ? 'Nama & Lokasi' : 'Name & Location'),
                minSize: 150,
                size: DEFAULT_COLUMN_SIZING.namaKdmp,
                cell: ({ row }) => {
                    const s = row.original;
                    const loc = [s.desa, s.kecamatan, s.kabupaten].filter(Boolean).join(', ');
                    const tooltipText = loc ? `${s.namaKdmp || s.nikKdmp}\n${loc}` : s.namaKdmp || s.nikKdmp;
                    return (
                        <Tooltip
                            title={<Box sx={{ whiteSpace: 'pre-line' }}>{tooltipText}</Box>}
                            arrow
                            placement="top"
                            enterDelay={350}
                        >
                            <Box sx={{ minWidth: 0 }}>
                                <Typography variant="body2" fontWeight={600} noWrap>
                                    {s.namaKdmp || s.nikKdmp}
                                </Typography>
                                {loc && (
                                    <Typography variant="caption" color="text.secondary" noWrap display="block">
                                        {loc}
                                    </Typography>
                                )}
                            </Box>
                        </Tooltip>
                    );
                },
            },
            {
                id: 'photoCount',
                accessorKey: 'photoCount',
                header: () => (isId ? 'Foto' : 'Photos'),
                minSize: 88,
                size: DEFAULT_COLUMN_SIZING.photoCount,
                cell: ({ row }) => {
                    const s = row.original;
                    const breakdown = [
                        s.drivePhotoCount > 0 ? `Drive: ${s.drivePhotoCount}` : '',
                        s.waPhotoCount > 0 ? `WhatsApp: ${s.waPhotoCount}` : '',
                    ]
                        .filter(Boolean)
                        .join(' · ');
                    return (
                        <Tooltip title={breakdown || `${s.photoCount} photo(s)`} arrow placement="top" enterDelay={350}>
                            <Stack direction="row" spacing={0.45} alignItems="center">
                                <Chip
                                    size="small"
                                    label={s.photoCount}
                                    color={s.photoCount > 0 ? 'primary' : 'default'}
                                    variant={s.photoCount > 0 ? 'filled' : 'outlined'}
                                    sx={{ height: 22, fontWeight: 700, fontFamily: MONO_FONT }}
                                />
                                {s.drivePhotoCount > 0 && (
                                    <Chip size="small" label={`D:${s.drivePhotoCount}`} variant="outlined" sx={{ height: 20, fontSize: '0.62rem' }} />
                                )}
                                {s.waPhotoCount > 0 && (
                                    <Chip size="small" label={`W:${s.waPhotoCount}`} variant="outlined" sx={{ height: 20, fontSize: '0.62rem' }} />
                                )}
                            </Stack>
                        </Tooltip>
                    );
                },
            },
            {
                id: 'status',
                accessorKey: 'status',
                header: () => 'Status',
                minSize: 108,
                size: DEFAULT_COLUMN_SIZING.status,
                cell: ({ row }) => {
                    const s = row.original;
                    const saveState = savingCells[s.nikKdmp];
                    return (
                        <Stack direction="row" spacing={0.5} alignItems="center">
                            <KdmpStatusSelect
                                value={s.status}
                                disabled={saveState === 'saving'}
                                onChange={(next) => void handleInlineUpdate(s, next, s.reason)}
                            />
                            {saveState === 'saved' && (
                                <CheckCircleOutlineIcon sx={{ fontSize: '0.9rem', color: 'success.main' }} />
                            )}
                        </Stack>
                    );
                },
            },
            {
                id: 'reason',
                accessorKey: 'reason',
                header: () => (isId ? 'Alasan / Catatan' : 'Reason / Remark'),
                minSize: 140,
                size: DEFAULT_COLUMN_SIZING.reason,
                cell: ({ row }) => {
                    const s = row.original;
                    const isEditing = editingReasonNik === s.nikKdmp;
                    const saveState = savingCells[s.nikKdmp];
                    if (isEditing) {
                        return (
                            <Box onClick={(e) => e.stopPropagation()}>
                                <TextField
                                    autoFocus
                                    size="small"
                                    fullWidth
                                    value={reasonDraft}
                                    placeholder={isId ? 'Ketik catatan…' : 'Type remark…'}
                                    onChange={(e) => setReasonDraft(e.target.value)}
                                    onBlur={() => void handleCommitReason(s)}
                                    onKeyDown={(e) => {
                                        e.stopPropagation();
                                        if (e.key === 'Enter') {
                                            e.preventDefault();
                                            void handleCommitReason(s);
                                        } else if (e.key === 'Escape') {
                                            setEditingReasonNik(null);
                                        }
                                    }}
                                    slotProps={{ htmlInput: { style: { padding: '3px 7px', fontSize: '0.78rem' } } }}
                                />
                            </Box>
                        );
                    }
                    const tip = s.reason
                        ? s.reason
                        : isId
                          ? 'Klik atau tekan Enter untuk tambah catatan'
                          : 'Click or press Enter to add remark';
                    return (
                        <Tooltip title={tip} arrow placement="top" enterDelay={350}>
                            <Box
                                onClick={(e) => {
                                    e.stopPropagation();
                                    setEditingReasonNik(s.nikKdmp);
                                    setReasonDraft(s.reason || '');
                                }}
                                sx={{
                                    minHeight: 26,
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'space-between',
                                    gap: 0.5,
                                    px: 0.5,
                                    mx: -0.5,
                                    borderRadius: 1,
                                    cursor: 'text',
                                    '&:hover': { bgcolor: 'action.hover', outline: '1px dashed', outlineColor: 'divider' },
                                }}
                            >
                                <Typography
                                    variant="caption"
                                    color={s.reason ? 'text.primary' : 'text.disabled'}
                                    noWrap
                                    sx={{ minWidth: 0, flex: 1 }}
                                >
                                    {s.reason || (isId ? 'Klik tambah catatan…' : 'Click to add note…')}
                                </Typography>
                                {saveState === 'saving' && <CircularProgress size={11} thickness={5} />}
                                {saveState === 'saved' && (
                                    <CheckCircleOutlineIcon sx={{ fontSize: '0.86rem', color: 'success.main', flexShrink: 0 }} />
                                )}
                            </Box>
                        </Tooltip>
                    );
                },
            },
            {
                id: 'lastValidatedAt',
                accessorKey: 'lastValidatedAt',
                header: () => (isId ? 'Terakhir Validasi' : 'Last Validated'),
                minSize: 120,
                size: DEFAULT_COLUMN_SIZING.lastValidatedAt,
                cell: ({ row }) => {
                    const ts = formatShortTimestamp(row.original.lastValidatedAt);
                    return (
                        <Tooltip title={row.original.lastValidatedAt || ts} arrow placement="top" enterDelay={400}>
                            <Typography variant="caption" color="text.secondary" sx={{ fontFamily: MONO_FONT, fontSize: '0.72rem' }} noWrap>
                                {ts}
                            </Typography>
                        </Tooltip>
                    );
                },
            },
            {
                id: 'actions',
                enableResizing: false,
                header: () => '',
                minSize: 116,
                size: DEFAULT_COLUMN_SIZING.actions,
                cell: ({ row }) => {
                    const s = row.original;
                    return (
                        <Stack direction="row" spacing={0.25} justifyContent="center" alignItems="center">
                            <Tooltip title={isId ? 'Periksa Foto & Dokumen' : 'Verify Photos & Docs'} arrow placement="top">
                                <IconButton
                                    size="small"
                                    color="primary"
                                    aria-label={isId ? 'Periksa Foto' : 'Verify Photos'}
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        setActiveNik(s.nikKdmp);
                                    }}
                                    sx={{ p: 0.55 }}
                                >
                                    <FactCheckOutlinedIcon fontSize="small" />
                                </IconButton>
                            </Tooltip>
                            <Tooltip title={isId ? 'Edit Data KDMP' : 'Edit KDMP'} arrow placement="top">
                                <IconButton
                                    size="small"
                                    aria-label={isId ? 'Edit KDMP' : 'Edit KDMP'}
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        setEditingSite(s);
                                    }}
                                    sx={{ p: 0.55 }}
                                >
                                    <EditOutlinedIcon fontSize="small" />
                                </IconButton>
                            </Tooltip>
                            <Tooltip title={isId ? 'Hapus dari Daftar' : 'Delete KDMP'} arrow placement="top">
                                <IconButton
                                    size="small"
                                    color="error"
                                    aria-label={isId ? 'Hapus KDMP' : 'Delete KDMP'}
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        setDeletingSite(s);
                                    }}
                                    sx={{ p: 0.55 }}
                                >
                                    <DeleteOutlineIcon fontSize="small" />
                                </IconButton>
                            </Tooltip>
                        </Stack>
                    );
                },
            },
        ],
        [isId, page, rowsPerPage, savingCells, editingReasonNik, reasonDraft, handleInlineUpdate, handleCommitReason]
    );

    // Always autofit spare width across Name/Location & Reason so AKSI stays flush on the right edge (zero blank gap!)
    const effectiveColumnSizing = useMemo(() => {
        const next: Record<string, number> = {
            ...columnSizing,
            rowNum: DEFAULT_COLUMN_SIZING.rowNum,
            actions: Math.max(DEFAULT_COLUMN_SIZING.actions, Number(columnSizing.actions) || DEFAULT_COLUMN_SIZING.actions),
        };
        if (containerWidth <= 0) return next;

        const visibleIds = columnOrder.filter((id) => columnVisibility[id] !== false);
        const baseTotal = visibleIds.reduce((sum, id) => sum + (next[id] ?? DEFAULT_COLUMN_SIZING[id] ?? 120), 0);
        const extra = containerWidth - baseTotal;
        if (extra <= 0 || hasCustomSizing) {
            if (extra > 0 && hasCustomSizing) {
                const absorbCol = visibleIds.includes('reason')
                    ? 'reason'
                    : visibleIds.includes('namaKdmp')
                      ? 'namaKdmp'
                      : null;
                if (absorbCol) next[absorbCol] = (next[absorbCol] ?? DEFAULT_COLUMN_SIZING[absorbCol]) + extra;
            }
            return next;
        }

        const canNama = visibleIds.includes('namaKdmp');
        const canReason = visibleIds.includes('reason');
        if (canNama && canReason) {
            const namaExtra = Math.floor(extra * 0.45);
            next.namaKdmp = (next.namaKdmp ?? DEFAULT_COLUMN_SIZING.namaKdmp) + namaExtra;
            next.reason = (next.reason ?? DEFAULT_COLUMN_SIZING.reason) + (extra - namaExtra);
        } else if (canReason) {
            next.reason = (next.reason ?? DEFAULT_COLUMN_SIZING.reason) + extra;
        } else if (canNama) {
            next.namaKdmp = (next.namaKdmp ?? DEFAULT_COLUMN_SIZING.namaKdmp) + extra;
        }
        return next;
    }, [columnOrder, columnSizing, columnVisibility, containerWidth, hasCustomSizing]);

    const table = useReactTable({
        data: sites,
        columns,
        state: {
            columnOrder,
            columnSizing: effectiveColumnSizing,
            columnVisibility,
        },
        onColumnOrderChange: setColumnOrder,
        onColumnSizingChange: handleSetColumnSizing,
        onColumnVisibilityChange: setColumnVisibility,
        getCoreRowModel: getCoreRowModel(),
    });

    const visibleColumns = table.getVisibleLeafColumns();

    const handleTableKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
        if (editingReasonNik || !focusedCell || sites.length === 0 || visibleColumns.length === 0) return;
        const maxRow = sites.length - 1;
        const maxCol = visibleColumns.length - 1;
        let { row, col } = focusedCell;

        if (e.key === 'ArrowDown') {
            e.preventDefault();
            row = Math.min(maxRow, row + 1);
            setFocusedCell({ row, col });
        } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            row = Math.max(0, row - 1);
            setFocusedCell({ row, col });
        } else if (e.key === 'ArrowRight' || (e.key === 'Tab' && !e.shiftKey)) {
            e.preventDefault();
            if (col < maxCol) col += 1;
            else if (row < maxRow) {
                row += 1;
                col = 0;
            }
            setFocusedCell({ row, col });
        } else if (e.key === 'ArrowLeft' || (e.key === 'Tab' && e.shiftKey)) {
            e.preventDefault();
            if (col > 0) col -= 1;
            else if (row > 0) {
                row -= 1;
                col = maxCol;
            }
            setFocusedCell({ row, col });
        } else if (e.key === 'Enter') {
            e.preventDefault();
            const targetCol = visibleColumns[col];
            const targetRow = sites[row];
            if (!targetCol || !targetRow) return;
            if (targetCol.id === 'reason') {
                setEditingReasonNik(targetRow.nikKdmp);
                setReasonDraft(targetRow.reason || '');
            } else {
                setActiveNik(targetRow.nikKdmp);
            }
        } else if (e.key === 'Escape') {
            setFocusedCell(null);
        }
    };

    const getHeaderFilterConfig = (colId: string): {
        title: string;
        mode: 'text' | 'select' | 'none';
        value: string;
        options?: KdmpHeaderFilterOption[];
        active: boolean;
    } => {
        if (colId === 'nikKdmp') {
            return { title: 'NIK KDMP', mode: 'text', value: nikFilter, active: Boolean(nikFilter) };
        }
        if (colId === 'namaKdmp') {
            return { title: getColumnTitle(colId), mode: 'text', value: namaFilter, active: Boolean(namaFilter) };
        }
        if (colId === 'reason') {
            return { title: getColumnTitle(colId), mode: 'text', value: reasonFilter, active: Boolean(reasonFilter) };
        }
        if (colId === 'status') {
            return {
                title: 'Status',
                mode: 'select',
                value: statusFilter,
                active: statusFilter !== 'all',
                options: [
                    { value: 'all', label: isId ? 'Semua Status' : 'All Statuses' },
                    { value: 'Waiting', label: 'Waiting' },
                    { value: 'Pending', label: 'Pending' },
                    { value: 'Done', label: 'Done' },
                ],
            };
        }
        if (colId === 'photoCount') {
            return {
                title: getColumnTitle(colId),
                mode: 'select',
                value: hasPhotosFilter,
                active: hasPhotosFilter !== 'all',
                options: [
                    { value: 'all', label: isId ? 'Semua Baris' : 'All Rows' },
                    { value: 'yes', label: isId ? 'Ada Foto (> 0)' : 'Has Photos (> 0)' },
                    { value: 'no', label: isId ? 'Tanpa Foto (0)' : 'No Photos (0)' },
                    { value: 'drive', label: 'Google Drive' },
                    { value: 'whatsapp', label: 'WhatsApp' },
                ],
            };
        }
        return { title: getColumnTitle(colId), mode: 'none', value: '', active: false };
    };

    const applyHeaderFilterValue = (colId: string, val: string) => {
        if (colId === 'nikKdmp') setNikFilter(val);
        else if (colId === 'namaKdmp') setNamaFilter(val);
        else if (colId === 'reason') setReasonFilter(val);
        else if (colId === 'status') setStatusFilter((val || 'all') as 'all' | KdmpStatus);
        else if (colId === 'photoCount') {
            setHasPhotosFilter((val || 'all') as 'all' | 'yes' | 'no' | 'drive' | 'whatsapp');
        }
        setPage(0);
    };

    const statusPills: Array<{ id: 'all' | KdmpStatus; label: string; color: 'default' | 'primary' | 'warning' | 'success' }> = [
        { id: 'all', label: isId ? 'Semua' : 'All', color: 'primary' },
        { id: 'Waiting', label: 'Waiting', color: 'default' },
        { id: 'Pending', label: 'Pending', color: 'warning' },
        { id: 'Done', label: 'Done', color: 'success' },
    ];

    const activeFilterCfg = getHeaderFilterConfig(headerFilter.colId);
    const activeSortCol = SORT_KEY_MAP[headerFilter.colId];

    const stickyCellSx = (colId: string, isHeader = false) => {
        if (colId === 'rowNum') {
            return {
                position: 'sticky' as const,
                left: 0,
                zIndex: isHeader ? 5 : 2,
                bgcolor: 'background.paper',
                boxShadow: (theme: { palette: { divider: string } }) => `inset -1px 0 0 ${theme.palette.divider}`,
            };
        }
        if (colId === 'actions') {
            return {
                position: 'sticky' as const,
                right: 0,
                zIndex: isHeader ? 5 : 2,
                bgcolor: 'background.paper',
                boxShadow: (theme: { palette: { divider: string; mode: string } }) =>
                    `-1px 0 0 ${theme.palette.divider}, -6px 0 10px -6px ${
                        theme.palette.mode === 'dark' ? 'rgba(0,0,0,0.6)' : 'rgba(15,23,42,0.12)'
                    }`,
            };
        }
        return {};
    };

    return (
        <Stack spacing={2}>
            {/* Header & Status Filter Pills */}
            <Stack
                direction={{ xs: 'column', md: 'row' }}
                justifyContent="space-between"
                alignItems={{ xs: 'flex-start', md: 'center' }}
                spacing={1.25}
            >
                <Box>
                    <Typography variant="h5" fontWeight={800}>
                        {isId ? 'Daftar Verifikasi KDMP' : 'KDMP Verification List'}
                    </Typography>
                    <Typography variant="body2" color="text.secondary">
                        {isId
                            ? 'Seret judul kolom untuk ubah urutan, tarik tepi kolom 1:1, navigasi dengan panah & Tab, edit Status/Catatan langsung.'
                            : 'Drag headers to reorder columns, resize edges 1:1, navigate with Arrows & Tab, edit Status/Remark inline.'}
                    </Typography>
                </Box>

                <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap>
                    {statusPills.map((pill) => {
                        const active = statusFilter === pill.id;
                        const cnt = counts[pill.id] ?? 0;
                        return (
                            <Chip
                                key={pill.id}
                                clickable
                                label={`${pill.label} (${cnt.toLocaleString()})`}
                                color={active ? pill.color : 'default'}
                                variant={active ? 'filled' : 'outlined'}
                                onClick={() => {
                                    setStatusFilter(pill.id);
                                    setPage(0);
                                }}
                                sx={{ fontWeight: active ? 700 : 500 }}
                            />
                        );
                    })}
                </Stack>
            </Stack>

            <KdmpToolbar
                searchText={searchText}
                activeHeaderFilterCount={activeHeaderFilterCount}
                hasPendingResort={hasPendingResort}
                syncingWa={syncingWa}
                exporting={exporting}
                activeFilters={activeFilters}
                filteredCount={total}
                onSearchChange={setSearchText}
                onResetFilters={handleResetFilters}
                onRefreshResort={() => void loadList(false)}
                onOpenImport={() => setImportOpen(true)}
                onOpenDrive={() => setDriveOpen(true)}
                onSyncWa={() => void handleSyncWa()}
                onOpenColumns={setColMenuAnchor}
                onExportSheets={() => void handleExportSheets()}
            />

            {error && <Alert severity="error">{error}</Alert>}

            {/* Full-Width Autofit TanStack Table */}
            <Paper variant="outlined" sx={{ borderRadius: 2, overflow: 'hidden' }}>
                <TableContainer
                    ref={tableContainerRef}
                    tabIndex={0}
                    onKeyDown={handleTableKeyDown}
                    sx={{ position: 'relative', overflowX: 'auto', outline: 'none' }}
                >
                    {/* Live Blue Vertical Column Drop Indicator */}
                    {columnDragState?.indicatorLeft !== null && columnDragState?.indicatorLeft !== undefined && (
                        <Box
                            sx={{
                                position: 'absolute',
                                top: 0,
                                bottom: 0,
                                left: columnDragState.indicatorLeft - 1.5,
                                width: 3,
                                bgcolor: 'primary.main',
                                zIndex: 10,
                                pointerEvents: 'none',
                                borderRadius: 1,
                                boxShadow: (theme) => `0 0 8px ${theme.palette.primary.main}`,
                            }}
                        />
                    )}

                    {/* Live 1:1 Vertical Column Resize Guide Line */}
                    {resizeGuideLeft !== null && (
                        <Box
                            sx={{
                                position: 'absolute',
                                top: 0,
                                bottom: 0,
                                left: resizeGuideLeft - 1,
                                width: 2,
                                bgcolor: 'primary.main',
                                zIndex: 11,
                                pointerEvents: 'none',
                            }}
                        />
                    )}

                    <Table
                        size="small"
                        sx={{
                            tableLayout: 'fixed',
                            width: Math.max(table.getTotalSize(), containerWidth || 0),
                            minWidth: '100%',
                        }}
                    >
                            <TableHead>
                                {table.getHeaderGroups().map((headerGroup) => (
                                    <TableRow key={headerGroup.id}>
                                        {headerGroup.headers.map((header) => {
                                            const colId = header.column.id;
                                            const isLockedCol = colId === 'rowNum' || colId === 'actions';
                                            const sortKey = SORT_KEY_MAP[colId];
                                            const isSorted = sortKey && sortBy === sortKey;
                                            const cfg = getHeaderFilterConfig(colId);
                                            const isDraggingThis = columnDragState?.colId === colId;
                                            const minW = header.column.columnDef.minSize ?? 64;
                                            const headerLabel = getColumnTitle(colId);

                                            return (
                                                <TableCell
                                                    key={header.id}
                                                    data-col-id={colId}
                                                    onPointerDown={(e) => startColumnDrag(colId, headerLabel, e)}
                                                    sx={{
                                                        position: 'relative',
                                                        boxSizing: 'border-box',
                                                        width: header.getSize(),
                                                        fontWeight: 700,
                                                        userSelect: 'none',
                                                        whiteSpace: 'nowrap',
                                                        px: colId === 'rowNum' || colId === 'actions' ? 0.5 : 1,
                                                        py: 0.9,
                                                        borderRight: colId === 'actions' ? 0 : 1,
                                                        borderColor: 'divider',
                                                        opacity: isDraggingThis ? 0.45 : 1,
                                                        bgcolor: isDraggingThis ? 'action.selected' : 'background.paper',
                                                        cursor: isLockedCol ? 'default' : 'grab',
                                                        transition: 'opacity 120ms ease',
                                                        ...stickyCellSx(colId, true),
                                                    }}
                                                >
                                                    {colId === 'rowNum' ? (
                                                        <Typography
                                                            variant="caption"
                                                            fontWeight={700}
                                                            color="text.secondary"
                                                            sx={{ display: 'block', textAlign: 'center', fontSize: '0.73rem' }}
                                                        >
                                                            #
                                                        </Typography>
                                                    ) : colId === 'actions' ? (
                                                        <Tooltip title={isId ? 'Aksi Verifikasi' : 'Verify Action'} arrow placement="top">
                                                            <Typography
                                                                variant="caption"
                                                                fontWeight={700}
                                                                color="text.secondary"
                                                                sx={{ display: 'block', textAlign: 'center', fontSize: '0.68rem' }}
                                                            >
                                                                {isId ? 'Aksi' : 'Act'}
                                                            </Typography>
                                                        </Tooltip>
                                                    ) : (
                                                        <Stack
                                                            direction="row"
                                                            alignItems="center"
                                                            justifyContent="space-between"
                                                            spacing={0.4}
                                                            sx={{ minWidth: 0, pr: 0.5 }}
                                                        >
                                                            <Tooltip title={headerLabel} arrow placement="top" enterDelay={500}>
                                                                <Stack direction="row" spacing={0.3} alignItems="center" sx={{ minWidth: 0 }}>
                                                                    <Typography
                                                                        variant="caption"
                                                                        fontWeight={700}
                                                                        noWrap
                                                                        sx={{ fontSize: '0.73rem' }}
                                                                    >
                                                                        {flexRender(
                                                                            header.column.columnDef.header,
                                                                            header.getContext()
                                                                        )}
                                                                    </Typography>
                                                                    {isSorted &&
                                                                        (sortDir === 'asc' ? (
                                                                            <ArrowUpwardIcon sx={{ fontSize: '0.8rem', color: 'primary.main', flexShrink: 0 }} />
                                                                        ) : (
                                                                            <ArrowDownwardIcon sx={{ fontSize: '0.8rem', color: 'primary.main', flexShrink: 0 }} />
                                                                        ))}
                                                                </Stack>
                                                            </Tooltip>

                                                            <IconButton
                                                                size="small"
                                                                onClick={(e) => {
                                                                    e.stopPropagation();
                                                                    setHeaderFilter({ colId, anchorEl: e.currentTarget });
                                                                }}
                                                                aria-label={`Filter ${colId}`}
                                                                sx={{
                                                                    p: 0.25,
                                                                    flexShrink: 0,
                                                                    color: cfg.active || isSorted ? 'primary.main' : 'text.disabled',
                                                                    '&:hover': { color: 'primary.main' },
                                                                }}
                                                            >
                                                                {cfg.active ? (
                                                                    <FilterAltIcon sx={{ fontSize: '0.92rem' }} />
                                                                ) : (
                                                                    <FilterAltOutlinedIcon sx={{ fontSize: '0.92rem' }} />
                                                                )}
                                                            </IconButton>
                                                        </Stack>
                                                    )}

                                                    {/* Exact 1:1 cursor-tracking column resize edge */}
                                                    {header.column.getCanResize() && (
                                                        <Box
                                                            data-resize-handle="true"
                                                            onPointerDown={(e) => startColumnResize(colId, minW, e)}
                                                            onClick={(e) => e.stopPropagation()}
                                                            sx={{
                                                                position: 'absolute',
                                                                right: -3,
                                                                top: 0,
                                                                bottom: 0,
                                                                width: 8,
                                                                cursor: 'col-resize',
                                                                touchAction: 'none',
                                                                zIndex: 6,
                                                                '&:hover::after': {
                                                                    content: '""',
                                                                    position: 'absolute',
                                                                    top: 0,
                                                                    bottom: 0,
                                                                    left: 3,
                                                                    width: 2,
                                                                    bgcolor: 'primary.main',
                                                                },
                                                            }}
                                                        />
                                                    )}
                                                </TableCell>
                                            );
                                        })}
                                    </TableRow>
                                ))}
                            </TableHead>
                            <TableBody>
                                {loading && sites.length === 0 ? (
                                    <TableRow>
                                        <TableCell colSpan={visibleColumns.length} align="center" sx={{ py: 6 }}>
                                            <CircularProgress size={26} />
                                        </TableCell>
                                    </TableRow>
                                ) : table.getRowModel().rows.length === 0 ? (
                                    <TableRow>
                                        <TableCell colSpan={visibleColumns.length} align="center" sx={{ py: 6 }}>
                                            <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
                                                {isId
                                                    ? 'Tidak ada data KDMP yang cocok dengan filter saat ini.'
                                                    : 'No KDMP rows match the current filter.'}
                                            </Typography>
                                            <Stack direction="row" spacing={1} justifyContent="center">
                                                {activeHeaderFilterCount > 0 || searchText || statusFilter !== 'all' ? (
                                                    <Button size="small" variant="outlined" onClick={handleResetFilters}>
                                                        {isId ? 'Reset Filter' : 'Reset Filters'}
                                                    </Button>
                                                ) : (
                                                    <>
                                                        <Button size="small" variant="contained" onClick={() => setImportOpen(true)}>
                                                            {isId ? 'Impor Data CSV' : 'Import CSV'}
                                                        </Button>
                                                        <Button size="small" variant="outlined" onClick={() => setDriveOpen(true)}>
                                                            {isId ? 'Hubungkan Drive' : 'Connect Drive'}
                                                        </Button>
                                                    </>
                                                )}
                                            </Stack>
                                        </TableCell>
                                    </TableRow>
                                ) : (
                                    table.getRowModel().rows.map((row, rowIdx) => (
                                        <TableRow
                                            key={row.original.nikKdmp}
                                            hover
                                            onClick={() => setActiveNik(row.original.nikKdmp)}
                                            sx={{
                                                cursor: 'pointer',
                                                '&:hover td.sticky-cell': {
                                                    bgcolor: 'action.hover',
                                                },
                                            }}
                                        >
                                            {row.getVisibleCells().map((cell, colIdx) => {
                                                const colId = cell.column.id;
                                                const isSticky = colId === 'rowNum' || colId === 'actions';
                                                const isFocused =
                                                    focusedCell?.row === rowIdx && focusedCell?.col === colIdx;
                                                return (
                                                    <TableCell
                                                        key={cell.id}
                                                        className={isSticky ? 'sticky-cell' : undefined}
                                                        onClick={() => setFocusedCell({ row: rowIdx, col: colIdx })}
                                                        sx={{
                                                            boxSizing: 'border-box',
                                                            width: cell.column.getSize(),
                                                            px: isSticky ? 0.5 : 1,
                                                            py: 0.72,
                                                            overflow: colId === 'actions' ? 'visible' : 'hidden',
                                                            borderRight: colId === 'actions' ? 0 : 1,
                                                            borderColor: 'divider',
                                                            outline: isFocused ? '2px solid' : undefined,
                                                            outlineColor: isFocused ? 'primary.main' : undefined,
                                                            outlineOffset: '-2px',
                                                            ...stickyCellSx(colId, false),
                                                        }}
                                                    >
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
                    count={total}
                    page={page}
                    onPageChange={(_e, next) => setPage(next)}
                    rowsPerPage={rowsPerPage}
                    onRowsPerPageChange={(e) => {
                        setRowsPerPage(parseInt(e.target.value, 10));
                        setPage(0);
                    }}
                    rowsPerPageOptions={[25, 50, 100]}
                />
            </Paper>

            {/* Floating Ghost Header Chip while dragging a column */}
            {columnDragState && (
                <Paper
                    elevation={8}
                    sx={{
                        position: 'fixed',
                        left: columnDragState.ghostX + 12,
                        top: columnDragState.ghostY - 14,
                        zIndex: 2000,
                        px: 1.5,
                        py: 0.6,
                        borderRadius: 1.5,
                        border: 1,
                        borderColor: 'primary.main',
                        bgcolor: 'background.paper',
                        pointerEvents: 'none',
                        opacity: 0.94,
                    }}
                >
                    <Typography variant="caption" fontWeight={700} color="primary.main">
                        {columnDragState.label}
                    </Typography>
                </Paper>
            )}

            <KdmpColumnVisibilityPopover
                anchorEl={colMenuAnchor}
                columns={table.getAllLeafColumns()}
                getColumnTitle={getColumnTitle}
                onClose={() => setColMenuAnchor(null)}
                onResetLayout={() => {
                    resetLayout();
                    onNotify(isId ? 'Tata letak kolom direset.' : 'Column layout reset.', 'info');
                }}
            />

            <KdmpHeaderFilterPopover
                anchorEl={headerFilter.anchorEl}
                title={activeFilterCfg.title}
                mode={activeFilterCfg.mode}
                value={activeFilterCfg.value}
                options={activeFilterCfg.options}
                sortActive={activeSortCol && sortBy === activeSortCol ? sortDir : null}
                onClose={() => setHeaderFilter({ colId: '', anchorEl: null })}
                onApplyValue={(val) => applyHeaderFilterValue(headerFilter.colId, val)}
                onSort={(dir) => {
                    if (!dir || !activeSortCol) {
                        setSortBy('default');
                        setSortDir('asc');
                    } else {
                        setSortBy(activeSortCol);
                        setSortDir(dir);
                    }
                    setPage(0);
                }}
            />

            <KdmpDetailDialog
                nikKdmp={activeNik}
                onClose={() => setActiveNik(null)}
                onSaved={() => void loadList(false)}
                onNotify={onNotify}
            />

            <KdmpEditDialog
                site={editingSite}
                onClose={() => setEditingSite(null)}
                onSaved={(updated, previousNik) => {
                    setSites((prev) =>
                        prev.map((item) => (item.nikKdmp === previousNik ? updated : item))
                    );
                    if (previousNik !== updated.nikKdmp && activeNik === previousNik) {
                        setActiveNik(updated.nikKdmp);
                    }
                    void loadList(false);
                }}
                onNotify={onNotify}
            />

            <Dialog
                open={Boolean(deletingSite)}
                onClose={deletingBusy ? undefined : () => setDeletingSite(null)}
                maxWidth="xs"
                fullWidth
            >
                <DialogTitle sx={{ fontWeight: 700 }}>
                    {isId ? 'Hapus Data KDMP?' : 'Delete KDMP Record?'}
                </DialogTitle>
                <DialogContent>
                    <DialogContentText variant="body2">
                        {isId
                            ? `Baris "${deletingSite?.namaKdmp || deletingSite?.nikKdmp}" (${deletingSite?.nikKdmp}) beserta riwayat validasi & gambar kolase lokal akan dihapus dari Daftar KDMP. Foto asli di WhatsApp dan Google Drive tetap aman.`
                            : `Remove "${deletingSite?.namaKdmp || deletingSite?.nikKdmp}" (${deletingSite?.nikKdmp}), its linked photo entries, validation logs, and local collage file? Original WhatsApp and Google Drive photos are never deleted.`}
                    </DialogContentText>
                </DialogContent>
                <DialogActions sx={{ px: 2.5, pb: 2 }}>
                    <Button color="inherit" disabled={deletingBusy} onClick={() => setDeletingSite(null)}>
                        {isId ? 'Batal' : 'Cancel'}
                    </Button>
                    <Button
                        color="error"
                        variant="contained"
                        disabled={deletingBusy}
                        startIcon={deletingBusy ? <CircularProgress size={14} color="inherit" /> : <DeleteOutlineIcon />}
                        onClick={() => void handleConfirmDelete()}
                    >
                        {deletingBusy ? (isId ? 'Menghapus…' : 'Deleting…') : isId ? 'Hapus' : 'Delete'}
                    </Button>
                </DialogActions>
            </Dialog>

            <KdmpImportDialog
                open={importOpen}
                sheetsConfigured={sheetsConfigured}
                defaultMasterSheetName={defaultMasterSheetName}
                onClose={() => setImportOpen(false)}
                onImported={() => void loadList(true)}
                onNotify={onNotify}
            />

            <DriveLinkSyncDialog
                open={driveOpen}
                defaultDriveUrl={defaultDriveSourceUrl}
                sheetsConfigured={sheetsConfigured}
                onClose={() => setDriveOpen(false)}
                onSynced={() => void loadList(true)}
                onOpenSettings={onOpenSettings}
                onNotify={onNotify}
            />
        </Stack>
    );
});

export default KdmpListPage;
