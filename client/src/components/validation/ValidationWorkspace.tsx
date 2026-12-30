import { useCallback, useEffect, useMemo, useState } from 'react';
import {
    Alert,
    Box,
    Button,
    Checkbox,
    Chip,
    CircularProgress,
    Dialog,
    DialogContent,
    DialogTitle,
    Divider,
    FormControl,
    IconButton,
    InputAdornment,
    LinearProgress,
    MenuItem,
    Paper,
    Select,
    Snackbar,
    Stack,
    TextField,
    ToggleButton,
    ToggleButtonGroup,
    Tooltip,
    Typography,
} from '@mui/material';
import AutoFixHighOutlinedIcon from '@mui/icons-material/AutoFixHighOutlined';
import CheckIcon from '@mui/icons-material/Check';
import CheckCircleOutlineIcon from '@mui/icons-material/CheckCircleOutline';
import ChevronLeftIcon from '@mui/icons-material/ChevronLeft';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import CloseIcon from '@mui/icons-material/Close';
import CollectionsOutlinedIcon from '@mui/icons-material/CollectionsOutlined';
import FilterListOutlinedIcon from '@mui/icons-material/FilterListOutlined';
import HourglassEmptyIcon from '@mui/icons-material/HourglassEmpty';
import PendingActionsOutlinedIcon from '@mui/icons-material/PendingActionsOutlined';
import PhotoLibraryOutlinedIcon from '@mui/icons-material/PhotoLibraryOutlined';
import RotateLeftIcon from '@mui/icons-material/RotateLeft';
import RotateRightIcon from '@mui/icons-material/RotateRight';
import SaveIcon from '@mui/icons-material/Save';
import SearchIcon from '@mui/icons-material/Search';
import TableRowsOutlinedIcon from '@mui/icons-material/TableRowsOutlined';
import ViewColumnOutlinedIcon from '@mui/icons-material/ViewColumnOutlined';
import ZoomInIcon from '@mui/icons-material/ZoomIn';
import ZoomOutIcon from '@mui/icons-material/ZoomOut';
import {
    decideKdmpPhotos,
    fetchKdmpDetail,
    fetchKdmpList,
    regenerateKdmpCollage,
    submitInspectorDecision,
    validateKdmp,
} from '../../api';
import { SOP_CATEGORY_OPTIONS, SOP_TOTAL_REQUIRED_PHOTOS } from '../../constants/defaults';
import { useSopSamples } from '../../hooks/useSopSamples';
import { useI18n } from '../../i18n/I18nContext';
import { MONO_FONT } from '../../theme';
import type { KdmpListCounts, KdmpPhotoItem, KdmpSite, KdmpStatus } from '../../types';
import { LocationAutocomplete, useLocationSuggestions } from '../inspector/LocationSuggestFields';
import { KdmpListPage } from '../kdmp/KdmpListPage';
import { SopSampleLightbox } from '../SopSampleLightbox';

interface ValidationWorkspaceProps {
    sheetsConfigured: boolean;
    defaultMasterSheetName?: string;
    defaultDriveSourceUrl?: string;
    kdmpRevision: number;
    pendingValidationCount: number;
    validating?: boolean;
    onValidatePending: () => void;
    onOpenSettings: () => void;
    onNotify: (message: string, severity?: 'success' | 'error' | 'info') => void;
    initialView?: 'workspace' | 'table';
    initialExceptionsOnly?: boolean;
    intentNonce?: number;
}

const VIEW_MODE_STORAGE_KEY = 'wa-drive-batcher-validation-view-mode';
const EMPTY_COUNTS: KdmpListCounts = { all: 0, Waiting: 0, Pending: 0, Done: 0, withPhotos: 0 };
const QUICK_REASONS_EN = ['Missing photos', 'Blurry photo', 'Wrong photo', 'Incomplete doc'];
const QUICK_REASONS_ID = ['Kurang foto', 'Foto buram', 'Salah foto', 'Dokumen kurang'];

export default function ValidationWorkspace({
    sheetsConfigured,
    defaultMasterSheetName = '',
    defaultDriveSourceUrl = '',
    kdmpRevision,
    pendingValidationCount,
    validating = false,
    onValidatePending,
    onOpenSettings,
    onNotify,
    initialView = 'table',
    initialExceptionsOnly = false,
    intentNonce = 0,
}: ValidationWorkspaceProps) {
    const { lang, sopLabel } = useI18n();
    const isId = lang === 'id';
    const quickReasons = isId ? QUICK_REASONS_ID : QUICK_REASONS_EN;

    const [viewMode, setViewMode] = useState<'workspace' | 'table'>(() => {
        if (intentNonce > 0) return initialView;
        try {
            const saved = window.localStorage.getItem(VIEW_MODE_STORAGE_KEY);
            if (saved === 'workspace' || saved === 'table') return saved;
        } catch {
            // Ignore storage errors
        }
        return initialView;
    });

    const [undoState, setUndoState] = useState<{
        nikKdmp: string;
        photoId: number;
        filename: string;
        prevAction: 'approve' | 'reject';
        actionLabel: string;
    } | null>(null);

    useEffect(() => {
        if (intentNonce <= 0) return;
        setViewMode(initialView);
        setExceptionsOnly(initialExceptionsOnly);
    }, [intentNonce, initialView, initialExceptionsOnly]);

    const handleChangeViewMode = (next: 'workspace' | 'table') => {
        setViewMode(next);
        try {
            window.localStorage.setItem(VIEW_MODE_STORAGE_KEY, next);
        } catch {
            // Ignore storage errors
        }
    };
    const [statusFilter, setStatusFilter] = useState<'all' | KdmpStatus>('all');
    const [exceptionsOnly, setExceptionsOnly] = useState(initialExceptionsOnly);
    const [searchText, setSearchText] = useState('');
    const [debouncedSearch, setDebouncedSearch] = useState('');
    const [rightOpen, setRightOpen] = useState(true);

    const [sites, setSites] = useState<KdmpSite[]>([]);
    const [counts, setCounts] = useState<KdmpListCounts>(EMPTY_COUNTS);
    const [loadingList, setLoadingList] = useState(true);

    const [selectedNik, setSelectedNik] = useState<string | null>(null);
    const [activeSite, setActiveSite] = useState<KdmpSite | null>(null);
    const [photos, setPhotos] = useState<KdmpPhotoItem[]>([]);
    const [loadingDetail, setLoadingDetail] = useState(false);

    const [photoIndex, setPhotoIndex] = useState(0);
    const [checkedIds, setCheckedIds] = useState<Set<number>>(new Set());
    const [zoom, setZoom] = useState(1);
    const [rotation, setRotation] = useState(0);

    // Unified right-panel draft (Inspect + Review)
    const [draftCategory, setDraftCategory] = useState('');
    const [draftVillage, setDraftVillage] = useState('');
    const [draftDistrict, setDraftDistrict] = useState('');
    const [draftSiteStatus, setDraftSiteStatus] = useState<KdmpStatus>('Done');
    const [draftReason, setDraftReason] = useState('');

    const [deciding, setDeciding] = useState(false);
    const [savingSite, setSavingSite] = useState(false);
    const [collageOpen, setCollageOpen] = useState(false);
    const [buildingCollage, setBuildingCollage] = useState(false);
    const [sampleLightboxOpen, setSampleLightboxOpen] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const locationSuggestions = useLocationSuggestions(viewMode === 'workspace' && Boolean(activeSite));
    const { samples: allSopSamples, available: hasSopSamples } = useSopSamples(viewMode === 'workspace');

    useEffect(() => {
        const timer = window.setTimeout(() => setDebouncedSearch(searchText.trim()), 250);
        return () => window.clearTimeout(timer);
    }, [searchText]);

    const loadSites = useCallback(async (showSpinner = false) => {
        if (showSpinner) setLoadingList(true);
        try {
            const res = await fetchKdmpList({
                search: debouncedSearch || undefined,
                status: statusFilter,
                hasPhotos: exceptionsOnly ? 'yes' : 'all',
                limit: 200,
                offset: 0,
            });
            setSites(res.sites);
            setCounts(res.counts || EMPTY_COUNTS);
            setSelectedNik((prev) => {
                if (prev && res.sites.some((s) => s.nikKdmp === prev)) return prev;
                const firstWithPhotos = res.sites.find((s) => s.photoCount > 0);
                return firstWithPhotos?.nikKdmp || res.sites[0]?.nikKdmp || null;
            });
        } catch (err: unknown) {
            onNotify(err instanceof Error ? err.message : 'Failed to load sites', 'error');
        } finally {
            setLoadingList(false);
        }
    }, [debouncedSearch, statusFilter, exceptionsOnly, onNotify]);

    useEffect(() => {
        if (viewMode === 'workspace') {
            void loadSites(true);
        }
    }, [viewMode, loadSites]);

    useEffect(() => {
        if (viewMode === 'workspace' && kdmpRevision > 0) {
            void loadSites(false);
        }
    }, [kdmpRevision, viewMode, loadSites]);

    const loadSiteDetail = useCallback(async (nik: string) => {
        setLoadingDetail(true);
        setError(null);
        setCheckedIds(new Set());
        try {
            const res = await fetchKdmpDetail(nik);
            setActiveSite(res.site);
            setPhotos(res.photos);
            setDraftSiteStatus(res.site.status === 'Waiting' ? 'Done' : res.site.status);
            setDraftReason(res.site.reason || '');
            setDraftVillage(res.site.desa || '');
            setDraftDistrict(res.site.kecamatan || '');
            setPhotoIndex((prev) => (prev < res.photos.length ? prev : 0));
            setZoom(1);
            setRotation(0);
        } catch (err: unknown) {
            setError(err instanceof Error ? err.message : 'Failed to load site photos');
        } finally {
            setLoadingDetail(false);
        }
    }, []);

    useEffect(() => {
        if (viewMode === 'workspace' && selectedNik) {
            setPhotoIndex(0);
            void loadSiteDetail(selectedNik);
        } else if (!selectedNik) {
            setActiveSite(null);
            setPhotos([]);
        }
    }, [selectedNik, viewMode, loadSiteDetail]);

    const visiblePhotos = useMemo(() => {
        if (!exceptionsOnly) return photos;
        return photos.filter(
            (p) => p.validationStatus === 'needs_review' || p.validationStatus === 'pending' || p.validationStatus === 'error'
        );
    }, [photos, exceptionsOnly]);

    const activePhoto = visiblePhotos[photoIndex] || null;

    useEffect(() => {
        setDraftCategory(activePhoto?.sopCategory || '');
        setZoom(1);
        setRotation(0);
    }, [activePhoto?.id, activePhoto?.sopCategory]);

    // Approved 34-SOP quota count for the active site
    const approvedCount = useMemo(
        () => photos.filter((p) => p.validationStatus === 'validated').length,
        [photos]
    );
    const rejectedCount = useMemo(
        () => photos.filter((p) => p.validationStatus === 'rejected').length,
        [photos]
    );
    const progressPct = Math.min(100, Math.round((approvedCount / Math.max(1, SOP_TOTAL_REQUIRED_PHOTOS)) * 100));

    const handleVillageChange = (nextVillage: string) => {
        setDraftVillage(nextVillage);
        if (!draftDistrict.trim() && nextVillage.trim()) {
            const match = locationSuggestions.villageToDistrict[nextVillage.trim().toLowerCase()];
            if (match) setDraftDistrict(match);
        }
    };

    const handleDecideBatch = useCallback(async (ids: number[], action: 'approve' | 'reject') => {
        if (!activeSite || ids.length === 0 || deciding) return;
        setDeciding(true);
        setError(null);
        try {
            // Single WA photo with edited SOP category/location saves metadata through submitPhotoDecision too
            const singleTarget = ids.length === 1 ? photos.find((p) => p.id === ids[0]) : null;
            const hasMetaEdit =
                singleTarget &&
                singleTarget.source === 'whatsapp' &&
                singleTarget.batchId &&
                singleTarget.waFilename &&
                (draftCategory !== (singleTarget.sopCategory || '') ||
                    draftVillage.trim() !== (activeSite.desa || '') ||
                    draftDistrict.trim() !== (activeSite.kecamatan || ''));

            if (singleTarget && hasMetaEdit) {
                await submitInspectorDecision({
                    batchId: singleTarget.batchId!,
                    filename: singleTarget.waFilename!,
                    action,
                    sopCategory: draftCategory || undefined,
                    village: draftVillage.trim() || undefined,
                    district: draftDistrict.trim() || undefined,
                    reviewNote: draftReason.trim() || undefined,
                });
                const refreshed = await fetchKdmpDetail(activeSite.nikKdmp);
                setActiveSite(refreshed.site);
                setPhotos(refreshed.photos);
                setDraftSiteStatus(refreshed.site.status === 'Waiting' ? 'Done' : refreshed.site.status);
                onNotify(
                    action === 'approve'
                        ? `Approved ${singleTarget.filename}.`
                        : `Rejected ${singleTarget.filename}.`,
                    'success'
                );
            } else {
                const res = await decideKdmpPhotos(activeSite.nikKdmp, {
                    photoIds: ids,
                    action,
                    reviewNote: draftReason.trim(),
                });
                setActiveSite(res.site);
                setPhotos(res.photos);
                setDraftSiteStatus(res.site.status === 'Waiting' ? 'Done' : res.site.status);
                setCheckedIds((prev) => {
                    const next = new Set(prev);
                    for (const id of ids) next.delete(id);
                    return next;
                });
                onNotify(res.message, res.failedCount > 0 ? 'info' : 'success');
            }

            // Smooth auto-advance to next photo after single decision & enable Undo snackbar
            if (ids.length === 1) {
                const decidedPhoto = photos.find((p) => p.id === ids[0]);
                if (decidedPhoto) {
                    setUndoState({
                        nikKdmp: activeSite.nikKdmp,
                        photoId: decidedPhoto.id,
                        filename: decidedPhoto.filename,
                        prevAction: action === 'approve' ? 'reject' : 'approve',
                        actionLabel:
                            action === 'approve'
                                ? isId
                                    ? 'Disetujui'
                                    : 'Approved'
                                : isId
                                  ? 'Ditolak'
                                  : 'Rejected',
                    });
                }
                if (photoIndex < visiblePhotos.length - 1) {
                    setPhotoIndex((i) => Math.min(visiblePhotos.length - 1, i + 1));
                }
            }
            void loadSites(false);
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : 'Decision failed.';
            setError(msg);
            onNotify(msg, 'error');
        } finally {
            setDeciding(false);
        }
    }, [activeSite, deciding, photos, draftCategory, draftVillage, draftDistrict, draftReason, photoIndex, visiblePhotos.length, isId, loadSites, onNotify]);

    const handleUndoDecision = useCallback(async () => {
        if (!undoState) return;
        const snap = undoState;
        setUndoState(null);
        try {
            const res = await decideKdmpPhotos(snap.nikKdmp, {
                photoIds: [snap.photoId],
                action: snap.prevAction,
                reviewNote: '',
            });
            if (activeSite?.nikKdmp === snap.nikKdmp) {
                setActiveSite(res.site);
                setPhotos(res.photos);
                setDraftSiteStatus(res.site.status === 'Waiting' ? 'Done' : res.site.status);
            }
            onNotify(
                isId ? `${snap.filename} dikembalikan.` : `Undid decision for ${snap.filename}.`,
                'info'
            );
            void loadSites(false);
        } catch (err: unknown) {
            onNotify(err instanceof Error ? err.message : 'Undo failed.', 'error');
        }
    }, [undoState, activeSite?.nikKdmp, isId, loadSites, onNotify]);

    const handleSaveSite = async () => {
        if (!activeSite || savingSite) return;
        setSavingSite(true);
        setError(null);
        try {
            const res = await validateKdmp(activeSite.nikKdmp, {
                status: draftSiteStatus,
                reason: draftReason.trim(),
            });
            setActiveSite(res.site);
            setPhotos(res.photos);
            onNotify(res.message, 'success');
            void loadSites(false);
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : 'Failed to save verification.';
            setError(msg);
            onNotify(msg, 'error');
        } finally {
            setSavingSite(false);
        }
    };

    const handleOpenCollage = async () => {
        if (!activeSite) return;
        setCollageOpen(true);
        if (!activeSite.hasCollage && photos.length > 0) {
            setBuildingCollage(true);
            try {
                const res = await regenerateKdmpCollage(activeSite.nikKdmp);
                setActiveSite(res.site);
            } catch (err: unknown) {
                onNotify(err instanceof Error ? err.message : 'Failed to build collage.', 'error');
            } finally {
                setBuildingCollage(false);
            }
        }
    };

    // Keyboard shortcuts: Left/Right navigate photos, A Approve, R Reject
    useEffect(() => {
        if (viewMode !== 'workspace' || collageOpen || sampleLightboxOpen) return;
        const onKey = (e: KeyboardEvent) => {
            const tag = (e.target as HTMLElement | null)?.tagName?.toLowerCase();
            if (tag === 'input' || tag === 'textarea' || tag === 'select' || (e.target as HTMLElement)?.isContentEditable) return;
            if (e.key === 'ArrowLeft') setPhotoIndex((i) => Math.max(0, i - 1));
            else if (e.key === 'ArrowRight') setPhotoIndex((i) => Math.min(Math.max(0, visiblePhotos.length - 1), i + 1));
            else if ((e.key === 'a' || e.key === 'A') && activePhoto) void handleDecideBatch([activePhoto.id], 'approve');
            else if ((e.key === 'r' || e.key === 'R') && activePhoto) void handleDecideBatch([activePhoto.id], 'reject');
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [viewMode, collageOpen, sampleLightboxOpen, visiblePhotos.length, activePhoto, handleDecideBatch]);

    const toggleCheck = (id: number) => {
        setCheckedIds((prev) => {
            const next = new Set(prev);
            if (next.has(id)) next.delete(id);
            else next.add(id);
            return next;
        });
    };

    return (
        <Box
            sx={{
                flex: 1,
                minHeight: 0,
                height: '100%',
                display: 'flex',
                flexDirection: 'column',
                gap: 1,
                overflow: 'hidden',
            }}
        >
            {/* Slim Single-Line Workspace Header */}
            <Paper variant="outlined" sx={{ px: 1.5, py: 0.75, borderRadius: 2, flexShrink: 0 }}>
                <Stack direction="row" spacing={1} alignItems="center" justifyContent="space-between" flexWrap="wrap" useFlexGap>
                    <Stack direction="row" spacing={0.75} alignItems="center" flexWrap="wrap" useFlexGap>
                        <ToggleButtonGroup
                            size="small"
                            exclusive
                            value={viewMode}
                            onChange={(_e, val) => val && handleChangeViewMode(val)}
                            sx={{ height: 32 }}
                        >
                            <ToggleButton value="workspace" sx={{ px: 1.25, textTransform: 'none', fontWeight: 700, fontSize: '0.76rem' }}>
                                <ViewColumnOutlinedIcon fontSize="small" sx={{ mr: 0.5 }} />
                                {isId ? 'Ruang Validasi' : 'Validation'}
                            </ToggleButton>
                            <ToggleButton value="table" sx={{ px: 1.25, textTransform: 'none', fontWeight: 700, fontSize: '0.76rem' }}>
                                <TableRowsOutlinedIcon fontSize="small" sx={{ mr: 0.5 }} />
                                {isId ? 'Tabel / Impor' : 'Table / Bulk'}
                            </ToggleButton>
                        </ToggleButtonGroup>

                        {viewMode === 'workspace' && (
                            <>
                                <TextField
                                    size="small"
                                    placeholder={isId ? 'Cari desa atau NIK…' : 'Search village or NIK…'}
                                    value={searchText}
                                    onChange={(e) => setSearchText(e.target.value)}
                                    sx={{ width: { xs: 160, sm: 210 }, '& .MuiInputBase-root': { height: 32 } }}
                                    slotProps={{
                                        input: {
                                            startAdornment: (
                                                <InputAdornment position="start">
                                                    <SearchIcon fontSize="small" color="action" />
                                                </InputAdornment>
                                            ),
                                        },
                                    }}
                                />
                                {(['all', 'Pending', 'Waiting', 'Done'] as const).map((st) => (
                                    <Chip
                                        key={st}
                                        size="small"
                                        clickable
                                        color={statusFilter === st ? 'primary' : 'default'}
                                        variant={statusFilter === st ? 'filled' : 'outlined'}
                                        label={`${st === 'all' ? (isId ? 'Semua' : 'All') : st} (${counts[st] ?? 0})`}
                                        onClick={() => setStatusFilter(st)}
                                        sx={{ height: 26, fontWeight: 600, fontSize: '0.72rem' }}
                                    />
                                ))}
                                <Chip
                                    size="small"
                                    clickable
                                    icon={<FilterListOutlinedIcon sx={{ fontSize: '0.9rem !important' }} />}
                                    color={exceptionsOnly ? 'warning' : 'default'}
                                    variant={exceptionsOnly ? 'filled' : 'outlined'}
                                    label={isId ? 'Perlu Cek Saja' : 'Needs Review'}
                                    onClick={() => setExceptionsOnly((v) => !v)}
                                    sx={{ height: 26, fontWeight: 600, fontSize: '0.72rem' }}
                                />
                            </>
                        )}
                    </Stack>

                    <Stack direction="row" spacing={0.75} alignItems="center">
                        <Button
                            size="small"
                            variant="outlined"
                            color="info"
                            disabled={validating || pendingValidationCount === 0}
                            startIcon={validating ? <CircularProgress size={12} /> : <AutoFixHighOutlinedIcon fontSize="small" />}
                            onClick={onValidatePending}
                            sx={{ height: 30, textTransform: 'none', fontWeight: 700, fontSize: '0.74rem', whiteSpace: 'nowrap' }}
                        >
                            {isId ? `Auto-Cek (${pendingValidationCount})` : `Auto-Validate (${pendingValidationCount})`}
                        </Button>
                    </Stack>
                </Stack>
            </Paper>

            {viewMode === 'table' ? (
                <Box sx={{ flex: 1, minHeight: 0, overflowY: 'auto' }}>
                    <KdmpListPage
                        sheetsConfigured={sheetsConfigured}
                        defaultMasterSheetName={defaultMasterSheetName}
                        defaultDriveSourceUrl={defaultDriveSourceUrl}
                        kdmpRevision={kdmpRevision}
                        onOpenSettings={onOpenSettings}
                        onNotify={onNotify}
                    />
                </Box>
            ) : (
                /* Strictly Viewport-Locked 3-Column Unified Workspace */
                <Box
                    sx={{
                        flex: 1,
                        minHeight: 0,
                        display: 'flex',
                        gap: 1,
                        overflow: 'hidden',
                    }}
                >
                    {/* LEFT: KDMP Sites Queue */}
                    <Paper
                        variant="outlined"
                        sx={{
                            width: { xs: 210, md: 268, xl: 290 },
                            flexShrink: 0,
                            borderRadius: 2,
                            display: 'flex',
                            flexDirection: 'column',
                            overflow: 'hidden',
                            minHeight: 0,
                        }}
                    >
                        <Box sx={{ px: 1.25, py: 0.75, borderBottom: 1, borderColor: 'divider', flexShrink: 0 }}>
                            <Typography variant="caption" fontWeight={700} color="text.secondary" sx={{ letterSpacing: '0.05em' }}>
                                {isId ? `DAFTAR KDMP (${sites.length})` : `KDMP SITES (${sites.length})`}
                            </Typography>
                        </Box>
                        <Box sx={{ flex: 1, minHeight: 0, overflowY: 'auto', p: 0.75, pb: 1.5 }}>
                            {loadingList ? (
                                <Box sx={{ py: 4, textAlign: 'center' }}><CircularProgress size={22} /></Box>
                            ) : sites.length === 0 ? (
                                <Typography variant="caption" color="text.secondary" sx={{ display: 'block', p: 2, textAlign: 'center' }}>
                                    {isId ? 'Tidak ada KDMP cocok.' : 'No matching KDMP sites.'}
                                </Typography>
                            ) : (
                                <Stack spacing={0.6}>
                                    {sites.map((s) => {
                                        const selected = s.nikKdmp === selectedNik;
                                        const dotColor =
                                            s.status === 'Done'
                                                ? 'success.main'
                                                : s.status === 'Pending'
                                                  ? 'warning.main'
                                                  : 'text.disabled';
                                        return (
                                            <Box
                                                key={s.nikKdmp}
                                                onClick={() => setSelectedNik(s.nikKdmp)}
                                                sx={{
                                                    p: 0.85,
                                                    borderRadius: 1.5,
                                                    border: 1,
                                                    borderColor: selected ? 'primary.main' : 'divider',
                                                    bgcolor: selected ? 'action.selected' : 'background.paper',
                                                    cursor: 'pointer',
                                                    '&:hover': { bgcolor: 'action.hover' },
                                                }}
                                            >
                                                <Stack direction="row" spacing={0.75} alignItems="center" justifyContent="space-between">
                                                    <Stack direction="row" spacing={0.6} alignItems="center" sx={{ minWidth: 0 }}>
                                                        <Box sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: dotColor, flexShrink: 0 }} />
                                                        <Typography variant="caption" fontWeight={700} noWrap title={s.namaKdmp}>
                                                            {s.namaKdmp || s.nikKdmp}
                                                        </Typography>
                                                    </Stack>
                                                    <Chip
                                                        size="small"
                                                        label={`${s.photoCount}`}
                                                        sx={{ height: 18, fontSize: '0.62rem', fontWeight: 700, flexShrink: 0 }}
                                                    />
                                                </Stack>
                                                <Typography variant="caption" color="text.secondary" noWrap display="block" sx={{ fontFamily: MONO_FONT, fontSize: '0.62rem', mt: 0.2 }}>
                                                    {s.nikKdmp}
                                                </Typography>
                                                {s.reason && (
                                                    <Typography variant="caption" color="text.secondary" noWrap display="block" sx={{ fontSize: '0.64rem', mt: 0.15 }}>
                                                        {s.reason}
                                                    </Typography>
                                                )}
                                            </Box>
                                        );
                                    })}
                                </Stack>
                            )}
                        </Box>
                    </Paper>

                    {/* CENTER: Viewport-Locked Photo Canvas + Compact Thumbnail Strip */}
                    <Box
                        sx={{
                            flex: 1,
                            minWidth: 0,
                            minHeight: 0,
                            display: 'flex',
                            flexDirection: 'column',
                            gap: 0.75,
                            overflow: 'hidden',
                        }}
                    >
                        {/* Dark Zoomable Stage */}
                        <Paper
                            variant="outlined"
                            sx={{
                                flex: 1,
                                minHeight: 0,
                                borderRadius: 2,
                                bgcolor: '#0b1017',
                                color: '#f8fafc',
                                position: 'relative',
                                overflow: 'hidden',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                            }}
                        >
                            {loadingDetail ? (
                                <CircularProgress size={28} sx={{ color: '#94a3b8' }} />
                            ) : !activePhoto ? (
                                <Typography variant="body2" sx={{ color: '#94a3b8', px: 2, textAlign: 'center' }}>
                                    {activeSite
                                        ? exceptionsOnly && photos.length > 0
                                            ? isId
                                                ? 'Semua foto di KDMP ini sudah bersih — tidak ada pengecualian!'
                                                : 'All photos in this KDMP are clear — zero exceptions!'
                                            : isId
                                              ? 'Belum ada foto untuk KDMP ini.'
                                              : 'No photos linked to this KDMP yet.'
                                        : isId
                                          ? 'Pilih salah satu KDMP di panel kiri.'
                                          : 'Select a KDMP site from the left panel.'}
                                </Typography>
                            ) : (
                                <>
                                    <Box
                                        component="img"
                                        src={activePhoto.imageUrl}
                                        alt={activePhoto.filename}
                                        sx={{
                                            maxWidth: '100%',
                                            maxHeight: '100%',
                                            width: 'auto',
                                            height: 'auto',
                                            objectFit: 'contain',
                                            transform: `scale(${zoom}) rotate(${rotation}deg)`,
                                            transition: 'transform 140ms ease',
                                            userSelect: 'none',
                                        }}
                                    />

                                    {/* Top Overlay Info */}
                                    <Stack
                                        direction="row"
                                        spacing={0.75}
                                        alignItems="center"
                                        sx={{ position: 'absolute', top: 10, left: 12, right: 12, pointerEvents: 'none' }}
                                    >
                                        <Chip
                                            size="small"
                                            label={`${photoIndex + 1} / ${visiblePhotos.length} · ${activePhoto.source === 'drive' ? 'Drive' : 'WA'}`}
                                            sx={{ bgcolor: 'rgba(15,23,42,0.78)', color: '#f8fafc', fontWeight: 700, fontFamily: MONO_FONT, fontSize: '0.68rem' }}
                                        />
                                        <Typography variant="caption" noWrap sx={{ color: '#e2e8f0', fontFamily: MONO_FONT, bgcolor: 'rgba(15,23,42,0.68)', px: 0.85, py: 0.25, borderRadius: 1 }}>
                                            {activePhoto.filename}
                                        </Typography>
                                        {activePhoto.validationStatus && activePhoto.validationStatus !== 'pending' && (
                                            <Chip
                                                size="small"
                                                color={
                                                    activePhoto.validationStatus === 'validated'
                                                        ? 'success'
                                                        : activePhoto.validationStatus === 'rejected'
                                                          ? 'error'
                                                          : 'warning'
                                                }
                                                label={
                                                    activePhoto.validationStatus === 'validated'
                                                        ? 'Approved'
                                                        : activePhoto.validationStatus === 'rejected'
                                                          ? 'Rejected'
                                                          : 'Needs Review'
                                                }
                                                sx={{ fontWeight: 700, fontSize: '0.66rem', height: 22 }}
                                            />
                                        )}
                                    </Stack>

                                    {/* Prev / Next Chevrons */}
                                    {visiblePhotos.length > 1 && (
                                        <>
                                            <IconButton
                                                disabled={photoIndex <= 0}
                                                onClick={() => setPhotoIndex((i) => Math.max(0, i - 1))}
                                                sx={{ position: 'absolute', left: 10, bgcolor: 'rgba(15,23,42,0.72)', color: '#fff', '&:hover': { bgcolor: 'rgba(15,23,42,0.9)' } }}
                                            >
                                                <ChevronLeftIcon />
                                            </IconButton>
                                            <IconButton
                                                disabled={photoIndex >= visiblePhotos.length - 1}
                                                onClick={() => setPhotoIndex((i) => Math.min(visiblePhotos.length - 1, i + 1))}
                                                sx={{ position: 'absolute', right: 10, bgcolor: 'rgba(15,23,42,0.72)', color: '#fff', '&:hover': { bgcolor: 'rgba(15,23,42,0.9)' } }}
                                            >
                                                <ChevronRightIcon />
                                            </IconButton>
                                        </>
                                    )}

                                    {/* Bottom Zoom / Rotate Controls */}
                                    <Stack
                                        direction="row"
                                        spacing={0.5}
                                        alignItems="center"
                                        sx={{ position: 'absolute', bottom: 10, bgcolor: 'rgba(15,23,42,0.8)', borderRadius: 99, px: 1, py: 0.25 }}
                                    >
                                        <IconButton size="small" sx={{ color: '#e2e8f0' }} onClick={() => setZoom((z) => Math.max(1, Number((z - 0.5).toFixed(1))))}>
                                            <ZoomOutIcon fontSize="small" />
                                        </IconButton>
                                        <Typography variant="caption" sx={{ color: '#e2e8f0', fontFamily: MONO_FONT, minWidth: 38, textAlign: 'center' }}>
                                            {Math.round(zoom * 100)}%
                                        </Typography>
                                        <IconButton size="small" sx={{ color: '#e2e8f0' }} onClick={() => setZoom((z) => Math.min(4, Number((z + 0.5).toFixed(1))))}>
                                            <ZoomInIcon fontSize="small" />
                                        </IconButton>
                                        <IconButton size="small" sx={{ color: '#e2e8f0' }} onClick={() => setRotation((r) => (r - 90 + 360) % 360)}>
                                            <RotateLeftIcon fontSize="small" />
                                        </IconButton>
                                        <IconButton size="small" sx={{ color: '#e2e8f0' }} onClick={() => setRotation((r) => (r + 90) % 360)}>
                                            <RotateRightIcon fontSize="small" />
                                        </IconButton>
                                    </Stack>
                                </>
                            )}
                        </Paper>

                        {/* Compact Bottom Thumbnail Strip + Batch Actions */}
                        {visiblePhotos.length > 0 && (
                            <Paper variant="outlined" sx={{ px: 1, py: 0.65, borderRadius: 2, flexShrink: 0 }}>
                                {checkedIds.size > 0 && (
                                    <Stack direction="row" spacing={0.75} alignItems="center" justifyContent="space-between" sx={{ mb: 0.6 }}>
                                        <Typography variant="caption" fontWeight={700}>
                                            {checkedIds.size} {isId ? 'foto dipilih' : 'photo(s) selected'}
                                        </Typography>
                                        <Stack direction="row" spacing={0.6}>
                                            <Button
                                                size="small"
                                                variant="contained"
                                                color="success"
                                                disabled={deciding}
                                                startIcon={<CheckIcon fontSize="small" />}
                                                onClick={() => void handleDecideBatch(Array.from(checkedIds), 'approve')}
                                                sx={{ py: 0.15, px: 1.1, fontSize: '0.7rem', whiteSpace: 'nowrap' }}
                                            >
                                                {isId ? `Setujui (${checkedIds.size})` : `Approve (${checkedIds.size})`}
                                            </Button>
                                            <Button
                                                size="small"
                                                variant="contained"
                                                color="error"
                                                disabled={deciding}
                                                startIcon={<CloseIcon fontSize="small" />}
                                                onClick={() => void handleDecideBatch(Array.from(checkedIds), 'reject')}
                                                sx={{ py: 0.15, px: 1.1, fontSize: '0.7rem', whiteSpace: 'nowrap' }}
                                            >
                                                {isId ? `Tolak (${checkedIds.size})` : `Reject (${checkedIds.size})`}
                                            </Button>
                                            <Button size="small" color="inherit" onClick={() => setCheckedIds(new Set())} sx={{ py: 0.15, fontSize: '0.7rem' }}>
                                                Clear
                                            </Button>
                                        </Stack>
                                    </Stack>
                                )}
                                <Stack direction="row" spacing={0.65} sx={{ overflowX: 'auto', pb: 0.25 }}>
                                    {visiblePhotos.map((p, idx) => {
                                        const isCur = idx === photoIndex;
                                        const isChecked = checkedIds.has(p.id);
                                        const isApp = p.validationStatus === 'validated';
                                        const isRej = p.validationStatus === 'rejected';
                                        return (
                                            <Box
                                                key={p.id}
                                                onClick={() => setPhotoIndex(idx)}
                                                sx={{
                                                    position: 'relative',
                                                    width: 72,
                                                    height: 54,
                                                    flexShrink: 0,
                                                    borderRadius: 1.25,
                                                    overflow: 'hidden',
                                                    border: 2,
                                                    borderColor: isCur ? 'primary.main' : isRej ? 'error.main' : isApp ? 'success.main' : 'divider',
                                                    opacity: isRej ? 0.55 : 1,
                                                    cursor: 'pointer',
                                                    bgcolor: '#0b1017',
                                                }}
                                            >
                                                <Box
                                                    component="img"
                                                    src={p.thumbUrl || p.imageUrl}
                                                    alt={p.filename}
                                                    loading="lazy"
                                                    sx={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block', filter: isRej ? 'grayscale(0.8)' : 'none' }}
                                                />
                                                <Checkbox
                                                    size="small"
                                                    checked={isChecked}
                                                    onClick={(e) => {
                                                        e.stopPropagation();
                                                        toggleCheck(p.id);
                                                    }}
                                                    sx={{
                                                        position: 'absolute',
                                                        top: 1,
                                                        left: 1,
                                                        p: 0.1,
                                                        bgcolor: 'rgba(15,23,42,0.7)',
                                                        color: '#fff',
                                                        borderRadius: 0.5,
                                                        '&.Mui-checked': { color: '#60a5fa' },
                                                    }}
                                                />
                                            </Box>
                                        );
                                    })}
                                </Stack>
                            </Paper>
                        )}
                    </Box>

                    {/* RIGHT: Combined Inspect + Validate + Review Panel (collapsible, pinned footer) */}
                    {rightOpen ? (
                        <Paper
                            variant="outlined"
                            sx={{
                                width: { xs: 280, md: 326, xl: 344 },
                                flexShrink: 0,
                                borderRadius: 2,
                                display: 'flex',
                                flexDirection: 'column',
                                overflow: 'hidden',
                                minHeight: 0,
                            }}
                        >
                            <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ px: 1.25, py: 0.65, borderBottom: 1, borderColor: 'divider', flexShrink: 0 }}>
                                <Typography variant="caption" fontWeight={700} color="text.secondary" sx={{ letterSpacing: '0.04em' }}>
                                    {isId ? 'INSPEKSI · VALIDASI · REVIEW' : 'INSPECT · VALIDATE · REVIEW'}
                                </Typography>
                                <Tooltip title="Collapse panel" arrow>
                                    <IconButton size="small" onClick={() => setRightOpen(false)} sx={{ p: 0.3 }}>
                                        <ChevronRightIcon fontSize="small" />
                                    </IconButton>
                                </Tooltip>
                            </Stack>

                            {/* Scrollable Middle Body */}
                            <Box sx={{ flex: 1, minHeight: 0, overflowY: 'auto', p: 1.25 }}>
                                <Stack spacing={1.25}>
                                    {error && <Alert severity="error" sx={{ py: 0.25, fontSize: '0.75rem' }}>{error}</Alert>}

                                    {/* 1. Inspect Current Photo */}
                                    <Box>
                                        <Typography variant="caption" fontWeight={700} color="text.secondary">
                                            {isId ? 'Kategori Foto' : 'Photo Category'}
                                        </Typography>
                                        <Stack direction="row" spacing={0.6} alignItems="center" sx={{ mt: 0.5 }}>
                                            <FormControl size="small" fullWidth>
                                                <Select
                                                    displayEmpty
                                                    value={draftCategory}
                                                    disabled={!activePhoto}
                                                    onChange={(e) => setDraftCategory(String(e.target.value))}
                                                >
                                                    <MenuItem value=""><em>{isId ? 'Belum diklasifikasi' : 'Unclassified'}</em></MenuItem>
                                                    {SOP_CATEGORY_OPTIONS.map((opt) => (
                                                        <MenuItem key={opt.id} value={opt.id}>
                                                            {sopLabel(opt.id)}
                                                            {opt.minExpectedCount > 0 ? ` (${opt.minExpectedCount})` : ''}
                                                        </MenuItem>
                                                    ))}
                                                </Select>
                                            </FormControl>
                                            {hasSopSamples && (
                                                <Tooltip title={isId ? 'Contoh SOP' : 'View SOP example'} arrow>
                                                    <IconButton size="small" color="primary" onClick={() => setSampleLightboxOpen(true)} sx={{ border: 1, borderColor: 'divider', borderRadius: 1.5, width: 38, height: 38, flexShrink: 0 }}>
                                                        <PhotoLibraryOutlinedIcon fontSize="small" />
                                                    </IconButton>
                                                </Tooltip>
                                            )}
                                        </Stack>
                                    </Box>

                                    <Stack spacing={0.9}>
                                        <LocationAutocomplete
                                            label={isId ? 'Desa / Kelurahan' : 'Village (Desa)'}
                                            value={draftVillage}
                                            options={locationSuggestions.villages}
                                            onChange={handleVillageChange}
                                        />
                                        <LocationAutocomplete
                                            label={isId ? 'Kecamatan' : 'District (Kecamatan)'}
                                            value={draftDistrict}
                                            options={locationSuggestions.districts}
                                            onChange={setDraftDistrict}
                                        />
                                    </Stack>

                                    <Divider />

                                    {/* 2. Site Progress & Review */}
                                    <Box sx={{ p: 1, borderRadius: 1.5, bgcolor: 'action.hover', border: 1, borderColor: 'divider' }}>
                                        <Stack direction="row" justifyContent="space-between" alignItems="center">
                                            <Typography variant="caption" fontWeight={700}>
                                                {approvedCount}/{SOP_TOTAL_REQUIRED_PHOTOS} {isId ? 'disetujui' : 'approved'}
                                                {rejectedCount > 0 ? ` · ${rejectedCount} rejected` : ''}
                                            </Typography>
                                            <Typography variant="caption" fontWeight={700} color={progressPct >= 100 ? 'success.main' : 'primary.main'}>
                                                {progressPct}%
                                            </Typography>
                                        </Stack>
                                        <LinearProgress
                                            variant="determinate"
                                            value={progressPct}
                                            color={progressPct >= 100 ? 'success' : 'primary'}
                                            sx={{ height: 6, borderRadius: 99, mt: 0.5 }}
                                        />
                                    </Box>

                                    <Box>
                                        <Typography variant="caption" fontWeight={700} color="text.secondary">
                                            {isId ? 'Status Akhir KDMP' : 'KDMP Site Status'}
                                        </Typography>
                                        <Stack direction="row" spacing={0.5} sx={{ mt: 0.5 }}>
                                            {(['Done', 'Pending', 'Waiting'] as KdmpStatus[]).map((st) => {
                                                const active = draftSiteStatus === st;
                                                return (
                                                    <Button
                                                        key={st}
                                                        fullWidth
                                                        size="small"
                                                        variant={active ? 'contained' : 'outlined'}
                                                        color={st === 'Done' ? 'success' : st === 'Pending' ? 'warning' : 'inherit'}
                                                        startIcon={
                                                            st === 'Done' ? (
                                                                <CheckCircleOutlineIcon sx={{ fontSize: '0.9rem !important' }} />
                                                            ) : st === 'Pending' ? (
                                                                <PendingActionsOutlinedIcon sx={{ fontSize: '0.9rem !important' }} />
                                                            ) : (
                                                                <HourglassEmptyIcon sx={{ fontSize: '0.9rem !important' }} />
                                                            )
                                                        }
                                                        onClick={() => setDraftSiteStatus(st)}
                                                        sx={{ fontSize: '0.7rem', py: 0.4, px: 0.5, whiteSpace: 'nowrap' }}
                                                    >
                                                        {st}
                                                    </Button>
                                                );
                                            })}
                                        </Stack>
                                    </Box>

                                    <Stack direction="row" spacing={0.4} flexWrap="wrap" useFlexGap>
                                        {quickReasons.map((chip) => (
                                            <Chip
                                                key={chip}
                                                size="small"
                                                clickable
                                                variant="outlined"
                                                label={chip}
                                                onClick={() =>
                                                    setDraftReason((prev) =>
                                                        prev.trim() ? `${prev.trim()}, ${chip}` : chip
                                                    )
                                                }
                                                sx={{ height: 20, fontSize: '0.64rem' }}
                                            />
                                        ))}
                                    </Stack>

                                    <TextField
                                        size="small"
                                        fullWidth
                                        multiline
                                        minRows={2}
                                        label={isId ? 'Catatan / Alasan' : 'Reason / Remark'}
                                        value={draftReason}
                                        onChange={(e) => setDraftReason(e.target.value)}
                                    />

                                    <Stack direction="row" spacing={0.75}>
                                        <Button
                                            fullWidth
                                            size="small"
                                            variant="outlined"
                                            disabled={!activeSite || savingSite}
                                            startIcon={savingSite ? <CircularProgress size={12} /> : <SaveIcon fontSize="small" />}
                                            onClick={() => void handleSaveSite()}
                                            sx={{ fontSize: '0.72rem', fontWeight: 700, whiteSpace: 'nowrap' }}
                                        >
                                            {isId ? 'Simpan Status' : 'Save Site'}
                                        </Button>
                                        <Tooltip title={isId ? 'Lihat Kolase' : 'Preview Collage'} arrow>
                                            <IconButton
                                                size="small"
                                                disabled={!activeSite}
                                                onClick={() => void handleOpenCollage()}
                                                sx={{ border: 1, borderColor: 'divider', borderRadius: 1.5, width: 34, height: 34, flexShrink: 0 }}
                                            >
                                                <CollectionsOutlinedIcon fontSize="small" />
                                            </IconButton>
                                        </Tooltip>
                                    </Stack>
                                </Stack>
                            </Box>

                            {/* Pinned Single-Line Approve / Reject Footer */}
                            <Box sx={{ px: 1.25, py: 0.9, borderTop: 1, borderColor: 'divider', bgcolor: 'background.paper', flexShrink: 0 }}>
                                <Stack direction="row" spacing={0.75}>
                                    <Tooltip title="Approve photo (A)" arrow>
                                        <Box sx={{ flex: 1 }}>
                                            <Button
                                                fullWidth
                                                size="small"
                                                variant="contained"
                                                color="success"
                                                disabled={!activePhoto || deciding}
                                                startIcon={deciding ? <CircularProgress size={13} color="inherit" /> : <CheckIcon fontSize="small" />}
                                                onClick={() => activePhoto && void handleDecideBatch([activePhoto.id], 'approve')}
                                                sx={{ height: 36, fontWeight: 700, whiteSpace: 'nowrap' }}
                                            >
                                                {isId ? 'Setujui' : 'Approve'}
                                            </Button>
                                        </Box>
                                    </Tooltip>
                                    <Tooltip title="Reject photo (R)" arrow>
                                        <Box sx={{ flex: 1 }}>
                                            <Button
                                                fullWidth
                                                size="small"
                                                variant="contained"
                                                color="error"
                                                disabled={!activePhoto || deciding}
                                                startIcon={<CloseIcon fontSize="small" />}
                                                onClick={() => activePhoto && void handleDecideBatch([activePhoto.id], 'reject')}
                                                sx={{ height: 36, fontWeight: 700, whiteSpace: 'nowrap' }}
                                            >
                                                {isId ? 'Tolak' : 'Reject'}
                                            </Button>
                                        </Box>
                                    </Tooltip>
                                </Stack>
                            </Box>
                        </Paper>
                    ) : (
                        <Paper
                            variant="outlined"
                            onClick={() => setRightOpen(true)}
                            sx={{ width: 34, flexShrink: 0, borderRadius: 2, display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', '&:hover': { bgcolor: 'action.hover' } }}
                        >
                            <ChevronLeftIcon fontSize="small" color="action" />
                        </Paper>
                    )}
                </Box>
            )}

            {/* Collage Preview Modal */}
            <Dialog open={collageOpen} onClose={() => setCollageOpen(false)} maxWidth="lg" fullWidth>
                <DialogTitle sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', py: 1 }}>
                    <Typography variant="subtitle2" fontWeight={700}>
                        {activeSite?.namaKdmp || activeSite?.nikKdmp} — {isId ? 'Gambar Gabungan' : 'Combined Collage'}
                    </Typography>
                    <IconButton size="small" onClick={() => setCollageOpen(false)}><CloseIcon fontSize="small" /></IconButton>
                </DialogTitle>
                <DialogContent dividers sx={{ textAlign: 'center', bgcolor: 'background.default' }}>
                    {buildingCollage ? (
                        <Box sx={{ py: 6 }}><CircularProgress /></Box>
                    ) : activeSite?.hasCollage && activeSite.collageUrl ? (
                        <Box component="img" src={activeSite.collageUrl} alt="Combined collage" sx={{ maxWidth: '100%', borderRadius: 1.5 }} />
                    ) : (
                        <Typography variant="body2" color="text.secondary" sx={{ py: 4 }}>
                            {isId ? 'Belum ada kolase.' : 'No combined image yet.'}
                        </Typography>
                    )}
                </DialogContent>
            </Dialog>

            <SopSampleLightbox
                open={sampleLightboxOpen}
                allSamples={allSopSamples}
                categoryId={draftCategory && draftCategory !== 'non_sop' ? draftCategory : null}
                onClose={() => setSampleLightboxOpen(false)}
            />

            <Snackbar
                open={Boolean(undoState)}
                autoHideDuration={5000}
                onClose={() => setUndoState(null)}
                anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
                message={
                    undoState
                        ? `${undoState.actionLabel}: ${undoState.filename}`
                        : ''
                }
                action={
                    <Button
                        color="warning"
                        size="small"
                        onClick={() => void handleUndoDecision()}
                    >
                        {isId ? 'Urungkan' : 'Undo'}
                    </Button>
                }
            />
        </Box>
    );
}
