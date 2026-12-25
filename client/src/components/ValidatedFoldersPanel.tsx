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
    CardContent,
    CardMedia,
    Chip,
    CircularProgress,
    Collapse,
    Dialog,
    DialogActions,
    DialogContent,
    DialogTitle,
    Grid,
    IconButton,
    InputAdornment,
    LinearProgress,
    Paper,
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
import EditLocationAltIcon from '@mui/icons-material/EditLocationAlt';
import FolderOpenIcon from '@mui/icons-material/FolderOpen';
import KeyboardArrowDownIcon from '@mui/icons-material/KeyboardArrowDown';
import KeyboardArrowRightIcon from '@mui/icons-material/KeyboardArrowRight';
import PlaceOutlinedIcon from '@mui/icons-material/PlaceOutlined';
import RefreshIcon from '@mui/icons-material/Refresh';
import SearchIcon from '@mui/icons-material/Search';
import StopIcon from '@mui/icons-material/Stop';
import VerifiedOutlinedIcon from '@mui/icons-material/VerifiedOutlined';
import {
    fetchValidatedFolderDetail,
    getValidatedPhotoUrl,
    manualValidatePhoto,
} from '../api';
import { MONO_FONT } from '../theme';
import { formatShortDateTime } from '../utils/formatters';
import type {
    ValidatedFolderSummary,
    ValidatedPhotoEntry,
    ValidationProgress,
} from '../types';

interface ValidatedFoldersPanelProps {
    folders: ValidatedFolderSummary[];
    validation?: ValidationProgress;
    pendingCount: number;
    onValidatePending: () => void;
    onRevalidateNeedsReview: () => void;
    onStopValidation: () => void;
    onOpenValidatedFolder: (folderName?: string) => void;
    onNotify: (message: string, severity?: 'success' | 'error' | 'info') => void;
    initialSearch?: string;
    filterNonce?: number;
}

interface ValidatedPhotosExpandProps {
    folder: ValidatedFolderSummary;
    onAssignLocation: (photo: ValidatedPhotoEntry) => void;
}

function ValidatedPhotosExpand({ folder, onAssignLocation }: ValidatedPhotosExpandProps) {
    const [photos, setPhotos] = useState<ValidatedPhotoEntry[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        let cancelled = false;
        setLoading(true);
        setError(null);
        fetchValidatedFolderDetail(folder.folderName)
            .then((list) => {
                if (!cancelled) setPhotos(list);
            })
            .catch((err: unknown) => {
                if (!cancelled) {
                    setError(err instanceof Error ? err.message : 'Failed to load validated photos');
                }
            })
            .finally(() => {
                if (!cancelled) setLoading(false);
            });
        return () => {
            cancelled = true;
        };
    }, [folder.folderName, folder.photoCount, folder.lastValidatedAt]);

    if (loading && photos.length === 0) {
        return (
            <Stack direction="row" spacing={1.5} alignItems="center" sx={{ p: 2 }}>
                <CircularProgress size={18} />
                <Typography variant="body2" color="text.secondary">
                    Loading validated photos in {folder.folderName}…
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

    return (
        <Box sx={{ p: 2, bgcolor: 'action.hover' }}>
            <Typography variant="subtitle2" color="text.secondary" sx={{ mb: 1.5 }}>
                {folder.status === 'rejected'
                    ? `Rejected Photos (${photos.length}) · Moved to rejected/ (missing timestamp watermark)`
                    : `Validated Photos (${photos.length}) · Saved with complete manifest.json`}
            </Typography>
            <Grid container spacing={1.5}>
                {photos.map((photo) => {
                    const imgUrl = getValidatedPhotoUrl(folder.folderName, photo.validatedFilename || photo.filename);
                    const hasCoords = photo.photoLat !== null && photo.photoLng !== null;
                    return (
                        <Grid key={`${photo.batchId}-${photo.filename}`} size={{ xs: 6, sm: 4, md: 3, lg: 2 }}>
                            <Card variant="outlined" sx={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
                                <CardMedia
                                    component="img"
                                    height="130"
                                    image={imgUrl}
                                    alt={photo.filename}
                                    loading="lazy"
                                    sx={{ objectFit: 'cover', bgcolor: 'background.default' }}
                                />
                                <CardContent sx={{ p: 1, flexGrow: 1, display: 'flex', flexDirection: 'column', gap: 0.5 }}>
                                    <Typography
                                        variant="caption"
                                        noWrap
                                        title={photo.validatedFilename || photo.filename}
                                        sx={{ fontFamily: MONO_FONT, fontWeight: 700 }}
                                    >
                                        {photo.validatedFilename || photo.filename}
                                    </Typography>
                                    {photo.photoCapturedAt && (
                                        <Typography variant="caption" color="text.secondary" sx={{ fontSize: '0.68rem' }}>
                                            Taken: {photo.photoCapturedAt}
                                        </Typography>
                                    )}
                                    {hasCoords && (
                                        <Typography
                                            variant="caption"
                                            component="a"
                                            href={`https://www.google.com/maps?q=${photo.photoLat},${photo.photoLng}`}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            sx={{
                                                fontFamily: MONO_FONT,
                                                fontSize: '0.66rem',
                                                color: 'primary.main',
                                                textDecoration: 'none',
                                                '&:hover': { textDecoration: 'underline' },
                                            }}
                                        >
                                            {photo.photoLat?.toFixed(5)}, {photo.photoLng?.toFixed(5)}
                                        </Typography>
                                    )}
                                    <Typography variant="caption" color="text.secondary" noWrap sx={{ fontSize: '0.68rem' }}>
                                        {photo.senderName || photo.senderNumber || photo.sender || '—'}
                                    </Typography>
                                    {photo.validationError && (
                                        <Typography variant="caption" color="warning.main" sx={{ fontSize: '0.66rem' }}>
                                            {photo.validationError}
                                        </Typography>
                                    )}
                                    <Box sx={{ mt: 'auto', pt: 0.5 }}>
                                        <Button
                                            size="small"
                                            fullWidth
                                            variant={photo.validationStatus === 'needs_review' ? 'contained' : 'text'}
                                            color={photo.validationStatus === 'needs_review' ? 'warning' : 'inherit'}
                                            startIcon={<EditLocationAltIcon fontSize="small" />}
                                            onClick={() => onAssignLocation(photo)}
                                            sx={{ fontSize: '0.7rem', py: 0.25 }}
                                        >
                                            {photo.validationStatus === 'needs_review' ? 'Assign Location' : 'Edit Location'}
                                        </Button>
                                    </Box>
                                </CardContent>
                            </Card>
                        </Grid>
                    );
                })}
            </Grid>
        </Box>
    );
}

const colHelper = createColumnHelper<ValidatedFolderSummary>();

export function ValidatedFoldersPanel({
    folders,
    validation,
    pendingCount,
    onValidatePending,
    onRevalidateNeedsReview,
    onStopValidation,
    onOpenValidatedFolder,
    onNotify,
    initialSearch,
    filterNonce = 0,
}: ValidatedFoldersPanelProps) {
    const [sorting, setSorting] = useState<SortingState>([
        { id: 'lastValidatedAt', desc: true },
    ]);
    const [globalFilter, setGlobalFilter] = useState(initialSearch || '');
    const [expanded, setExpanded] = useState<ExpandedState>({});
    const [pagination, setPagination] = useState({ pageIndex: 0, pageSize: 10 });

    useEffect(() => {
        if (filterNonce > 0) {
            setGlobalFilter(initialSearch || '');
            setPagination((p) => ({ ...p, pageIndex: 0 }));
        }
    }, [filterNonce, initialSearch]);

    const [manualTarget, setManualTarget] = useState<ValidatedPhotoEntry | null>(null);
    const [manualDistrict, setManualDistrict] = useState('');
    const [manualVillage, setManualVillage] = useState('');
    const [manualLat, setManualLat] = useState('');
    const [manualLng, setManualLng] = useState('');
    const [savingManual, setSavingManual] = useState(false);

    const isRunning = Boolean(validation?.running);
    const needsReviewFolder = folders.find((f) => f.status === 'needs_review');

    const openManualDialog = (photo: ValidatedPhotoEntry) => {
        setManualTarget(photo);
        setManualDistrict(photo.district || '');
        setManualVillage(photo.village || '');
        setManualLat(photo.photoLat !== null ? String(photo.photoLat) : '');
        setManualLng(photo.photoLng !== null ? String(photo.photoLng) : '');
    };

    const handleSaveManual = async () => {
        if (!manualTarget || savingManual) return;

        const rawLat = manualLat.trim();
        const rawLng = manualLng.trim();
        let parsedLat: number | null = null;
        let parsedLng: number | null = null;

        if (rawLat || rawLng) {
            if (!rawLat || !rawLng) {
                onNotify('Provide both Latitude and Longitude, or leave both blank.', 'error');
                return;
            }
            const latNum = Number(rawLat);
            const lngNum = Number(rawLng);
            if (
                !Number.isFinite(latNum) ||
                !Number.isFinite(lngNum) ||
                latNum < -90 ||
                latNum > 90 ||
                lngNum < -180 ||
                lngNum > 180
            ) {
                onNotify('Latitude must be between -90..90 and Longitude between -180..180.', 'error');
                return;
            }
            parsedLat = latNum;
            parsedLng = lngNum;
        }

        setSavingManual(true);
        try {
            const res = await manualValidatePhoto({
                batchId: manualTarget.batchId,
                filename: manualTarget.filename,
                district: manualDistrict.trim(),
                village: manualVillage.trim(),
                lat: parsedLat,
                lng: parsedLng,
            });
            onNotify(res.message || `Assigned to ${res.validatedFolder}`, 'success');
            setManualTarget(null);
        } catch (err: unknown) {
            onNotify(err instanceof Error ? err.message : 'Manual validation failed', 'error');
        } finally {
            setSavingManual(false);
        }
    };

    const columns = useMemo(
        () => [
            colHelper.display({
                id: 'expand',
                header: () => null,
                cell: ({ row }) => (
                    <IconButton
                        size="small"
                        onClick={row.getToggleExpandedHandler()}
                        aria-label="Toggle validated photos"
                    >
                        {row.getIsExpanded() ? (
                            <KeyboardArrowDownIcon fontSize="small" />
                        ) : (
                            <KeyboardArrowRightIcon fontSize="small" />
                        )}
                    </IconButton>
                ),
            }),
            colHelper.accessor('folderName', {
                header: 'Validated Folder',
                cell: (info) => (
                    <Typography
                        variant="body2"
                        sx={{ fontFamily: MONO_FONT, fontSize: '0.8rem', fontWeight: 600, wordBreak: 'break-word' }}
                    >
                        {info.getValue()}
                    </Typography>
                ),
            }),
            colHelper.accessor('district', {
                header: 'District (Kec.)',
                cell: (info) => <Typography variant="body2">{info.getValue() || '—'}</Typography>,
            }),
            colHelper.accessor('village', {
                header: 'Village (Desa)',
                cell: (info) => <Typography variant="body2">{info.getValue() || '—'}</Typography>,
            }),
            colHelper.accessor('coordinates', {
                header: 'Coordinates',
                cell: ({ row }) =>
                    row.original.coordinates ? (
                        <Tooltip title="Open coordinates in Google Maps">
                            <Chip
                                size="small"
                                variant="outlined"
                                color="info"
                                icon={<PlaceOutlinedIcon sx={{ fontSize: '0.9rem !important' }} />}
                                label={row.original.coordinates}
                                component="a"
                                href={`https://www.google.com/maps?q=${row.original.lat},${row.original.lng}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                clickable
                                sx={{ fontFamily: MONO_FONT, fontSize: '0.7rem' }}
                            />
                        </Tooltip>
                    ) : (
                        <Typography variant="body2" color="text.secondary">
                            —
                        </Typography>
                    ),
            }),
            colHelper.accessor('photoCount', {
                header: 'Photos',
                cell: (info) => (
                    <Typography variant="body2" fontWeight={700} sx={{ fontVariantNumeric: 'tabular-nums' }}>
                        {info.getValue()}
                    </Typography>
                ),
            }),
            colHelper.accessor((row) => row.groups.join(', ') || '—', {
                id: 'groups',
                header: 'Group',
                cell: (info) => (
                    <Typography variant="body2" color="text.secondary" noWrap sx={{ maxWidth: 170 }}>
                        {info.getValue()}
                    </Typography>
                ),
            }),
            colHelper.accessor('status', {
                header: 'Status',
                cell: (info) => {
                    const statusVal = info.getValue();
                    const label =
                        statusVal === 'rejected'
                            ? 'Rejected'
                            : statusVal === 'needs_review'
                              ? 'Needs Review'
                              : 'Validated';
                    const color =
                        statusVal === 'rejected'
                            ? 'error'
                            : statusVal === 'needs_review'
                              ? 'warning'
                              : 'success';
                    return (
                        <Chip
                            size="small"
                            label={label}
                            color={color}
                            sx={{ fontWeight: 700, fontSize: '0.72rem' }}
                        />
                    );
                },
            }),
            colHelper.accessor('lastValidatedAt', {
                header: 'Validated At',
                cell: (info) => (
                    <Typography variant="body2" color="text.secondary" sx={{ whiteSpace: 'nowrap' }}>
                        {formatShortDateTime(info.getValue())}
                    </Typography>
                ),
            }),
            colHelper.display({
                id: 'actions',
                header: 'Open',
                cell: ({ row }) => (
                    <Tooltip
                        title={
                            row.original.status === 'rejected'
                                ? 'Open rejected/ folder'
                                : `Open validated/${row.original.folderName}`
                        }
                    >
                        <IconButton
                            size="small"
                            color={row.original.status === 'rejected' ? 'error' : 'primary'}
                            onClick={() => onOpenValidatedFolder(row.original.folderName)}
                        >
                            <FolderOpenIcon fontSize="small" />
                        </IconButton>
                    </Tooltip>
                ),
            }),
        ],
        [onOpenValidatedFolder]
    );

    const table = useReactTable({
        data: folders,
        columns,
        state: { sorting, globalFilter, expanded, pagination },
        getRowId: (row) => row.folderName,
        onSortingChange: setSorting,
        onGlobalFilterChange: setGlobalFilter,
        onExpandedChange: setExpanded,
        onPaginationChange: setPagination,
        globalFilterFn: (row, _colId, val) => {
            const q = String(val || '').trim().toLowerCase();
            if (!q) return true;
            return (
                row.original.folderName.toLowerCase().includes(q) ||
                row.original.district.toLowerCase().includes(q) ||
                row.original.village.toLowerCase().includes(q) ||
                row.original.groups.join(' ').toLowerCase().includes(q) ||
                row.original.senders.join(' ').toLowerCase().includes(q)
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
            {/* Toolbar */}
            <Stack
                direction={{ xs: 'column', sm: 'row' }}
                justifyContent="space-between"
                alignItems={{ xs: 'stretch', sm: 'center' }}
                spacing={1.5}
                sx={{ p: 2, borderBottom: 1, borderColor: 'divider' }}
            >
                <Box>
                    <Typography variant="h6" fontWeight={700} fontSize="1.05rem">
                        Validated Folders (KDKMP_District_Village)
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                        OCR reads GPS/address watermarks, resolves District &amp; Village on the map, copies photos
                        into validated/ &amp; writes detailed manifest.json
                    </Typography>
                </Box>

                <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                    <TextField
                        size="small"
                        placeholder="Search district, village, folder…"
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
                        sx={{ minWidth: 210 }}
                    />

                    {isRunning ? (
                        <Button
                            size="small"
                            variant="outlined"
                            color="error"
                            startIcon={<StopIcon />}
                            onClick={onStopValidation}
                            sx={{ height: 40, whiteSpace: 'nowrap' }}
                        >
                            Stop Validation
                        </Button>
                    ) : (
                        <>
                            <Button
                                size="small"
                                variant="contained"
                                color="primary"
                                startIcon={<VerifiedOutlinedIcon />}
                                disabled={pendingCount === 0}
                                onClick={onValidatePending}
                                sx={{ height: 40, whiteSpace: 'nowrap' }}
                            >
                                Validate Pending ({pendingCount})
                            </Button>

                            {needsReviewFolder && needsReviewFolder.photoCount > 0 && (
                                <Button
                                    size="small"
                                    variant="outlined"
                                    color="warning"
                                    startIcon={<RefreshIcon />}
                                    onClick={onRevalidateNeedsReview}
                                    sx={{ height: 40, whiteSpace: 'nowrap' }}
                                >
                                    Retry Review ({needsReviewFolder.photoCount})
                                </Button>
                            )}
                        </>
                    )}

                    <Button
                        size="small"
                        variant="outlined"
                        startIcon={<FolderOpenIcon />}
                        onClick={() => onOpenValidatedFolder()}
                        sx={{ height: 40, whiteSpace: 'nowrap' }}
                    >
                        Open validated/
                    </Button>
                </Stack>
            </Stack>

            {/* Live Validation Progress Banner */}
            {validation && (validation.running || (validation.total > 0 && validation.completed > 0)) && (
                <Box sx={{ px: 2, py: 1.25, borderBottom: 1, borderColor: 'divider', bgcolor: 'action.hover' }}>
                    <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 0.75 }}>
                        <Typography variant="body2" fontWeight={600}>
                            {validation.currentLabel}
                        </Typography>
                        <Typography variant="caption" sx={{ fontFamily: MONO_FONT, fontWeight: 700 }}>
                            {validation.completed} / {validation.total} ({validation.percent}%)
                        </Typography>
                    </Stack>
                    <LinearProgress
                        variant="determinate"
                        value={validation.percent}
                        color={validation.running ? 'primary' : validation.needsReviewCount > 0 ? 'warning' : 'success'}
                        sx={{ height: 7, borderRadius: 999 }}
                    />
                </Box>
            )}

            {/* Table */}
            <TableContainer>
                <Table size="small">
                    <TableHead>
                        {table.getHeaderGroups().map((hg) => (
                            <TableRow key={hg.id}>
                                {hg.headers.map((header) => {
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
                                    <Typography variant="body2" color="text.secondary">
                                        {folders.length === 0
                                            ? 'No validated folders yet. Click "Validate Pending" above to OCR watermarks and organize photos by District & Village.'
                                            : 'No validated folders match your search.'}
                                    </Typography>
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
                                        <TableCell
                                            colSpan={columns.length}
                                            sx={{ p: 0, borderBottom: row.getIsExpanded() ? undefined : 0 }}
                                        >
                                            <Collapse in={row.getIsExpanded()} timeout="auto" unmountOnExit>
                                                <ValidatedPhotosExpand
                                                    folder={row.original}
                                                    onAssignLocation={openManualDialog}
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

            {/* Manual Location Assignment Dialog */}
            <Dialog
                open={Boolean(manualTarget)}
                onClose={() => !savingManual && setManualTarget(null)}
                maxWidth="xs"
                fullWidth
            >
                {manualTarget && (
                    <>
                        <DialogTitle>Assign Validated Location</DialogTitle>
                        <DialogContent dividers>
                            <Stack spacing={1.75}>
                                <Typography variant="caption" color="text.secondary">
                                    Photo: <code style={{ fontFamily: MONO_FONT }}>{manualTarget.filename}</code>
                                </Typography>
                                <TextField
                                    label="District (Kecamatan)"
                                    size="small"
                                    fullWidth
                                    placeholder="e.g. Ciwaringin"
                                    value={manualDistrict}
                                    onChange={(e) => setManualDistrict(e.target.value)}
                                />
                                <TextField
                                    label="Village (Desa / Kelurahan)"
                                    size="small"
                                    fullWidth
                                    placeholder="e.g. Gintung Kidul"
                                    value={manualVillage}
                                    onChange={(e) => setManualVillage(e.target.value)}
                                />
                                <Grid container spacing={1.25}>
                                    <Grid size={{ xs: 6 }}>
                                        <TextField
                                            label="Latitude (optional)"
                                            size="small"
                                            fullWidth
                                            placeholder="-6.668103"
                                            value={manualLat}
                                            onChange={(e) => setManualLat(e.target.value)}
                                        />
                                    </Grid>
                                    <Grid size={{ xs: 6 }}>
                                        <TextField
                                            label="Longitude (optional)"
                                            size="small"
                                            fullWidth
                                            placeholder="108.379199"
                                            value={manualLng}
                                            onChange={(e) => setManualLng(e.target.value)}
                                        />
                                    </Grid>
                                </Grid>
                                <Typography variant="caption" color="text.secondary">
                                    Tip: You can enter Latitude &amp; Longitude alone and leave District/Village
                                    blank to auto-resolve them via the map geocoder.
                                </Typography>
                            </Stack>
                        </DialogContent>
                        <DialogActions sx={{ px: 2.5, py: 1.5 }}>
                            <Button onClick={() => setManualTarget(null)} disabled={savingManual} color="inherit">
                                Cancel
                            </Button>
                            <Button
                                variant="contained"
                                disabled={
                                    savingManual ||
                                    (!manualDistrict.trim() &&
                                        !manualVillage.trim() &&
                                        (!manualLat.trim() || !manualLng.trim()))
                                }
                                onClick={() => void handleSaveManual()}
                            >
                                {savingManual ? 'Saving…' : 'Save & Move to Validated'}
                            </Button>
                        </DialogActions>
                    </>
                )}
            </Dialog>
        </Paper>
    );
}
