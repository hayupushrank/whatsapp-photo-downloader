import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
    Alert,
    Box,
    Button,
    Checkbox,
    CircularProgress,
    FormControlLabel,
    IconButton,
    ListItemIcon,
    ListItemText,
    Menu,
    MenuItem,
    Paper,
    Snackbar,
    Stack,
    Tooltip,
    Typography,
} from '@mui/material';
import AutoFixHighOutlinedIcon from '@mui/icons-material/AutoFixHighOutlined';
import CheckCircleOutlineIcon from '@mui/icons-material/CheckCircleOutline';
import ChevronLeftIcon from '@mui/icons-material/ChevronLeft';
import CloseIcon from '@mui/icons-material/Close';
import FlagOutlinedIcon from '@mui/icons-material/FlagOutlined';
import MoreVertIcon from '@mui/icons-material/MoreVert';
import WarningAmberIcon from '@mui/icons-material/WarningAmber';
import {
    bulkInspectorAction,
    fetchInspectorPhotos,
    reanalyzeInspectorPhoto,
    submitInspectorDecision,
} from '../../api';
import { getSopCategoryShortLabel } from '../../constants/defaults';
import { useI18n } from '../../i18n/I18nContext';
import { MONO_FONT } from '../../theme';
import type {
    InspectorPhotoItem,
    InspectorPhotosCounts,
    InspectorStatusKey,
    InspectorTarget,
    WatcherSnapshot,
} from '../../types';
import {
    buildDocAuditPayload,
    InspectorDetailPane,
    type InspectorDraftValues,
} from './InspectorDetailPane';
import { InspectorFilterBar } from './InspectorFilterBar';
import { LocalPhotoTesterDialog } from './LocalPhotoTesterDialog';
import { PhotoCanvasViewer } from './PhotoCanvasViewer';

interface InspectorPageProps {
    snapshot: WatcherSnapshot | null;
    target?: InspectorTarget | null;
    onNotify: (message: string, severity?: 'success' | 'error' | 'info') => void;
    onBreadcrumbContextChange?: (ctx: { label: string; mono?: boolean } | null) => void;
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

function photoKey(p: { batchId: string; filename: string }): string {
    return `${p.batchId}::${p.filename}`;
}

const RIGHT_PANEL_KEY = 'wa-drive-batcher-inspector-right-open';

export function InspectorPage({
    snapshot,
    target,
    onNotify,
    onBreadcrumbContextChange,
}: InspectorPageProps) {
    const { t } = useI18n();
    const [selectedStatuses, setSelectedStatuses] = useState<InspectorStatusKey[]>([]);
    const [groupFilter, setGroupFilter] = useState<string>('');
    const [sopFilter, setSopFilter] = useState<string>('');
    const [searchText, setSearchText] = useState<string>('');
    const [debouncedSearch, setDebouncedSearch] = useState<string>('');
    const [autoAdvance, setAutoAdvance] = useState<boolean>(true);
    const [queueOpen, setQueueOpen] = useState<boolean>(true);
    const [rightPanelOpen, setRightPanelOpen] = useState<boolean>(() => {
        try {
            const raw = window.localStorage.getItem(RIGHT_PANEL_KEY);
            return raw === null ? true : raw === 'true';
        } catch {
            return true;
        }
    });
    const [actionMenuAnchor, setActionMenuAnchor] = useState<HTMLElement | null>(null);
    const [focusMode, setFocusMode] = useState<boolean>(false);

    const toggleRightPanel = () => {
        setRightPanelOpen((prev) => {
            const next = !prev;
            try {
                window.localStorage.setItem(RIGHT_PANEL_KEY, String(next));
            } catch {
                // Ignore
            }
            return next;
        });
    };
    const queueBeforeFocusRef = useRef<boolean>(true);
    const [testerOpen, setTesterOpen] = useState<boolean>(false);

    const [photos, setPhotos] = useState<InspectorPhotoItem[]>([]);
    const [totalMatches, setTotalMatches] = useState<number>(0);
    const [counts, setCounts] = useState<InspectorPhotosCounts>(EMPTY_COUNTS);
    const [loading, setLoading] = useState<boolean>(true);
    const [error, setError] = useState<string | null>(null);

    const [selectedKey, setSelectedKey] = useState<string>('');
    const [checkedKeys, setCheckedKeys] = useState<Set<string>>(new Set());
    const [hiddenKeys, setHiddenKeys] = useState<Set<string>>(new Set());
    const [undoBanner, setUndoBanner] = useState<{
        open: boolean;
        photo: InspectorPhotoItem | null;
        actionLabel: string;
    }>({ open: false, photo: null, actionLabel: '' });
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
            setSelectedStatuses(target.statusFilter === 'all' ? [] : [target.statusFilter]);
        } else if (target.batchId && target.filename) {
            setSelectedStatuses([]);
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
                    status: selectedStatuses.length > 0 ? selectedStatuses : 'all',
                    group: groupFilter || undefined,
                    sopCategory: sopFilter || undefined,
                    search: debouncedSearch || undefined,
                    limit: 500,
                });
                setPhotos(res.photos);
                setTotalMatches(typeof res.total === 'number' ? res.total : res.photos.length);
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
        [selectedStatuses, groupFilter, sopFilter, debouncedSearch]
    );

    useEffect(() => {
        void loadQueue(true);
    }, [loadQueue]);

    // Clear temporary auto-hidden keys whenever filter criteria change explicitly
    useEffect(() => {
        setHiddenKeys(new Set());
    }, [selectedStatuses, groupFilter, sopFilter, debouncedSearch]);

    const isStrictReviewedView =
        selectedStatuses.length > 0 &&
        selectedStatuses.every((s) => s === 'validated' || s === 'rejected');

    const visiblePhotos = useMemo(() => {
        if (isStrictReviewedView || hiddenKeys.size === 0) return photos;
        return photos.filter((p) => !hiddenKeys.has(photoKey(p)));
    }, [photos, hiddenKeys, isStrictReviewedView]);

    const selectedIndex = useMemo(
        () => visiblePhotos.findIndex((p) => photoKey(p) === selectedKey),
        [visiblePhotos, selectedKey]
    );
    const activePhoto = selectedIndex >= 0 ? visiblePhotos[selectedIndex] : null;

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
            if (idx < 0 || idx >= visiblePhotos.length) return;
            setSelectedKey(photoKey(visiblePhotos[idx]));
        },
        [visiblePhotos]
    );

    const handleUndoLastDecision = useCallback(async () => {
        const targetPhoto = undoBanner.photo;
        if (!targetPhoto) return;
        setUndoBanner({ open: false, photo: null, actionLabel: '' });
        const key = photoKey(targetPhoto);
        setHiddenKeys((prev) => {
            const next = new Set(prev);
            next.delete(key);
            return next;
        });
        try {
            await submitInspectorDecision({
                batchId: targetPhoto.batchId,
                filename: targetPhoto.filename,
                action: 'needs_review',
                district: targetPhoto.district || '',
                village: targetPhoto.village || '',
                sopCategory: targetPhoto.sopCategory || undefined,
                reviewNote: 'Restored via Undo',
                trainModel: false,
            });
            pendingDeepLinkRef.current = key;
            onNotify(`Restored ${targetPhoto.filename} back into review queue.`, 'info');
            await loadQueue(false);
        } catch (err: unknown) {
            onNotify(err instanceof Error ? err.message : 'Undo failed.', 'error');
        }
    }, [undoBanner.photo, onNotify, loadQueue]);

    const handleDecision = useCallback(
        async (action: 'approve' | 'reject' | 'needs_review', draft?: InspectorDraftValues) => {
            if (!activePhoto || busy) return;
            setBusy(true);
            const currentIdx = selectedIndex;
            const currentKey = photoKey(activePhoto);
            const nextPhotoAfter =
                currentIdx >= 0 && currentIdx + 1 < visiblePhotos.length
                    ? photoKey(visiblePhotos[currentIdx + 1])
                    : currentIdx > 0
                      ? photoKey(visiblePhotos[currentIdx - 1])
                      : '';
            const shouldAutoHide = (action === 'approve' || action === 'reject') && !isStrictReviewedView;
            try {
                const res = await submitInspectorDecision({
                    batchId: activePhoto.batchId,
                    filename: activePhoto.filename,
                    action,
                    district: draft ? draft.district.trim() : activePhoto.district || '',
                    village: draft ? draft.village.trim() : activePhoto.village || '',
                    lat: draft
                        ? draft.lat.trim() === ''
                            ? null
                            : draft.lat.trim()
                        : activePhoto.photoLat ?? null,
                    lng: draft
                        ? draft.lng.trim() === ''
                            ? null
                            : draft.lng.trim()
                        : activePhoto.photoLng ?? null,
                    sopCategory: draft ? draft.sopCategory || undefined : activePhoto.sopCategory || undefined,
                    reviewNote: draft ? draft.reviewNote.trim() : activePhoto.reviewNote || '',
                    docAuditOverride: draft ? buildDocAuditPayload(draft) : undefined,
                    trainModel: true,
                });
                if (shouldAutoHide) {
                    setHiddenKeys((prev) => {
                        const next = new Set(prev);
                        next.add(currentKey);
                        return next;
                    });
                    setUndoBanner({
                        open: true,
                        photo: activePhoto,
                        actionLabel: action === 'approve' ? 'Approved' : 'Rejected',
                    });
                } else {
                    onNotify(res.message || 'Inspection decision saved.', action === 'reject' ? 'info' : 'success');
                }
                if ((autoAdvance || shouldAutoHide) && nextPhotoAfter) {
                    pendingDeepLinkRef.current = nextPhotoAfter;
                    setSelectedKey(nextPhotoAfter);
                }
                await loadQueue(false);
            } catch (err: unknown) {
                onNotify(err instanceof Error ? err.message : 'Failed to apply decision.', 'error');
            } finally {
                setBusy(false);
            }
        },
        [activePhoto, busy, selectedIndex, visiblePhotos, autoAdvance, isStrictReviewedView, onNotify, loadQueue]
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

    useEffect(() => {
        if (!onBreadcrumbContextChange) return;
        if (activePhoto) {
            onBreadcrumbContextChange({
                label: activePhoto.validatedFilename || activePhoto.filename,
                mono: true,
            });
        } else if (groupFilter) {
            onBreadcrumbContextChange({ label: groupFilter, mono: false });
        } else {
            onBreadcrumbContextChange(null);
        }
    }, [activePhoto, groupFilter, onBreadcrumbContextChange]);

    const handleToggleFocusMode = useCallback(() => {
        setFocusMode((prev) => {
            const next = !prev;
            if (next) {
                queueBeforeFocusRef.current = queueOpen;
                setQueueOpen(false);
            } else {
                setQueueOpen(queueBeforeFocusRef.current);
            }
            return next;
        });
    }, [queueOpen]);

    const handleToggleQueue = useCallback(() => {
        if (focusMode) {
            setFocusMode(false);
            setQueueOpen(true);
            return;
        }
        setQueueOpen((v) => !v);
    }, [focusMode]);

    return (
        <Box
            sx={{
                flex: 1,
                minHeight: 0,
                display: 'flex',
                flexDirection: 'column',
                gap: 1,
                overflow: { md: 'hidden' },
            }}
        >
            {/* Single-Line Filter & Minimal Utility Header */}
            <InspectorFilterBar
                selectedStatuses={selectedStatuses}
                onStatusesChange={setSelectedStatuses}
                counts={counts}
                shownCount={visiblePhotos.length}
                totalCount={totalMatches}
                groupFilter={groupFilter}
                availableGroups={availableGroups}
                onGroupChange={setGroupFilter}
                sopFilter={sopFilter}
                onSopChange={setSopFilter}
                searchText={searchText}
                onSearchChange={setSearchText}
                autoAdvance={autoAdvance}
                onAutoAdvanceChange={setAutoAdvance}
                focusMode={focusMode}
                onToggleFocusMode={handleToggleFocusMode}
                queueOpen={queueOpen}
                onToggleQueue={handleToggleQueue}
                onRefresh={() => {
                    setHiddenKeys(new Set());
                    void loadQueue(true);
                }}
                onOpenTester={() => setTesterOpen(true)}
                bulkBusy={bulkBusy}
                checkedCount={checkedKeys.size}
                onBulkAction={(action, opts) => void handleBulkAction(action, opts)}
                onClearSelection={() => setCheckedKeys(new Set())}
            />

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
                        gap: 1,
                        overflow: { md: 'hidden' },
                    }}
                >
                    {/* Left Collapsible Queue Filmstrip + Pinned Approve / Reject Actions */}
                    {queueOpen && !focusMode && (
                        <Paper
                            variant="outlined"
                            sx={{
                                width: { xs: '100%', md: 234 },
                                flexShrink: 0,
                                borderRadius: 1.75,
                                height: { xs: 250, md: '100%' },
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
                                            checked={visiblePhotos.length > 0 && checkedKeys.size === visiblePhotos.length}
                                            indeterminate={checkedKeys.size > 0 && checkedKeys.size < visiblePhotos.length}
                                            onChange={toggleSelectAllVisible}
                                        />
                                    }
                                    label={
                                        <Typography variant="caption" fontWeight={700}>
                                            Queue ({visiblePhotos.length})
                                        </Typography>
                                    }
                                    sx={{ m: 0 }}
                                />
                            </Stack>

                            <Box sx={{ flex: 1, minHeight: 0, overflowY: 'auto', p: 0.65 }}>
                                {visiblePhotos.length === 0 ? (
                                    <Typography
                                        variant="caption"
                                        color="text.secondary"
                                        sx={{ display: 'block', p: 2, textAlign: 'center' }}
                                    >
                                        No photos match current filters.
                                    </Typography>
                                ) : (
                                    <Stack spacing={0.6}>
                                        {visiblePhotos.map((item) => {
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

                            {/* Pinned Approve / Reject Footer Below Left Queue */}
                            {activePhoto && (
                                <Box
                                    sx={{
                                        p: 0.85,
                                        borderTop: 1,
                                        borderColor: 'divider',
                                        bgcolor: 'background.paper',
                                        flexShrink: 0,
                                    }}
                                >
                                    <Stack direction="row" spacing={0.6} alignItems="center">
                                        <Button
                                            fullWidth
                                            size="small"
                                            variant="contained"
                                            color="success"
                                            startIcon={
                                                busy ? (
                                                    <CircularProgress size={13} color="inherit" />
                                                ) : (
                                                    <CheckCircleOutlineIcon fontSize="small" />
                                                )
                                            }
                                            disabled={busy || reanalyzing}
                                            onClick={() =>
                                                void handleDecision('approve', draftRef.current || undefined)
                                            }
                                            sx={{ py: 0.6, px: 0.75, fontSize: '0.74rem', minWidth: 0 }}
                                        >
                                            {t('inspector.action.approve')} (A)
                                        </Button>
                                        <Button
                                            fullWidth
                                            size="small"
                                            variant="contained"
                                            color="error"
                                            startIcon={<CloseIcon fontSize="small" />}
                                            disabled={busy || reanalyzing}
                                            onClick={() =>
                                                void handleDecision('reject', draftRef.current || undefined)
                                            }
                                            sx={{ py: 0.6, px: 0.75, fontSize: '0.74rem', minWidth: 0 }}
                                        >
                                            {t('inspector.action.reject')} (R)
                                        </Button>
                                        <Tooltip title={t('inspector.moreActions')} arrow>
                                            <span>
                                                <IconButton
                                                    size="small"
                                                    disabled={busy || reanalyzing}
                                                    onClick={(e) => setActionMenuAnchor(e.currentTarget)}
                                                    sx={{
                                                        border: 1,
                                                        borderColor: 'divider',
                                                        borderRadius: 1.5,
                                                        width: 30,
                                                        height: 30,
                                                        flexShrink: 0,
                                                    }}
                                                >
                                                    {reanalyzing ? (
                                                        <CircularProgress size={14} />
                                                    ) : (
                                                        <MoreVertIcon fontSize="small" />
                                                    )}
                                                </IconButton>
                                            </span>
                                        </Tooltip>
                                    </Stack>
                                </Box>
                            )}
                        </Paper>
                    )}

                    {/* Center Interactive Photo Canvas (fills remaining width & 100% height) */}
                    <Box
                        sx={{
                            flex: 1,
                            minWidth: 0,
                            height: { xs: 440, md: '100%' },
                            minHeight: 0,
                            display: 'flex',
                            flexDirection: 'column',
                            gap: 0.75,
                        }}
                    >
                        <Box sx={{ flex: 1, minHeight: 0 }}>
                            <PhotoCanvasViewer
                                photo={activePhoto}
                                index={selectedIndex}
                                total={visiblePhotos.length}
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

                        {/* Compact fallback Approve/Reject bar when Queue is collapsed or Focus Mode is active */}
                        {(!queueOpen || focusMode) && activePhoto && (
                            <Paper variant="outlined" sx={{ p: 0.75, borderRadius: 1.75, flexShrink: 0 }}>
                                <Stack direction="row" spacing={0.75} justifyContent="center" alignItems="center">
                                    <Button
                                        size="small"
                                        variant="contained"
                                        color="success"
                                        startIcon={
                                            busy ? (
                                                <CircularProgress size={14} color="inherit" />
                                            ) : (
                                                <CheckCircleOutlineIcon fontSize="small" />
                                            )
                                        }
                                        disabled={busy || reanalyzing}
                                        onClick={() =>
                                            void handleDecision('approve', draftRef.current || undefined)
                                        }
                                        sx={{ px: 2 }}
                                    >
                                        {t('inspector.action.approve')} (A)
                                    </Button>
                                    <Button
                                        size="small"
                                        variant="contained"
                                        color="error"
                                        startIcon={<CloseIcon fontSize="small" />}
                                        disabled={busy || reanalyzing}
                                        onClick={() =>
                                            void handleDecision('reject', draftRef.current || undefined)
                                        }
                                        sx={{ px: 2 }}
                                    >
                                        {t('inspector.action.reject')} (R)
                                    </Button>
                                    <IconButton
                                        size="small"
                                        disabled={busy || reanalyzing}
                                        onClick={(e) => setActionMenuAnchor(e.currentTarget)}
                                        sx={{ border: 1, borderColor: 'divider', borderRadius: 1.5 }}
                                    >
                                        <MoreVertIcon fontSize="small" />
                                    </IconButton>
                                </Stack>
                            </Paper>
                        )}
                    </Box>

                    {/* Right Collapsible Detail Pane */}
                    {rightPanelOpen ? (
                        <Box
                            sx={{
                                width: { xs: '100%', md: 336, xl: 356 },
                                flexShrink: 0,
                                height: { md: '100%' },
                                minHeight: 0,
                            }}
                        >
                            <InspectorDetailPane
                                photo={activePhoto}
                                folderPhotos={folderPhotos}
                                folderScopeLabel={folderScopeLabel}
                                busy={busy}
                                reanalyzing={reanalyzing}
                                onDecision={(action, draft) => void handleDecision(action, draft)}
                                onReanalyze={() => void handleReanalyze()}
                                onCollapse={toggleRightPanel}
                                draftRef={draftRef}
                            />
                        </Box>
                    ) : (
                        <Tooltip title="Expand details panel" placement="left" arrow>
                            <Paper
                                variant="outlined"
                                onClick={toggleRightPanel}
                                role="button"
                                tabIndex={0}
                                onKeyDown={(e) => {
                                    if (e.key === 'Enter' || e.key === ' ') {
                                        e.preventDefault();
                                        toggleRightPanel();
                                    }
                                }}
                                sx={{
                                    width: { xs: '100%', md: 34 },
                                    height: { xs: 34, md: '100%' },
                                    flexShrink: 0,
                                    borderRadius: 1.75,
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    cursor: 'pointer',
                                    '&:hover': { bgcolor: 'action.hover' },
                                }}
                            >
                                <ChevronLeftIcon fontSize="small" color="action" />
                            </Paper>
                        </Tooltip>
                    )}

                    <Menu
                        anchorEl={actionMenuAnchor}
                        open={Boolean(actionMenuAnchor)}
                        onClose={() => setActionMenuAnchor(null)}
                        anchorOrigin={{ vertical: 'top', horizontal: 'right' }}
                        transformOrigin={{ vertical: 'bottom', horizontal: 'right' }}
                        slotProps={{ paper: { sx: { mb: 0.5, minWidth: 210, borderRadius: 2, boxShadow: 6 } } }}
                    >
                        <MenuItem
                            disabled={busy || reanalyzing}
                            onClick={() => {
                                setActionMenuAnchor(null);
                                void handleReanalyze();
                            }}
                            sx={{ py: 0.75 }}
                        >
                            <ListItemIcon>
                                <AutoFixHighOutlinedIcon fontSize="small" color="primary" />
                            </ListItemIcon>
                            <ListItemText
                                primary={t('inspector.action.reanalyze')}
                                primaryTypographyProps={{ fontSize: '0.82rem', fontWeight: 600 }}
                            />
                        </MenuItem>
                        <MenuItem
                            disabled={busy || reanalyzing}
                            onClick={() => {
                                setActionMenuAnchor(null);
                                void handleDecision('needs_review', draftRef.current || undefined);
                            }}
                            sx={{ py: 0.75 }}
                        >
                            <ListItemIcon>
                                <FlagOutlinedIcon fontSize="small" color="warning" />
                            </ListItemIcon>
                            <ListItemText
                                primary={t('inspector.action.needsReview')}
                                primaryTypographyProps={{ fontSize: '0.82rem', fontWeight: 600 }}
                            />
                        </MenuItem>
                    </Menu>
                </Box>
            )}

            <LocalPhotoTesterDialog open={testerOpen} onClose={() => setTesterOpen(false)} />

            <Snackbar
                open={undoBanner.open}
                autoHideDuration={6000}
                onClose={() => setUndoBanner({ open: false, photo: null, actionLabel: '' })}
                anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
            >
                <Alert
                    severity={undoBanner.actionLabel === 'Rejected' ? 'info' : 'success'}
                    variant="filled"
                    action={
                        <Button color="inherit" size="small" onClick={() => void handleUndoLastDecision()} sx={{ fontWeight: 800 }}>
                            Undo
                        </Button>
                    }
                    onClose={() => setUndoBanner({ open: false, photo: null, actionLabel: '' })}
                >
                    {undoBanner.photo
                        ? `${undoBanner.actionLabel} ${undoBanner.photo.filename} — hidden from queue`
                        : ''}
                </Alert>
            </Snackbar>
        </Box>
    );
}

export default InspectorPage;
