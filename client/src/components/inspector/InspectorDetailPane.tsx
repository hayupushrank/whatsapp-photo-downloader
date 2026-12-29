import { useEffect, useMemo, useState } from 'react';
import {
    Alert,
    Box,
    Button,
    Checkbox,
    Chip,
    CircularProgress,
    Divider,
    FormControl,
    FormControlLabel,
    IconButton,
    InputLabel,
    LinearProgress,
    ListItemIcon,
    ListItemText,
    Menu,
    MenuItem,
    Paper,
    Select,
    Stack,
    Tab,
    Tabs,
    TextField,
    Tooltip,
    Typography,
} from '@mui/material';
import AutoFixHighOutlinedIcon from '@mui/icons-material/AutoFixHighOutlined';
import CheckCircleOutlineIcon from '@mui/icons-material/CheckCircleOutline';
import CloseIcon from '@mui/icons-material/Close';
import DescriptionOutlinedIcon from '@mui/icons-material/DescriptionOutlined';
import DriveFileRenameOutlineIcon from '@mui/icons-material/DriveFileRenameOutline';
import FactCheckOutlinedIcon from '@mui/icons-material/FactCheckOutlined';
import FlagOutlinedIcon from '@mui/icons-material/FlagOutlined';
import MoreVertIcon from '@mui/icons-material/MoreVert';
import PhotoLibraryOutlinedIcon from '@mui/icons-material/PhotoLibraryOutlined';
import PlaceOutlinedIcon from '@mui/icons-material/PlaceOutlined';
import WarningAmberIcon from '@mui/icons-material/WarningAmber';
import {
    previewSopRenamedFilename,
    SOP_CATEGORY_OPTIONS,
    SOP_TOTAL_REQUIRED_PHOTOS,
} from '../../constants/defaults';
import { useSopSamples } from '../../hooks/useSopSamples';
import { useUiMode } from '../../context/UiModeContext';
import { useI18n } from '../../i18n/I18nContext';
import { MONO_FONT } from '../../theme';
import type { DocAuditResult, InspectorPhotoItem } from '../../types';
import { SopSampleLightbox } from '../SopSampleLightbox';
import { MiniGpsMap } from './MiniGpsMap';

const DOC_CATEGORY_ID = '08_dokumen_bapb_surat_jalan';

export interface InspectorDraftValues {
    district: string;
    village: string;
    lat: string;
    lng: string;
    sopCategory: string;
    reviewNote: string;
    docAudit: {
        docType: string;
        hasSignatures: boolean;
        dateFilled: boolean;
        stampCount: string;
        stampOverlapsSignature: boolean;
        hasScribbles: boolean;
    };
}

interface InspectorDetailPaneProps {
    photo: InspectorPhotoItem | null;
    folderPhotos: InspectorPhotoItem[];
    folderScopeLabel: string;
    busy: boolean;
    reanalyzing: boolean;
    onDecision: (action: 'approve' | 'reject' | 'needs_review', draft: InspectorDraftValues) => void;
    onReanalyze: () => void;
    draftRef?: React.MutableRefObject<InspectorDraftValues | null>;
}

function buildInitialDraft(photo: InspectorPhotoItem | null): InspectorDraftValues {
    const audit = photo?.docAudit;
    const normalizedDocType =
        audit?.docType === 'SURAT_JALAN'
            ? 'SURAT_JALAN_AUCMA'
            : audit?.docType === 'DELIVERY_NOTE'
              ? 'DELIVERY_NOTE_WILOG'
              : audit?.docType || 'BAPB_P2';
    return {
        district: photo?.district || '',
        village: photo?.village || '',
        lat: photo && photo.photoLat !== null && photo.photoLat !== undefined ? String(photo.photoLat) : '',
        lng: photo && photo.photoLng !== null && photo.photoLng !== undefined ? String(photo.photoLng) : '',
        sopCategory: photo?.sopCategory || '',
        reviewNote: photo?.reviewNote || '',
        docAudit: {
            docType: normalizedDocType,
            hasSignatures: audit ? audit.hasSignatures !== false : true,
            dateFilled: audit ? audit.dateFilled !== false : true,
            stampCount:
                audit && audit.stampCount !== null && audit.stampCount !== undefined
                    ? String(audit.stampCount)
                    : '2',
            stampOverlapsSignature: Boolean(audit?.stampOverlapsSignature),
            hasScribbles: Boolean(audit?.hasScribbles),
        },
    };
}

export function buildDocAuditPayload(draft: InspectorDraftValues): Partial<DocAuditResult> | undefined {
    if (draft.sopCategory !== DOC_CATEGORY_ID) return undefined;
    const parsedStamp = draft.docAudit.stampCount.trim() === '' ? null : Number(draft.docAudit.stampCount);
    return {
        docType: draft.docAudit.docType,
        hasSignatures: draft.docAudit.hasSignatures,
        dateFilled: draft.docAudit.dateFilled,
        stampCount: parsedStamp !== null && Number.isFinite(parsedStamp) ? parsedStamp : null,
        stampOverlapsSignature: draft.docAudit.stampOverlapsSignature,
        hasScribbles: draft.docAudit.hasScribbles,
    };
}

export function InspectorDetailPane({
    photo,
    folderPhotos,
    folderScopeLabel,
    busy,
    reanalyzing,
    onDecision,
    onReanalyze,
    draftRef,
}: InspectorDetailPaneProps) {
    const { t, sopLabel } = useI18n();
    const { isSimple } = useUiMode();
    const [activeTab, setActiveTab] = useState<number>(0);
    const [simpleChecklistOpen, setSimpleChecklistOpen] = useState<boolean>(false);
    const [draft, setDraft] = useState<InspectorDraftValues>(() => buildInitialDraft(photo));

    useEffect(() => {
        const next = buildInitialDraft(photo);
        setDraft(next);
        if (draftRef) draftRef.current = next;
    }, [
        photo?.batchId,
        photo?.filename,
        photo?.district,
        photo?.village,
        photo?.photoLat,
        photo?.photoLng,
        photo?.sopCategory,
        photo?.reviewNote,
        photo?.validatedAt,
        photo?.reviewedAt,
        draftRef,
    ]);

    const updateDraft = (updater: (prev: InspectorDraftValues) => InspectorDraftValues) => {
        setDraft((prev) => {
            const next = updater(prev);
            if (draftRef) draftRef.current = next;
            return next;
        });
    };

    const [sampleLightboxOpen, setSampleLightboxOpen] = useState(false);
    const [moreMenuAnchor, setMoreMenuAnchor] = useState<HTMLElement | null>(null);
    const { samples: allSopSamples, available: hasSopSamples } = useSopSamples(Boolean(photo));

    // Compute live 15-item / 34-photo checklist for the active photo's folder/batch
    const folderChecklist = useMemo(() => {
        const counts = new Map<string, number>();
        for (const item of folderPhotos) {
            if (!item || item.validationStatus === 'rejected' || item.sopCategory === 'non_sop') continue;
            if (item.sopCategory) {
                counts.set(item.sopCategory, (counts.get(item.sopCategory) || 0) + 1);
            }
        }
        const sopCats = SOP_CATEGORY_OPTIONS.filter((o) => o.id !== 'non_sop');
        let completedPhotos = 0;
        let completedItems = 0;
        let requiredItemsCount = 0;
        const rows = sopCats.map((cat) => {
            const count = counts.get(cat.id) || 0;
            const req = cat.minExpectedCount || 0;
            if (!cat.conditional && req > 0) {
                requiredItemsCount += 1;
                completedPhotos += Math.min(count, req);
                if (count >= req) completedItems += 1;
            }
            const met = cat.conditional ? count > 0 : count >= req;
            const partial = !met && count > 0;
            return { ...cat, count, met, partial };
        });
        const pct = Math.round((completedPhotos / Math.max(1, SOP_TOTAL_REQUIRED_PHOTOS)) * 100);
        return { rows, completedPhotos, completedItems, requiredItemsCount, pct };
    }, [folderPhotos]);

    if (!photo) {
        return (
            <Paper variant="outlined" sx={{ p: 2.5, height: '100%', borderRadius: 2 }}>
                <Typography variant="subtitle2" color="text.secondary">
                    No photo selected
                </Typography>
                <Typography variant="body2" color="text.secondary" sx={{ mt: 0.75 }}>
                    Choose a photo from the queue strip on the left to inspect OCR text, GPS coordinates, 15-item /
                    34-photo SOP progress, and Document 1 compliance.
                </Typography>
            </Paper>
        );
    }

    const parsedLat = draft.lat.trim() !== '' && Number.isFinite(Number(draft.lat)) ? Number(draft.lat) : null;
    const parsedLng = draft.lng.trim() !== '' && Number.isFinite(Number(draft.lng)) ? Number(draft.lng) : null;
    const isDocCategory = draft.sopCategory === DOC_CATEGORY_ID;
    const existingDocIssues = photo.docAudit?.issues || [];
    const predictedFilename = previewSopRenamedFilename(draft.sopCategory, photo.filename, photo.isDuplicate);

    return (
        <Paper
            variant="outlined"
            sx={{
                borderRadius: 2,
                height: '100%',
                minHeight: 0,
                display: 'flex',
                flexDirection: 'column',
                overflow: 'hidden',
            }}
        >
            {/* Pinned Primary Action Header — Only 2 primary buttons + ⋯ menu (zero clutter!) */}
            <Box sx={{ p: 1, borderBottom: 1, borderColor: 'divider', flexShrink: 0 }}>
                <Stack spacing={0.75}>
                    <Stack direction="row" spacing={0.75} alignItems="center">
                        <Button
                            fullWidth
                            size="small"
                            variant="contained"
                            color="success"
                            startIcon={busy ? <CircularProgress size={14} color="inherit" /> : <CheckCircleOutlineIcon />}
                            disabled={busy || reanalyzing}
                            onClick={() => onDecision('approve', draft)}
                            sx={{ py: 0.6 }}
                        >
                            {t('inspector.action.approve')} (A)
                        </Button>
                        <Button
                            fullWidth
                            size="small"
                            variant="contained"
                            color="error"
                            startIcon={<CloseIcon />}
                            disabled={busy || reanalyzing}
                            onClick={() => onDecision('reject', draft)}
                            sx={{ py: 0.6 }}
                        >
                            {t('inspector.action.reject')} (R)
                        </Button>
                        <Tooltip title={t('inspector.moreActions')} arrow>
                            <span>
                                <IconButton
                                    size="small"
                                    disabled={busy || reanalyzing}
                                    onClick={(e) => setMoreMenuAnchor(e.currentTarget)}
                                    sx={{
                                        border: 1,
                                        borderColor: 'divider',
                                        borderRadius: 1.5,
                                        width: 34,
                                        height: 34,
                                        flexShrink: 0,
                                    }}
                                >
                                    {reanalyzing ? (
                                        <CircularProgress size={15} />
                                    ) : (
                                        <MoreVertIcon fontSize="small" />
                                    )}
                                </IconButton>
                            </span>
                        </Tooltip>
                    </Stack>

                    <Menu
                        anchorEl={moreMenuAnchor}
                        open={Boolean(moreMenuAnchor)}
                        onClose={() => setMoreMenuAnchor(null)}
                        anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
                        transformOrigin={{ vertical: 'top', horizontal: 'right' }}
                        slotProps={{ paper: { sx: { mt: 0.5, minWidth: 210, borderRadius: 2, boxShadow: 6 } } }}
                    >
                        <MenuItem
                            disabled={busy || reanalyzing}
                            onClick={() => {
                                setMoreMenuAnchor(null);
                                onReanalyze();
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
                                setMoreMenuAnchor(null);
                                onDecision('needs_review', draft);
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

                    {photo.validationError && (
                        <Alert
                            severity={photo.validationStatus === 'rejected' ? 'error' : 'warning'}
                            sx={{ py: 0, px: 1, '& .MuiAlert-message': { fontSize: '0.72rem', py: 0.4 } }}
                        >
                            {photo.validationError}
                        </Alert>
                    )}
                </Stack>
            </Box>

            {isSimple ? (
                <Box sx={{ flex: 1, minHeight: 0, overflowY: 'auto', p: 1.5 }}>
                    <Stack spacing={2}>
                        {/* 1. Photo Category + View Example */}
                        <Stack spacing={0.85}>
                            <Typography variant="caption" fontWeight={700} color="text.secondary">
                                {t('simple.inspector.category')}
                            </Typography>
                            <Stack direction="row" spacing={0.75} alignItems="center">
                                <FormControl size="small" fullWidth>
                                    <Select
                                        displayEmpty
                                        value={draft.sopCategory}
                                        onChange={(e) =>
                                            updateDraft((prev) => ({
                                                ...prev,
                                                sopCategory: String(e.target.value),
                                            }))
                                        }
                                    >
                                        <MenuItem value="">
                                            <em>{t('inspector.unclassified')}</em>
                                        </MenuItem>
                                        {SOP_CATEGORY_OPTIONS.map((opt) => (
                                            <MenuItem key={opt.id} value={opt.id}>
                                                {sopLabel(opt.id)}
                                                {opt.minExpectedCount > 0 ? ` (${opt.minExpectedCount})` : ''}
                                            </MenuItem>
                                        ))}
                                    </Select>
                                </FormControl>
                                {hasSopSamples && (
                                    <Tooltip title={t('inspector.viewSopExample')} arrow>
                                        <IconButton
                                            size="small"
                                            color="primary"
                                            onClick={() => setSampleLightboxOpen(true)}
                                            aria-label={t('inspector.viewSopExample')}
                                            sx={{
                                                border: 1,
                                                borderColor: 'divider',
                                                borderRadius: 1.5,
                                                flexShrink: 0,
                                                height: 40,
                                                width: 40,
                                            }}
                                        >
                                            <PhotoLibraryOutlinedIcon fontSize="small" />
                                        </IconButton>
                                    </Tooltip>
                                )}
                            </Stack>
                        </Stack>

                        {/* 2. Simple Folder Progress Bar + Optional Collapsible Checklist */}
                        <Box
                            sx={{
                                p: 1.25,
                                borderRadius: 2,
                                bgcolor: 'action.hover',
                                border: 1,
                                borderColor: 'divider',
                            }}
                        >
                            <Stack spacing={0.75}>
                                <Stack direction="row" justifyContent="space-between" alignItems="center">
                                    <Typography variant="caption" fontWeight={700}>
                                        {t('simple.inspector.progress', {
                                            done: folderChecklist.completedPhotos,
                                            total: SOP_TOTAL_REQUIRED_PHOTOS,
                                        })}
                                    </Typography>
                                    <Typography variant="caption" fontWeight={700} color="primary.main">
                                        {folderChecklist.pct}%
                                    </Typography>
                                </Stack>
                                <LinearProgress
                                    variant="determinate"
                                    value={Math.min(100, folderChecklist.pct)}
                                    color={folderChecklist.pct >= 100 ? 'success' : 'primary'}
                                    sx={{ height: 6, borderRadius: 999 }}
                                />
                                <Button
                                    size="small"
                                    variant="text"
                                    onClick={() => setSimpleChecklistOpen((v) => !v)}
                                    sx={{ alignSelf: 'flex-start', textTransform: 'none', py: 0, px: 0.5, fontSize: '0.73rem' }}
                                >
                                    {simpleChecklistOpen
                                        ? t('simple.inspector.hideChecklist')
                                        : t('simple.inspector.showChecklist')}
                                </Button>
                                {simpleChecklistOpen && (
                                    <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap>
                                        {folderChecklist.rows.map((row) => (
                                            <Chip
                                                key={row.id}
                                                size="small"
                                                clickable
                                                label={`${row.shortLabel.split(' ')[0]} ${row.count}/${row.minExpectedCount || 'opt'}`}
                                                color={
                                                    draft.sopCategory === row.id
                                                        ? 'primary'
                                                        : row.met
                                                          ? 'success'
                                                          : row.partial
                                                            ? 'warning'
                                                            : 'default'
                                                }
                                                variant={draft.sopCategory === row.id ? 'filled' : 'outlined'}
                                                onClick={() =>
                                                    updateDraft((prev) => ({
                                                        ...prev,
                                                        sopCategory: row.id,
                                                    }))
                                                }
                                                sx={{ height: 22, fontSize: '0.67rem' }}
                                            />
                                        ))}
                                    </Stack>
                                )}
                            </Stack>
                        </Box>

                        <Divider />

                        {/* 3. Plain Village & District Names */}
                        <Stack spacing={1.1}>
                            <Typography variant="caption" fontWeight={700} color="text.secondary">
                                {t('simple.inspector.locationTitle')}
                            </Typography>
                            <TextField
                                size="small"
                                fullWidth
                                label={t('inspector.village')}
                                value={draft.village}
                                onChange={(e) =>
                                    updateDraft((prev) => ({ ...prev, village: e.target.value }))
                                }
                            />
                            <TextField
                                size="small"
                                fullWidth
                                label={t('inspector.district')}
                                value={draft.district}
                                onChange={(e) =>
                                    updateDraft((prev) => ({ ...prev, district: e.target.value }))
                                }
                            />
                        </Stack>

                        {/* 4. Optional Short Note */}
                        <TextField
                            size="small"
                            fullWidth
                            multiline
                            minRows={2}
                            label={t('inspector.reviewNote')}
                            placeholder={t('simple.inspector.notePlaceholder')}
                            value={draft.reviewNote}
                            onChange={(e) =>
                                updateDraft((prev) => ({ ...prev, reviewNote: e.target.value }))
                            }
                        />
                    </Stack>
                </Box>
            ) : (
                <>
            {/* Compact 3-Tab Switcher */}
            <Tabs
                value={activeTab}
                onChange={(_e, v) => setActiveTab(Number(v))}
                variant="fullWidth"
                sx={{ minHeight: 38, borderBottom: 1, borderColor: 'divider', flexShrink: 0 }}
            >
                <Tab
                    icon={<FactCheckOutlinedIcon sx={{ fontSize: '0.95rem' }} />}
                    iconPosition="start"
                    label={t('inspector.tab.sop', {
                        done: folderChecklist.completedPhotos,
                        total: SOP_TOTAL_REQUIRED_PHOTOS,
                    })}
                    sx={{ minHeight: 38, py: 0.5, fontSize: '0.72rem', textTransform: 'none', fontWeight: 700 }}
                />
                <Tab
                    icon={<PlaceOutlinedIcon sx={{ fontSize: '0.95rem' }} />}
                    iconPosition="start"
                    label={t('inspector.tab.location')}
                    sx={{ minHeight: 38, py: 0.5, fontSize: '0.72rem', textTransform: 'none', fontWeight: 700 }}
                />
                <Tab
                    icon={<DescriptionOutlinedIcon sx={{ fontSize: '0.95rem' }} />}
                    iconPosition="start"
                    label={t('inspector.tab.ocr')}
                    sx={{ minHeight: 38, py: 0.5, fontSize: '0.72rem', textTransform: 'none', fontWeight: 700 }}
                />
            </Tabs>

            {/* Independently Scrollable Tab Body (never overflows viewport) */}
            <Box sx={{ flex: 1, minHeight: 0, overflowY: 'auto', p: 1.4 }}>
                {/* TAB 0: SOP Category, Rename Preview, 15-Item / 34-Photo Checklist & Doc-1 Audit */}
                {activeTab === 0 && (
                    <Stack spacing={1.25}>
                        <Stack direction="row" alignItems="center" justifyContent="space-between">
                            <Typography variant="caption" fontWeight={700} color="text.secondary">
                                {t('inspector.sopCategory')}
                            </Typography>
                            {photo.sopConfidence !== null && photo.sopConfidence !== undefined && (
                                <Chip
                                    size="small"
                                    variant="outlined"
                                    label={`${Math.round(photo.sopConfidence * 100)}% · ${photo.sopSource || 'auto'}`}
                                    sx={{ height: 19, fontSize: '0.65rem', fontFamily: MONO_FONT }}
                                />
                            )}
                        </Stack>

                        <Stack direction="row" spacing={0.75} alignItems="center">
                            <FormControl size="small" fullWidth>
                                <InputLabel id="inspector-sop-cat-label">{t('inspector.sopCategory')}</InputLabel>
                                <Select
                                    labelId="inspector-sop-cat-label"
                                    label={t('inspector.sopCategory')}
                                    value={draft.sopCategory}
                                    onChange={(e) =>
                                        updateDraft((prev) => ({ ...prev, sopCategory: String(e.target.value) }))
                                    }
                                >
                                    <MenuItem value="">
                                        <em>{t('inspector.unclassified')}</em>
                                    </MenuItem>
                                    {SOP_CATEGORY_OPTIONS.map((opt) => (
                                        <MenuItem key={opt.id} value={opt.id}>
                                            {sopLabel(opt.id)}
                                            {opt.minExpectedCount > 0 ? ` (${opt.minExpectedCount})` : ''}
                                        </MenuItem>
                                    ))}
                                </Select>
                            </FormControl>
                            {hasSopSamples && (
                                <Tooltip title={t('inspector.viewSopExample')} arrow>
                                    <IconButton
                                        size="small"
                                        color="primary"
                                        onClick={() => setSampleLightboxOpen(true)}
                                        aria-label={t('inspector.viewSopExample')}
                                        sx={{
                                            border: 1,
                                            borderColor: 'divider',
                                            borderRadius: 1.5,
                                            flexShrink: 0,
                                            height: 40,
                                            width: 40,
                                        }}
                                    >
                                        <PhotoLibraryOutlinedIcon fontSize="small" />
                                    </IconButton>
                                </Tooltip>
                            )}
                        </Stack>

                        {/* Auto-Rename Filename Preview */}
                        <Stack
                            direction="row"
                            spacing={0.6}
                            alignItems="center"
                            sx={{
                                px: 1,
                                py: 0.55,
                                borderRadius: 1,
                                bgcolor: 'action.hover',
                                border: 1,
                                borderColor: 'divider',
                            }}
                        >
                            <DriveFileRenameOutlineIcon fontSize="small" color="primary" sx={{ fontSize: '0.95rem' }} />
                            <Typography
                                variant="caption"
                                noWrap
                                title={predictedFilename}
                                sx={{ fontFamily: MONO_FONT, fontSize: '0.69rem' }}
                            >
                                validated/: <strong>{predictedFilename}</strong>
                            </Typography>
                        </Stack>

                        {photo.sopReason && (
                            <Typography variant="caption" color="text.secondary" sx={{ lineHeight: 1.3 }}>
                                AI note: {photo.sopReason}
                            </Typography>
                        )}

                        {/* Document 1 Compliance Checklist (#08) */}
                        {isDocCategory && (
                            <Box
                                sx={{
                                    p: 1.15,
                                    borderRadius: 1.5,
                                    border: 1,
                                    borderColor: existingDocIssues.length > 0 ? 'warning.main' : 'divider',
                                    bgcolor: 'action.hover',
                                }}
                            >
                                <Stack direction="row" spacing={0.6} alignItems="center" sx={{ mb: 0.75 }}>
                                    <WarningAmberIcon
                                        fontSize="small"
                                        color={existingDocIssues.length > 0 ? 'warning' : 'success'}
                                    />
                                    <Typography variant="caption" fontWeight={700}>
                                        Document 1 Compliance (#08)
                                    </Typography>
                                </Stack>

                                <Stack direction="row" spacing={1} sx={{ mb: 0.5 }}>
                                    <FormControl size="small" sx={{ flex: 1 }}>
                                        <InputLabel>Doc Type</InputLabel>
                                        <Select
                                            label="Doc Type"
                                            value={draft.docAudit.docType}
                                            onChange={(e) =>
                                                updateDraft((prev) => ({
                                                    ...prev,
                                                    docAudit: { ...prev.docAudit, docType: String(e.target.value) },
                                                }))
                                            }
                                        >
                                            <MenuItem value="BAPB_P1">BAPB Page 1</MenuItem>
                                            <MenuItem value="BAPB_P2">BAPB Page 2</MenuItem>
                                            <MenuItem value="SURAT_JALAN_AUCMA">Surat Jalan AUCMA</MenuItem>
                                            <MenuItem value="DELIVERY_NOTE_WILOG">WILOG Delivery Note</MenuItem>
                                            <MenuItem value="OTHER">Other Document</MenuItem>
                                        </Select>
                                    </FormControl>
                                    <TextField
                                        size="small"
                                        label="Stamps"
                                        type="number"
                                        inputProps={{ min: 0, max: 10 }}
                                        sx={{ width: 82 }}
                                        value={draft.docAudit.stampCount}
                                        onChange={(e) =>
                                            updateDraft((prev) => ({
                                                ...prev,
                                                docAudit: { ...prev.docAudit, stampCount: e.target.value },
                                            }))
                                        }
                                    />
                                </Stack>

                                <Stack spacing={-0.5}>
                                    <FormControlLabel
                                        control={
                                            <Checkbox
                                                size="small"
                                                checked={draft.docAudit.hasSignatures}
                                                onChange={(e) =>
                                                    updateDraft((prev) => ({
                                                        ...prev,
                                                        docAudit: { ...prev.docAudit, hasSignatures: e.target.checked },
                                                    }))
                                                }
                                            />
                                        }
                                        label={<Typography variant="caption">Signatures &amp; names present</Typography>}
                                    />
                                    <FormControlLabel
                                        control={
                                            <Checkbox
                                                size="small"
                                                checked={draft.docAudit.dateFilled}
                                                onChange={(e) =>
                                                    updateDraft((prev) => ({
                                                        ...prev,
                                                        docAudit: { ...prev.docAudit, dateFilled: e.target.checked },
                                                    }))
                                                }
                                            />
                                        }
                                        label={<Typography variant="caption">Receive / BAPB date filled</Typography>}
                                    />
                                    <FormControlLabel
                                        control={
                                            <Checkbox
                                                size="small"
                                                checked={!draft.docAudit.stampOverlapsSignature}
                                                onChange={(e) =>
                                                    updateDraft((prev) => ({
                                                        ...prev,
                                                        docAudit: {
                                                            ...prev.docAudit,
                                                            stampOverlapsSignature: !e.target.checked,
                                                        },
                                                    }))
                                                }
                                            />
                                        }
                                        label={<Typography variant="caption">Stamp does NOT cover signature</Typography>}
                                    />
                                    <FormControlLabel
                                        control={
                                            <Checkbox
                                                size="small"
                                                checked={!draft.docAudit.hasScribbles}
                                                onChange={(e) =>
                                                    updateDraft((prev) => ({
                                                        ...prev,
                                                        docAudit: { ...prev.docAudit, hasScribbles: !e.target.checked },
                                                    }))
                                                }
                                            />
                                        }
                                        label={<Typography variant="caption">Clean (no scribbles / corat-coret)</Typography>}
                                    />
                                </Stack>

                                {existingDocIssues.length > 0 && (
                                    <Alert
                                        severity="warning"
                                        sx={{ mt: 0.5, py: 0, '& .MuiAlert-message': { fontSize: '0.7rem' } }}
                                    >
                                        {existingDocIssues.join(' • ')}
                                    </Alert>
                                )}
                            </Box>
                        )}

                        <Divider />

                        {/* Live 15-Item / 34-Photo Folder Checklist (click any chip to quick-assign!) */}
                        <Stack spacing={0.75}>
                            <Stack direction="row" alignItems="center" justifyContent="space-between" spacing={0.5}>
                                <Typography variant="caption" fontWeight={700} noWrap title={folderScopeLabel}>
                                    Folder Checklist ({folderScopeLabel})
                                </Typography>
                                <Typography
                                    variant="caption"
                                    fontWeight={700}
                                    color={folderChecklist.pct >= 100 ? 'success.main' : 'primary.main'}
                                    sx={{ fontFamily: MONO_FONT, flexShrink: 0 }}
                                >
                                    {folderChecklist.completedPhotos}/{SOP_TOTAL_REQUIRED_PHOTOS} ({folderChecklist.pct}%)
                                </Typography>
                            </Stack>
                            <LinearProgress
                                variant="determinate"
                                value={folderChecklist.pct}
                                color={folderChecklist.pct >= 100 ? 'success' : 'primary'}
                                sx={{ height: 5, borderRadius: 999 }}
                            />
                            <Typography variant="caption" color="text.secondary" sx={{ fontSize: '0.67rem' }}>
                                Click any item below to assign it to the current photo:
                            </Typography>
                            <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap>
                                {folderChecklist.rows.map((cat) => {
                                    const selected = draft.sopCategory === cat.id;
                                    const badgeText = cat.conditional
                                        ? `${cat.shortLabel.replace(' (Opt)', '')} (${cat.count})`
                                        : `#${cat.code} ${cat.count}/${cat.minExpectedCount}`;
                                    return (
                                        <Tooltip
                                            key={cat.id}
                                            title={`${cat.shortLabel} — ${cat.count}${cat.conditional ? ' optional' : ` / ${cat.minExpectedCount} required`}. Click to assign.`}
                                        >
                                            <Chip
                                                size="small"
                                                clickable
                                                variant={selected ? 'filled' : cat.met ? 'filled' : 'outlined'}
                                                color={
                                                    selected
                                                        ? 'primary'
                                                        : cat.met
                                                          ? 'success'
                                                          : cat.partial
                                                            ? 'warning'
                                                            : 'default'
                                                }
                                                label={badgeText}
                                                onClick={() =>
                                                    updateDraft((prev) => ({ ...prev, sopCategory: cat.id }))
                                                }
                                                sx={{
                                                    height: 22,
                                                    fontSize: '0.66rem',
                                                    fontWeight: selected || cat.met ? 700 : 500,
                                                }}
                                            />
                                        </Tooltip>
                                    );
                                })}
                            </Stack>
                        </Stack>
                    </Stack>
                )}

                {/* TAB 1: Location & Mini GPS Map */}
                {activeTab === 1 && (
                    <Stack spacing={1.2}>
                        <Stack direction="row" alignItems="center" justifyContent="space-between">
                            <Typography variant="caption" fontWeight={700} color="text.secondary">
                                LOCATION &amp; WATERMARK GPS
                            </Typography>
                            {photo.validatedFolder && (
                                <Chip
                                    size="small"
                                    variant="outlined"
                                    label={photo.validatedFolder}
                                    sx={{ fontFamily: MONO_FONT, fontSize: '0.65rem', height: 20, maxWidth: 185 }}
                                />
                            )}
                        </Stack>

                        <Stack direction="row" spacing={1}>
                            <TextField
                                size="small"
                                fullWidth
                                label="District (Kecamatan)"
                                value={draft.district}
                                onChange={(e) => updateDraft((prev) => ({ ...prev, district: e.target.value }))}
                            />
                            <TextField
                                size="small"
                                fullWidth
                                label="Village (Desa)"
                                value={draft.village}
                                onChange={(e) => updateDraft((prev) => ({ ...prev, village: e.target.value }))}
                            />
                        </Stack>

                        <Stack direction="row" spacing={1}>
                            <TextField
                                size="small"
                                fullWidth
                                label="Latitude"
                                placeholder="-6.66058"
                                value={draft.lat}
                                onChange={(e) => updateDraft((prev) => ({ ...prev, lat: e.target.value }))}
                                inputProps={{ style: { fontFamily: MONO_FONT, fontSize: '0.78rem' } }}
                            />
                            <TextField
                                size="small"
                                fullWidth
                                label="Longitude"
                                placeholder="108.37685"
                                value={draft.lng}
                                onChange={(e) => updateDraft((prev) => ({ ...prev, lng: e.target.value }))}
                                inputProps={{ style: { fontFamily: MONO_FONT, fontSize: '0.78rem' } }}
                            />
                        </Stack>

                        <MiniGpsMap
                            lat={parsedLat}
                            lng={parsedLng}
                            accuracyMeters={photo.photoAccuracyM}
                            label={[draft.district, draft.village].filter(Boolean).join(' / ') || photo.filename}
                            height={210}
                        />

                        {photo.photoCapturedAt && (
                            <Typography variant="caption" color="text.secondary">
                                Camera Watermark Timestamp: <strong>{photo.photoCapturedAt}</strong>
                            </Typography>
                        )}
                    </Stack>
                )}

                {/* TAB 2: Reviewer Note, Audit Badge & Raw OCR Text */}
                {activeTab === 2 && (
                    <Stack spacing={1.25}>
                        {photo.reviewedAt && (
                            <Chip
                                size="small"
                                color="success"
                                variant="outlined"
                                icon={<FactCheckOutlinedIcon sx={{ fontSize: '0.9rem !important' }} />}
                                label={`Human Reviewed · ${new Date(photo.reviewedAt).toLocaleString()}`}
                                sx={{ fontSize: '0.68rem', height: 22, alignSelf: 'flex-start' }}
                            />
                        )}

                        <TextField
                            size="small"
                            fullWidth
                            multiline
                            minRows={2}
                            label="Reviewer Note (saved to SQLite & manifest.json)"
                            placeholder="Optional audit note, rejection reason, or correction…"
                            value={draft.reviewNote}
                            onChange={(e) => updateDraft((prev) => ({ ...prev, reviewNote: e.target.value }))}
                        />

                        <Divider />

                        <Stack spacing={0.5}>
                            <Typography variant="caption" color="text.secondary">
                                <strong>Source File:</strong>{' '}
                                <Box component="span" sx={{ fontFamily: MONO_FONT }}>
                                    {photo.filename}
                                </Box>
                            </Typography>
                            {photo.validatedFilename && photo.validatedFilename !== photo.filename && (
                                <Typography variant="caption" color="primary.main">
                                    <strong>Validated Name:</strong>{' '}
                                    <Box component="span" sx={{ fontFamily: MONO_FONT }}>
                                        {photo.validatedFilename}
                                    </Box>
                                </Typography>
                            )}
                            <Typography variant="caption" color="text.secondary">
                                <strong>Sender:</strong> {photo.senderName || photo.sender || '—'}{' '}
                                {photo.senderNumber ? `(${photo.senderNumber})` : ''}
                            </Typography>
                            <Typography variant="caption" color="text.secondary">
                                <strong>Group:</strong> {photo.groupName || '—'} · <strong>Batch:</strong> {photo.folderName}
                            </Typography>
                            <Typography variant="caption" color="text.secondary">
                                <strong>Source:</strong> {photo.validationSource || '—'} · <strong>Uploaded:</strong>{' '}
                                {photo.timestamp || '—'}
                            </Typography>
                            {photo.caption && (
                                <Typography variant="caption" color="text.secondary">
                                    <strong>Caption:</strong> {photo.caption}
                                </Typography>
                            )}
                        </Stack>

                        <Box>
                            <Typography variant="caption" fontWeight={700} color="text.secondary">
                                RAW OCR TEXT
                            </Typography>
                            <Box
                                component="pre"
                                sx={{
                                    mt: 0.5,
                                    mb: 0,
                                    p: 1,
                                    borderRadius: 1,
                                    bgcolor: 'action.hover',
                                    fontFamily: MONO_FONT,
                                    fontSize: '0.68rem',
                                    whiteSpace: 'pre-wrap',
                                    wordBreak: 'break-word',
                                    maxHeight: 200,
                                    overflowY: 'auto',
                                }}
                            >
                                {photo.ocrText || '(No OCR text recorded yet — click "Re-Analyze")'}
                            </Box>
                        </Box>
                    </Stack>
                )}
            </Box>
                </>
            )}
            <SopSampleLightbox
                open={sampleLightboxOpen}
                allSamples={allSopSamples}
                categoryId={draft.sopCategory && draft.sopCategory !== 'non_sop' ? draft.sopCategory : null}
                onClose={() => setSampleLightboxOpen(false)}
            />
        </Paper>
    );
}
