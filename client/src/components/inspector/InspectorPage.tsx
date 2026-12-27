import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
    Alert,
    Box,
    Button,
    Checkbox,
    Chip,
    CircularProgress,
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
    TextField,
    Tooltip,
    Typography,
} from '@mui/material';
import AutoFixHighOutlinedIcon from '@mui/icons-material/AutoFixHighOutlined';
import CheckCircleOutlineIcon from '@mui/icons-material/CheckCircleOutline';
import CloseIcon from '@mui/icons-material/Close';
import RefreshIcon from '@mui/icons-material/Refresh';
import ScienceOutlinedIcon from '@mui/icons-material/ScienceOutlined';
import SearchIcon from '@mui/icons-material/Search';
import ViewSidebarOutlinedIcon from '@mui/icons-material/ViewSidebarOutlined';
import WarningAmberIcon from '@mui/icons-material/WarningAmber';
import {
    bulkInspectorAction,
    fetchInspectorPhotos,
    reanalyzeInspectorPhoto,
    submitInspectorDecision,
} from '../../api';
import { getSopCategoryShortLabel, SOP_CATEGORY_OPTIONS } from '../../constants/defaults';
import { useI18n } from '../../i18n/I18nContext';
import type { TranslationKey } from '../../i18n/translations';
import { MONO_FONT } from '../../theme';
import type {
    InspectorPhotoItem,
    InspectorPhotosCounts,
    InspectorStatusFilter,
    InspectorTarget,
    WatcherSnapshot,
} from '../../types';
import {
    buildDocAuditPayload,
    InspectorDetailPane,
    type InspectorDraftValues,
} from './InspectorDetailPane';
import { LocalPhotoTesterDialog } from './LocalPhotoTesterDialog';
import { PhotoCanvasViewer } from './PhotoCanvasViewer';

interface InspectorPageProps {
    snapshot: WatcherSnapshot | null;
    target?: InspectorTarget | null;
    onNotify: (message: string, severity?: 'success' | 'error' | 'info') => void;
}

const EMPTY_COUNTS: InspectorPhotosCounts = {
    all: 0,
    pending: 0,
    needs_review: 0,
    rejected: 0,
    validated: 0,
    doc_warnings: 0,
    unreviewed: 0,
};

const FILTER_CHIPS: Array<{
    id: InspectorStatusFilter;
    label: string;
    color?: 'default' | 'primary' | 'success' | 'warning' | 'error' | 'info';
}> = [
    { id: 'all', label: 'All', color: 'primary' },
    { id: 'needs_review', label: 'Needs Review', color: 'warning' },
    { id: 'rejected', label: 'Rejected', color: 'error' },
    { id: 'pending', label: 'Pending', color: 'default' },
    { id: 'doc_warnings', label: 'Doc-1', color: 'warning' },
    { id: 'validated', label: 'Validated', color: 'success' },
    { id: 'unreviewed', label: 'Unreviewed', color: 'info' },
];

function photoKey(p: { batchId: string; filename: string }): string {
    return `${p.batchId}::${p.filename}`;
}

export function InspectorPage({ snapshot, target, onNotify }: InspectorPageProps) {
    const { t, sopLabel } = useI18n();
    const [statusFilter, setStatusFilter] = useState<InspectorStatusFilter>('all');
    const [groupFilter, setGroupFilter] = useState<string>('');
    const [sopFilter, setSopFilter] = useState<string>('');
    const [searchText, setSearchText] = useState<string>('');
    const [debouncedSearch, setDebouncedSearch] = useState<string>('');
    const [autoAdvance, setAutoAdvance] = useState<boolean>(true);
    const [queueOpen, setQueueOpen] = useState<boolean>(true);
    const [testerOpen, setTesterOpen] = useState<boolean>(false);

    const [photos, setPhotos] = useState<InspectorPhotoItem[]>([]);
    const [counts, setCounts] = useState<InspectorPhotosCounts>(EMPTY_COUNTS);
    const [loading, setLoading] = useState<boolean>(true);
    const [error, setError] = useState<string | null>(null);

    const [selectedKey, setSelectedKey] = useState<string>('');
    const [checkedKeys, setCheckedKeys] = useState<Set<string>>(new Set());
    const [zoom, setZoom] = useState<number>(1);
    const [rotation, setRotation] = useState<number>(0);
    const [busy, setBusy] = useState<boolean>(false);
    const [reanalyzing, setReanalyzing] = useState<boolean>(false);
    const [bulkBusy, setBulkBusy] = useState<boolean>(false);

    const draftRef = useRef<InspectorDraftValues | null>(null);
    const pendingDeepLinkRef = useRef<string | null>(null);

    useEffect(() => {
        const timer = window.setTimeout(() => setDebouncedSearch(searchText.trim()), 260);
        return () => window.clearTimeout(timer);
    }, [searchText]);

    useEffect(() => {
        if (!target || target.nonce === 0) return;
        if (target.statusFilter) {
            setStatusFilter(target.statusFilter);
        } else if (target.batchId && target.filename) {
            setStatusFilter('all');
        }
        if (target.batchId && target.filename) {
            setGroupFilter('');
            setSopFilter('');
            setSearchText('');
            setDebouncedSearch('');
            const key = `${target.batchId}::${target.filename}`;
            pendingDeepLinkRef.current = key;
            setSelectedKey(key);
        }
    }, [target]);

    const availableGroups = useMemo(() => {
        const set = new Set<string>();
        for (const b of snapshot?.batches || []) {
            if (b.groupName && b.groupName.trim()) set.add(b.groupName.trim());
        }
        return Array.from(set).sort((a, b) => a.localeCompare(b));
    }, [snapshot?.batches]);

    const loadQueue = useCallback(
        async (showSpinner = false) => {
            if (showSpinner) setLoading(true);
            try {
                const res = await fetchInspectorPhotos({
                    status: statusFilter,
                    group: groupFilter || undefined,
                    sopCategory: sopFilter || undefined,
                    search: debouncedSearch || undefined,
                    limit: 500,
                });
                setPhotos(res.photos);
                setCounts(res.counts || EMPTY_COUNTS);
                setError(null);

                setSelectedKey((prev) => {
                    const targetKey = pendingDeepLinkRef.current;
                    if (targetKey && res.photos.some((p) => photoKey(p) === targetKey)) {
                        pendingDeepLinkRef.current = null;
                        return targetKey;
                    }
                    if (prev && res.photos.some((p) => photoKey(p) === prev)) {
                        return prev;
                    }
                    return res.photos.length > 0 ? photoKey(res.photos[0]) : '';
                });
            } catch (err: unknown) {
                setError(err instanceof Error ? err.message : 'Failed to load photo review queue.');
            } finally {
                setLoading(false);
            }
        },
        [statusFilter, groupFilter, sopFilter, debouncedSearch]
    );

    useEffect(() => {
        void loadQueue(true);
    }, [loadQueue]);

    const selectedIndex = useMemo(
        () => photos.findIndex((p) => photoKey(p) === selectedKey),
        [photos, selectedKey]
    );
    const activePhoto = selectedIndex >= 0 ? photos[selectedIndex] : null;

    // Collect sibling photos in the same validated folder (or batch) for the live 34-photo SOP checklist
    const { folderPhotos, folderScopeLabel } = useMemo(() => {
        if (!activePhoto) return { folderPhotos: [] as InspectorPhotoItem[], folderScopeLabel: 'No folder' };
        if (
            activePhoto.validatedFolder &&
            activePhoto.validatedFolder !== '_needs_review' &&
            activePhoto.validatedFolder !== '_rejected'
        ) {
            return {
                folderPhotos: photos.filter((p) => p.validatedFolder === activePhoto.validatedFolder),
                folderScopeLabel: activePhoto.validatedFolder,
            };
        }
        return {
            folderPhotos: photos.filter((p) => p.batchId === activePhoto.batchId),
            folderScopeLabel: activePhoto.folderName || 'Current Batch',
        };
    }, [activePhoto, photos]);

    useEffect(() => {
        setZoom(1);
        setRotation(0);
    }, [selectedKey]);

    const selectIndex = useCallback(
        (idx: number) => {
            if (idx < 0 || idx >= photos.length) return;
            setSelectedKey(photoKey(photos[idx]));
        },
        [photos]
    );

    const handleDecision = useCallback(
        async (action: 'approve' | 'reject' | 'needs_review', draft: InspectorDraftValues) => {
            if (!activePhoto || busy) return;
            setBusy(true);
            const currentIdx = selectedIndex;
            const nextPhotoAfter =
                currentIdx >= 0 && currentIdx + 1 < photos.length
                    ? photoKey(photos[currentIdx + 1])
                    : currentIdx > 0
                      ? photoKey(photos[currentIdx - 1])
                      : '';
            try {
                const res = await submitInspectorDecision({
                    batchId: activePhoto.batchId,
                    filename: activePhoto.filename,
                    action,
                    district: draft.district.trim(),
                    village: draft.village.trim(),
                    lat: draft.lat.trim() === '' ? null : draft.lat.trim(),
                    lng: draft.lng.trim() === '' ? null : draft.lng.trim(),
                    sopCategory: draft.sopCategory || undefined,
                    reviewNote: draft.reviewNote.trim(),
                    docAuditOverride: buildDocAuditPayload(draft),
                    trainModel: true,
                });
                onNotify(res.message || 'Inspection decision saved.', action === 'reject' ? 'info' : 'success');
                if (autoAdvance && nextPhotoAfter) {
                    pendingDeepLinkRef.current = nextPhotoAfter;
                }
                await loadQueue(false);
            } catch (err: unknown) {
                onNotify(err instanceof Error ? err.message : 'Failed to apply decision.', 'error');
            } finally {
                setBusy(false);
            }
        },
        [activePhoto, busy, selectedIndex, photos, autoAdvance, onNotify, loadQueue]
    );

    const handleReanalyze = useCallback(async () => {
        if (!activePhoto || reanalyzing) return;
        setReanalyzing(true);
        try {
            const res = await reanalyzeInspectorPhoto({
                batchId: activePhoto.batchId,
                filename: activePhoto.filename,
            });
            onNotify(res.message || 'Re-analysis complete.', 'success');
            await loadQueue(false);
        } catch (err: unknown) {
            onNotify(err instanceof Error ? err.message : 'Re-analysis failed.', 'error');
        } finally {
            setReanalyzing(false);
        }
    }, [activePhoto, reanalyzing, onNotify, loadQueue]);

    const handleBulkAction = useCallback(
        async (action: 'approve' | 'reject' | 'revalidate' | 'reclassify', { reclassifyPending = false } = {}) => {
            if (bulkBusy) return;
            const selectedItems = photos
                .filter((p) => checkedKeys.has(photoKey(p)))
                .map((p) => ({ batchId: p.batchId, filename: p.filename }));
            if (selectedItems.length === 0 && !(action === 'reclassify' && reclassifyPending)) return;

            setBulkBusy(true);
            try {
                const res = await bulkInspectorAction({
                    items: selectedItems,
                    action,
                    reclassifyPending,
                });
                onNotify(res.message, res.failed > 0 ? 'info' : 'success');
                setCheckedKeys(new Set());
                await loadQueue(false);
            } catch (err: unknown) {
                onNotify(err instanceof Error ? err.message : 'Bulk action failed.', 'error');
            } finally {
                setBulkBusy(false);
            }
        },
        [checkedKeys, bulkBusy, photos, onNotify, loadQueue]
    );

    const toggleChecked = (key: string) => {
        setCheckedKeys((prev) => {
            const next = new Set(prev);
            if (next.has(key)) next.delete(key);
            else next.add(key);
            return next;
        });
    };

    const toggleSelectAllVisible = () => {
        if (checkedKeys.size === photos.length && photos.length > 0) {
            setCheckedKeys(new Set());
        } else {
            setCheckedKeys(new Set(photos.map((p) => photoKey(p))));
        }
    };

    // Keyboard shortcuts (disabled inside form inputs or while Tester dialog is open)
    useEffect(() => {
        const onKeyDown = (e: KeyboardEvent) => {
            if (testerOpen) return;
            const targetEl = e.target as HTMLElement | null;
            const tag = targetEl?.tagName?.toLowerCase();
            if (
                tag === 'input' ||
                tag === 'textarea' ||
                tag === 'select' ||
                targetEl?.isContentEditable ||
                targetEl?.getAttribute('role') === 'combobox'
            ) {
                return;
            }
            if (e.metaKey || e.ctrlKey || e.altKey) return;

            if (e.key === 'ArrowLeft') {
                e.preventDefault();
                selectIndex(selectedIndex - 1);
            } else if (e.key === 'ArrowRight') {
                e.preventDefault();
                selectIndex(selectedIndex + 1);
            } else if (e.key === '+' || e.key === '=') {
                e.preventDefault();
                setZoom((z) => Math.min(4, Number((z + 0.5).toFixed(2))));
            } else if (e.key === '-') {
                e.preventDefault();
                setZoom((z) => Math.max(1, Number((z - 0.5).toFixed(2))));
            } else if (e.key === '0') {
                e.preventDefault();
                setZoom(1);
                setRotation(0);
            } else if (e.key === '[') {
                e.preventDefault();
                setRotation((r) => (r - 90 + 360) % 360);
            } else if (e.key === ']') {
                e.preventDefault();
                setRotation((r) => (r + 90) % 360);
            } else if ((e.key === 'a' || e.key === 'A') && activePhoto && draftRef.current) {
                e.preventDefault();
                void handleDecision('approve', draftRef.current);
            } else if ((e.key === 'r' || e.key === 'R') && activePhoto && draftRef.current) {
                e.preventDefault();
                void handleDecision('reject', draftRef.current);
            }
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [testerOpen, selectedIndex, selectIndex, activePhoto, handleDecision]);

    return (
        <Box
            sx={{
                flex: 1,
                minHeight: 0,
                display: 'flex',
                flexDirection: 'column',
                gap: 1.25,
                overflow: { md: 'hidden' },
            }}
        >
            {/* Compact Top Filter & Utility Bar (zero vertical bloat) */}
            <Paper variant="outlined" sx={{ px: 1.5, py: 1, borderRadius: 2, flexShrink: 0 }}>
                <Stack spacing={0.85}>
                    <Stack
                        direction="row"
                        alignItems="center"
                        justifyContent="space-between"
                        spacing={1}
                        flexWrap="wrap"
                        useFlexGap
                    >
                        {/* Status Filter Chips */}
                        <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap alignItems="center">
                            {FILTER_CHIPS.map((chip) => {
                                const count = counts[chip.id] ?? 0;
                                const active = statusFilter === chip.id;
                                return (
                                    <Chip
                                        key={chip.id}
                                        size="small"
                                        clickable
                                        color={active ? chip.color || 'primary' : 'default'}
                                        variant={active ? 'filled' : 'outlined'}
                                        label={`${t(`inspector.filter.${chip.id}` as TranslationKey)} (${count})`}
                                        onClick={() => setStatusFilter(chip.id)}
                                        sx={{ height: 24, fontSize: '0.72rem', fontWeight: active ? 700 : 500 }}
                                    />
                                );
                            })}
                        </Stack>

                        {/* Compact Secondary Filters + Controls */}
                        <Stack direction="row" spacing={0.75} alignItems="center" flexWrap="wrap" useFlexGap>
                            <FormControl size="small" sx={{ minWidth: 130 }}>
                                <InputLabel sx={{ fontSize: '0.78rem' }}>{t('batches.col.group')}</InputLabel>
                                <Select
                                    label={t('batches.col.group')}
                                    value={groupFilter}
                                    onChange={(e) => setGroupFilter(String(e.target.value))}
                                    sx={{ height: 30, fontSize: '0.76rem' }}
                                >
                                    <MenuItem value="">{t('inspector.allGroups')}</MenuItem>
                                    {availableGroups.map((g) => (
                                        <MenuItem key={g} value={g}>
                                            {g}
                                        </MenuItem>
                                    ))}
                                </Select>
                            </FormControl>

                            <FormControl size="small" sx={{ minWidth: 155 }}>
                                <InputLabel sx={{ fontSize: '0.78rem' }}>SOP (15)</InputLabel>
                                <Select
                                    label="SOP (15)"
                                    value={sopFilter}
                                    onChange={(e) => setSopFilter(String(e.target.value))}
                                    sx={{ height: 30, fontSize: '0.76rem' }}
                                >
                                    <MenuItem value="">{t('inspector.allCategories')}</MenuItem>
                                    <MenuItem value="unclassified">{t('inspector.unclassified')}</MenuItem>
                                    {SOP_CATEGORY_OPTIONS.map((opt) => (
                                        <MenuItem key={opt.id} value={opt.id}>
                                            {sopLabel(opt.id)}
                                            {opt.minExpectedCount > 0 ? ` (${opt.minExpectedCount})` : ''}
                                        </MenuItem>
                                    ))}
                                </Select>
                            </FormControl>

                            <TextField
                                size="small"
                                placeholder={t('inspector.searchPlaceholder')}
                                value={searchText}
                                onChange={(e) => setSearchText(e.target.value)}
                                sx={{ width: 165, '& .MuiInputBase-root': { height: 30, fontSize: '0.76rem' } }}
                                InputProps={{
                                    startAdornment: (
                                        <InputAdornment position="start">
                                            <SearchIcon sx={{ fontSize: '0.95rem' }} color="action" />
                                        </InputAdornment>
                                    ),
                                }}
                            />

                            <FormControlLabel
                                control={
                                    <Switch
                                        size="small"
                                        checked={autoAdvance}
                                        onChange={(e) => setAutoAdvance(e.target.checked)}
                                    />
                                }
                                label={<Typography variant="caption" fontWeight={600}>Auto</Typography>}
                                sx={{ m: 0 }}
                            />

                            <Button
                                size="small"
                                variant="outlined"
                                color="secondary"
                                startIcon={
                                    bulkBusy ? (
                                        <CircularProgress size={13} color="inherit" />
                                    ) : (
                                        <AutoFixHighOutlinedIcon sx={{ fontSize: '0.95rem !important' }} />
                                    )
                                }
                                disabled={bulkBusy || (checkedKeys.size === 0 && counts.pending === 0)}
                                onClick={() =>
                                    void handleBulkAction('reclassify', {
                                        reclassifyPending: checkedKeys.size === 0,
                                    })
                                }
                                sx={{ height: 30, fontSize: '0.72rem', whiteSpace: 'nowrap' }}
                            >
                                {bulkBusy ? t('inspector.action.reclassifying') : t('inspector.action.reclassifySop')}
                            </Button>

                            <Button
                                size="small"
                                variant="outlined"
                                startIcon={<ScienceOutlinedIcon sx={{ fontSize: '0.95rem !important' }} />}
                                onClick={() => setTesterOpen(true)}
                                sx={{ height: 30, fontSize: '0.72rem', whiteSpace: 'nowrap' }}
                            >
                                {t('inspector.testLocal')}
                            </Button>

                            <Tooltip title={queueOpen ? 'Hide queue strip' : 'Show queue strip'}>
                                <IconButton size="small" onClick={() => setQueueOpen((v) => !v)}>
                                    <ViewSidebarOutlinedIcon fontSize="small" />
                                </IconButton>
                            </Tooltip>

                            <Tooltip title="Refresh review queue">
                                <IconButton size="small" onClick={() => void loadQueue(true)}>
                                    <RefreshIcon fontSize="small" />
                                </IconButton>
                            </Tooltip>
                        </Stack>
                    </Stack>

                    {/* Bulk Selection Action Bar (shown only when checkboxes selected) */}
                    {checkedKeys.size > 0 && (
                        <Stack
                            direction="row"
                            spacing={0.75}
                            alignItems="center"
                            flexWrap="wrap"
                            useFlexGap
                            sx={{ px: 1.25, py: 0.5, borderRadius: 1.25, bgcolor: 'action.selected' }}
                        >
                            <Typography variant="caption" fontWeight={700}>
                                {checkedKeys.size} selected
                            </Typography>
                            <Button
                                size="small"
                                variant="contained"
                                color="success"
                                startIcon={<CheckCircleOutlineIcon />}
                                disabled={bulkBusy}
                                onClick={() => void handleBulkAction('approve')}
                                sx={{ py: 0.15, fontSize: '0.72rem' }}
                            >
                                Bulk Approve
                            </Button>
                            <Button
                                size="small"
                                variant="contained"
                                color="error"
                                startIcon={<CloseIcon />}
                                disabled={bulkBusy}
                                onClick={() => void handleBulkAction('reject')}
                                sx={{ py: 0.15, fontSize: '0.72rem' }}
                            >
                                Bulk Reject
                            </Button>
                            <Button
                                size="small"
                                variant="outlined"
                                startIcon={<AutoFixHighOutlinedIcon />}
                                disabled={bulkBusy}
                                onClick={() => void handleBulkAction('revalidate')}
                                sx={{ py: 0.15, fontSize: '0.72rem' }}
                            >
                                Bulk Re-Analyze
                            </Button>
                            <Button
                                size="small"
                                onClick={() => setCheckedKeys(new Set())}
                                disabled={bulkBusy}
                                sx={{ py: 0.15, fontSize: '0.72rem' }}
                            >
                                Clear
                            </Button>
                        </Stack>
                    )}
                </Stack>
            </Paper>

            {error && <Alert severity="error" sx={{ flexShrink: 0 }}>{error}</Alert>}

            {/* Full-Viewport 3-Pane Split Workspace (Zero Outer Page Scroll) */}
            {loading && photos.length === 0 ? (
                <Paper
                    variant="outlined"
                    sx={{
                        flex: 1,
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'center',
                        justifyContent: 'center',
                        borderRadius: 2,
                    }}
                >
                    <CircularProgress size={28} />
                    <Typography variant="body2" color="text.secondary" sx={{ mt: 1.5 }}>
                        Loading photo review queue…
                    </Typography>
                </Paper>
            ) : (
                <Box
                    sx={{
                        flex: 1,
                        minHeight: 0,
                        display: 'flex',
                        flexDirection: { xs: 'column', md: 'row' },
                        gap: 1.25,
                        overflow: { md: 'hidden' },
                    }}
                >
                    {/* Left Collapsible Queue Filmstrip */}
                    {queueOpen && (
                        <Paper
                            variant="outlined"
                            sx={{
                                width: { xs: '100%', md: 236 },
                                flexShrink: 0,
                                borderRadius: 2,
                                height: { xs: 200, md: '100%' },
                                minHeight: 0,
                                display: 'flex',
                                flexDirection: 'column',
                                overflow: 'hidden',
                            }}
                        >
                            <Stack
                                direction="row"
                                alignItems="center"
                                justifyContent="space-between"
                                sx={{ px: 1, py: 0.5, borderBottom: 1, borderColor: 'divider', flexShrink: 0 }}
                            >
                                <FormControlLabel
                                    control={
                                        <Checkbox
                                            size="small"
                                            checked={photos.length > 0 && checkedKeys.size === photos.length}
                                            indeterminate={checkedKeys.size > 0 && checkedKeys.size < photos.length}
                                            onChange={toggleSelectAllVisible}
                                        />
                                    }
                                    label={
                                        <Typography variant="caption" fontWeight={700}>
                                            Queue ({photos.length})
                                        </Typography>
                                    }
                                    sx={{ m: 0 }}
                                />
                            </Stack>

                            <Box sx={{ flex: 1, minHeight: 0, overflowY: 'auto', p: 0.65 }}>
                                {photos.length === 0 ? (
                                    <Typography
                                        variant="caption"
                                        color="text.secondary"
                                        sx={{ display: 'block', p: 2, textAlign: 'center' }}
                                    >
                                        No photos match current filters.
                                    </Typography>
                                ) : (
                                    <Stack spacing={0.6}>
                                        {photos.map((item) => {
                                            const key = photoKey(item);
                                            const isSelected = key === selectedKey;
                                            const isChecked = checkedKeys.has(key);
                                            const hasDocWarn = Boolean(
                                                item.docAudit &&
                                                    Array.isArray(item.docAudit.issues) &&
                                                    item.docAudit.issues.length > 0
                                            );
                                            const dotColor =
                                                item.validationStatus === 'validated'
                                                    ? 'success.main'
                                                    : item.validationStatus === 'rejected'
                                                      ? 'error.main'
                                                      : item.validationStatus === 'needs_review'
                                                        ? 'warning.main'
                                                        : 'text.disabled';
                                            return (
                                                <Box
                                                    key={key}
                                                    onClick={() => setSelectedKey(key)}
                                                    sx={{
                                                        display: 'flex',
                                                        alignItems: 'center',
                                                        gap: 0.65,
                                                        p: 0.55,
                                                        borderRadius: 1.5,
                                                        border: 1,
                                                        borderColor: isSelected ? 'primary.main' : 'divider',
                                                        bgcolor: isSelected ? 'action.selected' : 'background.paper',
                                                        cursor: 'pointer',
                                                        '&:hover': { bgcolor: 'action.hover' },
                                                    }}
                                                >
                                                    <Checkbox
                                                        size="small"
                                                        checked={isChecked}
                                                        onClick={(e) => e.stopPropagation()}
                                                        onChange={() => toggleChecked(key)}
                                                        sx={{ p: 0.2 }}
                                                    />
                                                    <Box
                                                        component="img"
                                                        src={item.thumbUrl || `${item.imageUrl}?thumb=1`}
                                                        alt={item.filename}
                                                        loading="lazy"
                                                        decoding="async"
                                                        sx={{
                                                            width: 44,
                                                            height: 44,
                                                            borderRadius: 1,
                                                            objectFit: 'cover',
                                                            flexShrink: 0,
                                                            bgcolor: 'action.hover',
                                                        }}
                                                    />
                                                    <Box sx={{ minWidth: 0, flex: 1 }}>
                                                        <Stack direction="row" spacing={0.45} alignItems="center">
                                                            <Box
                                                                sx={{
                                                                    width: 7,
                                                                    height: 7,
                                                                    borderRadius: '50%',
                                                                    bgcolor: dotColor,
                                                                    flexShrink: 0,
                                                                }}
                                                            />
                                                            <Typography
                                                                variant="caption"
                                                                noWrap
                                                                title={item.validatedFilename || item.filename}
                                                                sx={{ fontFamily: MONO_FONT, fontWeight: 700, fontSize: '0.66rem' }}
                                                            >
                                                                {item.validatedFilename || item.filename}
                                                            </Typography>
                                                        </Stack>
                                                        <Typography
                                                            variant="caption"
                                                            color="text.secondary"
                                                            noWrap
                                                            display="block"
                                                            sx={{ fontSize: '0.63rem' }}
                                                        >
                                                            {item.village || item.district || item.folderName}
                                                        </Typography>
                                                        <Stack direction="row" spacing={0.4} alignItems="center">
                                                            {item.sopCategory && (
                                                                <Typography
                                                                    variant="caption"
                                                                    color="primary.main"
                                                                    noWrap
                                                                    sx={{ fontSize: '0.61rem', fontWeight: 600 }}
                                                                >
                                                                    {getSopCategoryShortLabel(item.sopCategory)}
                                                                </Typography>
                                                            )}
                                                            {hasDocWarn && (
                                                                <WarningAmberIcon
                                                                    color="warning"
                                                                    sx={{ fontSize: '0.76rem' }}
                                                                />
                                                            )}
                                                        </Stack>
                                                    </Box>
                                                </Box>
                                            );
                                        })}
                                    </Stack>
                                )}
                            </Box>
                        </Paper>
                    )}

                    {/* Center Interactive Photo Canvas (fills remaining width & 100% height) */}
                    <Box sx={{ flex: 1, minWidth: 0, height: { xs: 440, md: '100%' }, minHeight: 0 }}>
                        <PhotoCanvasViewer
                            photo={activePhoto}
                            index={selectedIndex}
                            total={photos.length}
                            zoom={zoom}
                            rotation={rotation}
                            onZoomChange={setZoom}
                            onRotateLeft={() => setRotation((r) => (r - 90 + 360) % 360)}
                            onRotateRight={() => setRotation((r) => (r + 90) % 360)}
                            onResetView={() => {
                                setZoom(1);
                                setRotation(0);
                            }}
                            onPrev={() => selectIndex(selectedIndex - 1)}
                            onNext={() => selectIndex(selectedIndex + 1)}
                        />
                    </Box>

                    {/* Right Tabbed Detail Pane (fixed crisp width, 100% height, zero page scroll) */}
                    <Box sx={{ width: { xs: '100%', md: 375, xl: 400 }, flexShrink: 0, height: { md: '100%' }, minHeight: 0 }}>
                        <InspectorDetailPane
                            photo={activePhoto}
                            folderPhotos={folderPhotos}
                            folderScopeLabel={folderScopeLabel}
                            busy={busy}
                            reanalyzing={reanalyzing}
                            onDecision={(action, draft) => void handleDecision(action, draft)}
                            onReanalyze={() => void handleReanalyze()}
                            draftRef={draftRef}
                        />
                    </Box>
                </Box>
            )}

            <LocalPhotoTesterDialog open={testerOpen} onClose={() => setTesterOpen(false)} />
        </Box>
    );
}

export default InspectorPage;
