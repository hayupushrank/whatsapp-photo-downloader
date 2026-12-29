import { useCallback, useEffect, useState } from 'react';
import {
    Alert,
    Box,
    Button,
    Chip,
    CircularProgress,
    Dialog,
    DialogContent,
    DialogTitle,
    Divider,
    Grid,
    IconButton,
    Paper,
    Stack,
    Tab,
    Tabs,
    TextField,
    Tooltip,
    Typography,
} from '@mui/material';
import CheckCircleOutlineIcon from '@mui/icons-material/CheckCircleOutline';
import ChevronLeftIcon from '@mui/icons-material/ChevronLeft';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import CloseIcon from '@mui/icons-material/Close';
import CollectionsOutlinedIcon from '@mui/icons-material/CollectionsOutlined';
import GridViewOutlinedIcon from '@mui/icons-material/GridViewOutlined';
import HourglassEmptyIcon from '@mui/icons-material/HourglassEmpty';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import PendingActionsOutlinedIcon from '@mui/icons-material/PendingActionsOutlined';
import RefreshIcon from '@mui/icons-material/Refresh';
import SaveIcon from '@mui/icons-material/Save';
import {
    fetchKdmpDetail,
    regenerateKdmpCollage,
    validateKdmp,
} from '../../api';
import { useI18n } from '../../i18n/I18nContext';
import { MONO_FONT } from '../../theme';
import type { KdmpPhotoItem, KdmpSite, KdmpStatus, KdmpValidationLog } from '../../types';
import { formatShortDateTime } from '../../utils/formatters';

interface KdmpDetailDialogProps {
    nikKdmp: string | null;
    onClose: () => void;
    onSaved: () => void;
    onNotify: (message: string, severity?: 'success' | 'error' | 'info') => void;
}

const QUICK_REASONS_ID = ['Kurang foto', 'Foto kurang jelas', 'Salah foto', 'Dokumen belum lengkap'];
const QUICK_REASONS_EN = ['Missing photos', 'Blurry photo', 'Wrong photo', 'Incomplete document'];

function statusChipColor(status: KdmpStatus): 'success' | 'warning' | 'default' {
    if (status === 'Done') return 'success';
    if (status === 'Pending') return 'warning';
    return 'default';
}

export function KdmpDetailDialog({
    nikKdmp,
    onClose,
    onSaved,
    onNotify,
}: KdmpDetailDialogProps) {
    const { lang } = useI18n();
    const isId = lang === 'id';
    const quickReasons = isId ? QUICK_REASONS_ID : QUICK_REASONS_EN;

    const [loading, setLoading] = useState(false);
    const [saving, setSaving] = useState(false);
    const [buildingCollage, setBuildingCollage] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const [site, setSite] = useState<KdmpSite | null>(null);
    const [photos, setPhotos] = useState<KdmpPhotoItem[]>([]);
    const [logs, setLogs] = useState<KdmpValidationLog[]>([]);

    const [viewTab, setViewTab] = useState(0); // 0 = gallery, 1 = combined collage
    const [draftStatus, setDraftStatus] = useState<KdmpStatus>('Done');
    const [draftReason, setDraftReason] = useState('');
    const [lightboxIdx, setLightboxIdx] = useState<number | null>(null);

    const loadDetail = useCallback(async (targetNik: string) => {
        setLoading(true);
        setError(null);
        try {
            const res = await fetchKdmpDetail(targetNik);
            setSite(res.site);
            setPhotos(res.photos);
            setLogs(res.validationLogs);
            setDraftStatus(res.site.status === 'Waiting' ? 'Done' : res.site.status);
            setDraftReason(res.site.reason || '');
        } catch (err: unknown) {
            setError(err instanceof Error ? err.message : 'Failed to load KDMP detail');
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        if (nikKdmp) {
            setViewTab(0);
            setLightboxIdx(null);
            void loadDetail(nikKdmp);
        }
    }, [nikKdmp, loadDetail]);

    // Arrow key navigation inside full-size lightbox
    useEffect(() => {
        if (lightboxIdx === null) return;
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'ArrowLeft') setLightboxIdx((i) => (i !== null && i > 0 ? i - 1 : i));
            else if (e.key === 'ArrowRight')
                setLightboxIdx((i) => (i !== null && i < photos.length - 1 ? i + 1 : i));
            else if (e.key === 'Escape') setLightboxIdx(null);
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [lightboxIdx, photos.length]);

    const handleAppendReason = (chip: string) => {
        setDraftReason((prev) => {
            const trimmed = prev.trim();
            if (!trimmed) return chip;
            if (trimmed.toLowerCase().includes(chip.toLowerCase())) return trimmed;
            return `${trimmed}, ${chip}`;
        });
    };

    const handleSave = async () => {
        if (!site || saving) return;
        setSaving(true);
        setError(null);
        try {
            const res = await validateKdmp(site.nikKdmp, {
                status: draftStatus,
                reason: draftReason.trim(),
            });
            setSite(res.site);
            setPhotos(res.photos);
            setLogs(res.validationLogs);
            onNotify(res.message, res.autoExportError ? 'info' : 'success');
            onSaved();
        } catch (err: unknown) {
            setError(err instanceof Error ? err.message : 'Failed to save validation');
        } finally {
            setSaving(false);
        }
    };

    const handleRebuildCollage = async () => {
        if (!site || buildingCollage) return;
        setBuildingCollage(true);
        try {
            const res = await regenerateKdmpCollage(site.nikKdmp);
            setSite(res.site);
            setViewTab(1);
            onNotify(
                isId
                    ? `Gambar gabungan diperbarui (${res.renderedCount}/${res.totalCount} foto).`
                    : `Combined image updated (${res.renderedCount}/${res.totalCount} photos).`,
                'success'
            );
            onSaved();
        } catch (err: unknown) {
            onNotify(err instanceof Error ? err.message : 'Failed to generate combined image', 'error');
        } finally {
            setBuildingCollage(false);
        }
    };

    const activeLightboxPhoto = lightboxIdx !== null ? photos[lightboxIdx] || null : null;

    return (
        <>
            <Dialog open={Boolean(nikKdmp)} onClose={() => !saving && onClose()} maxWidth="xl" fullWidth>
                <DialogTitle
                    sx={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 1.5,
                        py: 1.25,
                    }}
                >
                    <Stack direction="row" spacing={1.25} alignItems="center" sx={{ minWidth: 0 }}>
                        <Box sx={{ minWidth: 0 }}>
                            <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap">
                                <Typography variant="subtitle1" fontWeight={800} sx={{ fontFamily: MONO_FONT }}>
                                    {site?.nikKdmp || nikKdmp}
                                </Typography>
                                {site && (
                                    <Chip
                                        size="small"
                                        label={site.status}
                                        color={statusChipColor(site.status)}
                                        sx={{ fontWeight: 700 }}
                                    />
                                )}
                                <Chip
                                    size="small"
                                    variant="outlined"
                                    label={`${photos.length} ${isId ? 'foto' : 'photos'}`}
                                />
                            </Stack>
                            {site && (
                                <Typography variant="caption" color="text.secondary" noWrap>
                                    {[site.namaKdmp, site.desa, site.kecamatan, site.kabupaten]
                                        .filter(Boolean)
                                        .join(' · ')}
                                </Typography>
                            )}
                        </Box>
                    </Stack>

                    <Stack direction="row" spacing={0.5} alignItems="center">
                        {site?.driveFolderUrl && (
                            <Tooltip title={isId ? 'Buka folder Google Drive' : 'Open Google Drive folder'}>
                                <IconButton
                                    size="small"
                                    component="a"
                                    href={site.driveFolderUrl}
                                    target="_blank"
                                    rel="noreferrer"
                                >
                                    <OpenInNewIcon fontSize="small" />
                                </IconButton>
                            </Tooltip>
                        )}
                        <IconButton size="small" onClick={onClose} disabled={saving}>
                            <CloseIcon fontSize="small" />
                        </IconButton>
                    </Stack>
                </DialogTitle>

                <DialogContent dividers sx={{ p: 0, height: { xs: '78vh', md: '76vh' }, display: 'flex', flexDirection: 'column' }}>
                    {loading && !site ? (
                        <Box sx={{ flex: 1, display: 'grid', placeItems: 'center' }}>
                            <CircularProgress />
                        </Box>
                    ) : (
                        <Box sx={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: { xs: 'column', md: 'row' } }}>
                            {/* Left Main Area: Photo Gallery Grid / Combined Collage */}
                            <Box sx={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', borderRight: { md: 1 }, borderColor: 'divider' }}>
                                <Stack
                                    direction="row"
                                    alignItems="center"
                                    justifyContent="space-between"
                                    sx={{ px: 1.5, borderBottom: 1, borderColor: 'divider', flexShrink: 0 }}
                                >
                                    <Tabs value={viewTab} onChange={(_e, v) => setViewTab(Number(v))}>
                                        <Tab
                                            icon={<GridViewOutlinedIcon fontSize="small" />}
                                            iconPosition="start"
                                            label={`${isId ? 'Semua Foto' : 'All Photos'} (${photos.length})`}
                                            sx={{ minHeight: 42, textTransform: 'none', fontWeight: 600 }}
                                        />
                                        <Tab
                                            icon={<CollectionsOutlinedIcon fontSize="small" />}
                                            iconPosition="start"
                                            label={isId ? 'Gambar Gabungan' : 'Combined Image'}
                                            sx={{ minHeight: 42, textTransform: 'none', fontWeight: 600 }}
                                        />
                                    </Tabs>
                                    {viewTab === 1 && (
                                        <Button
                                            size="small"
                                            variant="text"
                                            disabled={buildingCollage || photos.length === 0}
                                            startIcon={buildingCollage ? <CircularProgress size={13} /> : <RefreshIcon fontSize="small" />}
                                            onClick={() => void handleRebuildCollage()}
                                        >
                                            {isId ? 'Buat Ulang' : 'Rebuild'}
                                        </Button>
                                    )}
                                </Stack>

                                <Box sx={{ flex: 1, minHeight: 0, overflowY: 'auto', p: 1.5, bgcolor: 'background.default' }}>
                                    {viewTab === 0 ? (
                                        photos.length === 0 ? (
                                            <Box sx={{ py: 8, textAlign: 'center' }}>
                                                <Typography variant="body2" color="text.secondary">
                                                    {isId
                                                        ? 'Belum ada foto untuk KDMP ini. Sinkronkan dari Google Drive atau WhatsApp.'
                                                        : 'No photos linked to this KDMP yet. Sync from Google Drive or WhatsApp.'}
                                                </Typography>
                                            </Box>
                                        ) : (
                                            <Grid container spacing={1.25}>
                                                {photos.map((p, idx) => (
                                                    <Grid key={p.id} size={{ xs: 6, sm: 4, lg: 3 }}>
                                                        <Paper
                                                            variant="outlined"
                                                            onClick={() => setLightboxIdx(idx)}
                                                            sx={{
                                                                overflow: 'hidden',
                                                                borderRadius: 1.5,
                                                                cursor: 'pointer',
                                                                transition: 'transform 120ms, box-shadow 120ms',
                                                                '&:hover': { transform: 'translateY(-1px)', boxShadow: 3 },
                                                            }}
                                                        >
                                                            <Box sx={{ position: 'relative', aspectRatio: '4 / 3', bgcolor: '#0b1017' }}>
                                                                <Box
                                                                    component="img"
                                                                    src={p.imageUrl}
                                                                    alt={p.filename}
                                                                    loading="lazy"
                                                                    sx={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                                                                />
                                                                <Chip
                                                                    size="small"
                                                                    label={`${String(idx + 1).padStart(2, '0')} · ${p.source === 'drive' ? 'Drive' : 'WA'}`}
                                                                    sx={{
                                                                        position: 'absolute',
                                                                        top: 6,
                                                                        left: 6,
                                                                        height: 19,
                                                                        fontSize: '0.62rem',
                                                                        fontWeight: 700,
                                                                        bgcolor: 'rgba(15,23,42,0.78)',
                                                                        color: '#f8fafc',
                                                                    }}
                                                                />
                                                            </Box>
                                                            <Typography
                                                                variant="caption"
                                                                noWrap
                                                                sx={{ display: 'block', px: 0.85, py: 0.45, fontFamily: MONO_FONT, fontSize: '0.65rem' }}
                                                                title={p.filename}
                                                            >
                                                                {p.filename}
                                                            </Typography>
                                                        </Paper>
                                                    </Grid>
                                                ))}
                                            </Grid>
                                        )
                                    ) : site?.hasCollage && site.collageUrl ? (
                                        <Stack spacing={1.25} alignItems="center">
                                            <Box
                                                component="img"
                                                src={site.collageUrl}
                                                alt="Combined KDMP collage"
                                                sx={{ maxWidth: '100%', borderRadius: 1.5, boxShadow: 3 }}
                                            />
                                            {site.collageDriveUrl && (
                                                <Button
                                                    size="small"
                                                    variant="outlined"
                                                    component="a"
                                                    href={site.collageDriveUrl}
                                                    target="_blank"
                                                    rel="noreferrer"
                                                    startIcon={<OpenInNewIcon fontSize="small" />}
                                                >
                                                    {isId ? 'Buka Gambar Gabungan di Drive' : 'Open Combined Image on Drive'}
                                                </Button>
                                            )}
                                        </Stack>
                                    ) : (
                                        <Box sx={{ py: 8, textAlign: 'center' }}>
                                            <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
                                                {isId
                                                    ? 'Gambar gabungan belum dibuat. Klik tombol di bawah atau simpan verifikasi.'
                                                    : 'No combined image yet. Click below or save a verification.'}
                                            </Typography>
                                            <Button
                                                variant="contained"
                                                disabled={buildingCollage || photos.length === 0}
                                                startIcon={buildingCollage ? <CircularProgress size={16} color="inherit" /> : <CollectionsOutlinedIcon />}
                                                onClick={() => void handleRebuildCollage()}
                                            >
                                                {isId ? 'Buat Gambar Gabungan' : 'Generate Combined Image'}
                                            </Button>
                                        </Box>
                                    )}
                                </Box>
                            </Box>

                            {/* Right Sticky Verification Panel */}
                            <Box sx={{ width: { xs: '100%', md: 340 }, flexShrink: 0, overflowY: 'auto', p: 2 }}>
                                <Stack spacing={2}>
                                    {error && <Alert severity="error">{error}</Alert>}

                                    <Box>
                                        <Typography variant="caption" fontWeight={700} color="text.secondary">
                                            {isId ? 'Status Verifikasi' : 'Verification Status'}
                                        </Typography>
                                        <Stack direction="row" spacing={0.75} sx={{ mt: 0.75 }}>
                                            <Button
                                                fullWidth
                                                size="small"
                                                variant={draftStatus === 'Done' ? 'contained' : 'outlined'}
                                                color="success"
                                                startIcon={<CheckCircleOutlineIcon />}
                                                onClick={() => setDraftStatus('Done')}
                                            >
                                                Done
                                            </Button>
                                            <Button
                                                fullWidth
                                                size="small"
                                                variant={draftStatus === 'Pending' ? 'contained' : 'outlined'}
                                                color="warning"
                                                startIcon={<PendingActionsOutlinedIcon />}
                                                onClick={() => setDraftStatus('Pending')}
                                            >
                                                Pending
                                            </Button>
                                            <Button
                                                fullWidth
                                                size="small"
                                                variant={draftStatus === 'Waiting' ? 'contained' : 'outlined'}
                                                color="inherit"
                                                startIcon={<HourglassEmptyIcon />}
                                                onClick={() => setDraftStatus('Waiting')}
                                            >
                                                Waiting
                                            </Button>
                                        </Stack>
                                    </Box>

                                    {draftStatus === 'Pending' && (
                                        <Box>
                                            <Typography variant="caption" color="text.secondary" sx={{ mb: 0.6, display: 'block' }}>
                                                {isId ? 'Pilih alasan cepat:' : 'Quick reasons:'}
                                            </Typography>
                                            <Stack direction="row" spacing={0.6} flexWrap="wrap" useFlexGap>
                                                {quickReasons.map((chip) => (
                                                    <Chip
                                                        key={chip}
                                                        size="small"
                                                        clickable
                                                        variant="outlined"
                                                        color="warning"
                                                        label={chip}
                                                        onClick={() => handleAppendReason(chip)}
                                                    />
                                                ))}
                                            </Stack>
                                        </Box>
                                    )}

                                    <TextField
                                        fullWidth
                                        multiline
                                        minRows={3}
                                        size="small"
                                        label={isId ? 'Catatan / Alasan' : 'Reason / Remark'}
                                        placeholder={
                                            isId
                                                ? 'Contoh: kurang foto #05, foto BAPB buram…'
                                                : 'e.g. missing photo #05, blurry document…'
                                        }
                                        value={draftReason}
                                        onChange={(e) => setDraftReason(e.target.value)}
                                    />

                                    <Button
                                        fullWidth
                                        variant="contained"
                                        size="medium"
                                        disabled={saving}
                                        startIcon={saving ? <CircularProgress size={16} color="inherit" /> : <SaveIcon />}
                                        onClick={() => void handleSave()}
                                        sx={{ borderRadius: 2, py: 1 }}
                                    >
                                        {saving
                                            ? isId
                                                ? 'Menyimpan & Membuat Kolase…'
                                                : 'Saving & Building Image…'
                                            : isId
                                              ? 'Simpan Verifikasi'
                                              : 'Save Verification'}
                                    </Button>

                                    <Divider />

                                    <Box>
                                        <Typography variant="caption" fontWeight={700} color="text.secondary">
                                            {isId ? 'Riwayat Verifikasi' : 'Validation History'} ({logs.length})
                                        </Typography>
                                        {logs.length === 0 ? (
                                            <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.75 }}>
                                                {isId ? 'Belum pernah diverifikasi.' : 'No validation history yet.'}
                                            </Typography>
                                        ) : (
                                            <Stack spacing={0.85} sx={{ mt: 1 }}>
                                                {logs.map((lg) => (
                                                    <Paper key={lg.id} variant="outlined" sx={{ p: 1, borderRadius: 1.5 }}>
                                                        <Stack direction="row" justifyContent="space-between" alignItems="center">
                                                            <Chip
                                                                size="small"
                                                                label={lg.status}
                                                                color={statusChipColor(lg.status)}
                                                                sx={{ height: 19, fontSize: '0.64rem', fontWeight: 700 }}
                                                            />
                                                            <Typography variant="caption" color="text.secondary" sx={{ fontSize: '0.66rem' }}>
                                                                {formatShortDateTime(lg.validatedAt)}
                                                            </Typography>
                                                        </Stack>
                                                        {lg.reason && (
                                                            <Typography variant="caption" sx={{ display: 'block', mt: 0.45 }}>
                                                                {lg.reason}
                                                            </Typography>
                                                        )}
                                                    </Paper>
                                                ))}
                                            </Stack>
                                        )}
                                    </Box>
                                </Stack>
                            </Box>
                        </Box>
                    )}
                </DialogContent>
            </Dialog>

            {/* Full-Size Photo Lightbox */}
            <Dialog
                open={Boolean(activeLightboxPhoto)}
                onClose={() => setLightboxIdx(null)}
                maxWidth="lg"
                fullWidth
                PaperProps={{ sx: { bgcolor: '#0b1017', color: '#f8fafc' } }}
            >
                <DialogTitle sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', py: 1 }}>
                    <Typography variant="caption" sx={{ fontFamily: MONO_FONT }}>
                        {activeLightboxPhoto
                            ? `${(lightboxIdx ?? 0) + 1} / ${photos.length} · ${activeLightboxPhoto.filename}`
                            : ''}
                    </Typography>
                    <IconButton size="small" onClick={() => setLightboxIdx(null)} sx={{ color: '#e2e8f0' }}>
                        <CloseIcon fontSize="small" />
                    </IconButton>
                </DialogTitle>
                <DialogContent sx={{ position: 'relative', display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: '70vh', p: 2 }}>
                    {activeLightboxPhoto && (
                        <Box
                            component="img"
                            src={activeLightboxPhoto.imageUrl}
                            alt={activeLightboxPhoto.filename}
                            sx={{ maxWidth: '100%', maxHeight: '74vh', objectFit: 'contain' }}
                        />
                    )}
                    {photos.length > 1 && (
                        <>
                            <IconButton
                                disabled={(lightboxIdx ?? 0) <= 0}
                                onClick={() => setLightboxIdx((i) => (i !== null && i > 0 ? i - 1 : i))}
                                sx={{ position: 'absolute', left: 12, bgcolor: 'rgba(15,23,42,0.75)', color: '#fff' }}
                            >
                                <ChevronLeftIcon />
                            </IconButton>
                            <IconButton
                                disabled={(lightboxIdx ?? 0) >= photos.length - 1}
                                onClick={() =>
                                    setLightboxIdx((i) => (i !== null && i < photos.length - 1 ? i + 1 : i))
                                }
                                sx={{ position: 'absolute', right: 12, bgcolor: 'rgba(15,23,42,0.75)', color: '#fff' }}
                            >
                                <ChevronRightIcon />
                            </IconButton>
                        </>
                    )}
                </DialogContent>
            </Dialog>
        </>
    );
}
