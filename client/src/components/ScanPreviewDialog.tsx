import { useEffect, useMemo, useState } from 'react';
import {
    Alert,
    Box,
    Button,
    Checkbox,
    Chip,
    CircularProgress,
    Dialog,
    DialogActions,
    DialogContent,
    DialogTitle,
    Divider,
    FormControlLabel,
    IconButton,
    InputAdornment,
    List,
    ListItemButton,
    Stack,
    TextField,
    Typography,
} from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';
import DownloadOutlinedIcon from '@mui/icons-material/DownloadOutlined';
import PhotoLibraryOutlinedIcon from '@mui/icons-material/PhotoLibraryOutlined';
import SearchIcon from '@mui/icons-material/Search';
import { cancelScanDownload, confirmScanDownload } from '../api';
import { useI18n } from '../i18n/I18nContext';
import { MONO_FONT } from '../theme';
import type { PendingScanReview } from '../types';

interface ScanPreviewDialogProps {
    review: PendingScanReview | null;
    onNotify: (message: string, severity?: 'success' | 'error' | 'info') => void;
}

function formatShortTime(iso: string): string {
    if (!iso) return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso.slice(0, 16);
    return d.toISOString().slice(0, 16).replace('T', ' ');
}

export function ScanPreviewDialog({ review, onNotify }: ScanPreviewDialogProps) {
    const { lang } = useI18n();
    const isId = lang === 'id';

    const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set());
    const [searchText, setSearchText] = useState('');
    const [busy, setBusy] = useState<'confirm' | 'cancel' | null>(null);
    const [minimized, setMinimized] = useState(false);

    // Select all matched items by default whenever a new scan finishes
    useEffect(() => {
        if (!review) {
            setMinimized(false);
            setSearchText('');
            setBusy(null);
            return;
        }
        setSelectedKeys(new Set(review.items.map((item) => item.key)));
        setMinimized(false);
        setSearchText('');
    }, [review?.id]);

    const filteredItems = useMemo(() => {
        if (!review) return [];
        const q = searchText.trim().toLowerCase();
        if (!q) return review.items;
        return review.items.filter(
            (item) =>
                item.caption.toLowerCase().includes(q) ||
                item.sender.toLowerCase().includes(q) ||
                item.timestamp.toLowerCase().includes(q)
        );
    }, [review, searchText]);

    const selectedPhotoCount = useMemo(() => {
        if (!review) return 0;
        let sum = 0;
        for (const item of review.items) {
            if (selectedKeys.has(item.key)) sum += Math.max(1, item.photoCount || 1);
        }
        return sum;
    }, [review, selectedKeys]);

    if (!review) return null;

    if (minimized) {
        return (
            <Box
                sx={{
                    position: 'fixed',
                    bottom: 20,
                    left: '50%',
                    transform: 'translateX(-50%)',
                    zIndex: (theme) => theme.zIndex.snackbar + 2,
                }}
            >
                <Button
                    variant="contained"
                    color="warning"
                    startIcon={<PhotoLibraryOutlinedIcon fontSize="small" />}
                    onClick={() => setMinimized(false)}
                    sx={{ borderRadius: 99, px: 2.25, boxShadow: 6, fontWeight: 700 }}
                >
                    {isId
                        ? `Konfirmasi Unduhan (~${review.estimatedPhotos} foto)`
                        : `Confirm Download (~${review.estimatedPhotos} photos)`}
                </Button>
            </Box>
        );
    }

    const allFilteredSelected =
        filteredItems.length > 0 && filteredItems.every((item) => selectedKeys.has(item.key));

    const toggleAllFiltered = () => {
        setSelectedKeys((prev) => {
            const next = new Set(prev);
            if (allFilteredSelected) {
                for (const item of filteredItems) next.delete(item.key);
            } else {
                for (const item of filteredItems) next.add(item.key);
            }
            return next;
        });
    };

    const toggleOne = (key: string) => {
        setSelectedKeys((prev) => {
            const next = new Set(prev);
            if (next.has(key)) next.delete(key);
            else next.add(key);
            return next;
        });
    };

    const handleConfirm = async () => {
        setBusy('confirm');
        try {
            const res = await confirmScanDownload(Array.from(selectedKeys));
            onNotify(res.message, 'info');
        } catch (err: unknown) {
            onNotify(err instanceof Error ? err.message : 'Failed to start download.', 'error');
        } finally {
            setBusy(null);
        }
    };

    const handleCancel = async () => {
        setBusy('cancel');
        try {
            const res = await cancelScanDownload();
            onNotify(res.message, 'info');
        } catch (err: unknown) {
            onNotify(err instanceof Error ? err.message : 'Failed to cancel scan review.', 'error');
        } finally {
            setBusy(null);
        }
    };

    return (
        <Dialog open={true} onClose={() => setMinimized(true)} maxWidth="md" fullWidth>
            <DialogTitle sx={{ pb: 1 }}>
                <Stack direction="row" alignItems="center" justifyContent="space-between" spacing={1}>
                    <Stack direction="row" spacing={1} alignItems="center" sx={{ minWidth: 0 }}>
                        <PhotoLibraryOutlinedIcon color="primary" />
                        <Box sx={{ minWidth: 0 }}>
                            <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap">
                                <Typography variant="h6" fontWeight={700} noWrap>
                                    {isId ? 'Konfirmasi Unduhan Foto' : 'Confirm Photos to Download'}
                                </Typography>
                                <Chip
                                    size="small"
                                    color={review.mode === 'caption' ? 'info' : 'primary'}
                                    label={
                                        review.mode === 'caption'
                                            ? `Caption: "${review.query}"`
                                            : isId
                                              ? 'Riwayat Grup'
                                              : 'History Scan'
                                    }
                                    sx={{ fontWeight: 700, height: 22 }}
                                />
                            </Stack>
                            <Typography variant="caption" color="text.secondary">
                                {review.groupName} · {isId ? 'Diperiksa' : 'Scanned'}: {review.scannedTotal} ·{' '}
                                {isId ? 'Sudah tersimpan' : 'Already saved'}: {review.alreadyDownloaded} ·{' '}
                                {isId ? 'Cocok' : 'Matched'}: ~{review.estimatedPhotos}{' '}
                                {isId ? 'foto' : 'photo(s)'}
                            </Typography>
                        </Box>
                    </Stack>
                    <IconButton size="small" onClick={() => setMinimized(true)} aria-label="Minimize">
                        <CloseIcon fontSize="small" />
                    </IconButton>
                </Stack>
            </DialogTitle>

            <DialogContent dividers sx={{ p: 0 }}>
                <Box sx={{ px: 2, py: 1.25, borderBottom: 1, borderColor: 'divider' }}>
                    <Stack
                        direction={{ xs: 'column', sm: 'row' }}
                        spacing={1}
                        alignItems={{ xs: 'stretch', sm: 'center' }}
                        justifyContent="space-between"
                    >
                        <TextField
                            size="small"
                            placeholder={isId ? 'Saring caption atau pengirim…' : 'Filter caption or sender…'}
                            value={searchText}
                            onChange={(e) => setSearchText(e.target.value)}
                            sx={{ flex: 1, maxWidth: 360 }}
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
                        <FormControlLabel
                            control={
                                <Checkbox
                                    size="small"
                                    checked={allFilteredSelected}
                                    indeterminate={
                                        filteredItems.some((i) => selectedKeys.has(i.key)) && !allFilteredSelected
                                    }
                                    onChange={toggleAllFiltered}
                                />
                            }
                            label={
                                <Typography variant="body2" fontWeight={600}>
                                    {isId ? 'Pilih semua' : 'Select all'} ({filteredItems.length})
                                </Typography>
                            }
                            sx={{ m: 0 }}
                        />
                    </Stack>
                </Box>

                {filteredItems.length === 0 ? (
                    <Alert severity="info" sx={{ m: 2 }}>
                        {isId ? 'Tidak ada item yang cocok dengan filter.' : 'No items match your filter.'}
                    </Alert>
                ) : (
                    <List dense disablePadding sx={{ maxHeight: 420, overflowY: 'auto' }}>
                        {filteredItems.map((item, idx) => {
                            const checked = selectedKeys.has(item.key);
                            return (
                                <Box key={item.key}>
                                    {idx > 0 && <Divider />}
                                    <ListItemButton
                                        onClick={() => toggleOne(item.key)}
                                        selected={checked}
                                        sx={{ py: 0.9, px: 2, gap: 1 }}
                                    >
                                        <Checkbox
                                            size="small"
                                            checked={checked}
                                            tabIndex={-1}
                                            disableRipple
                                            sx={{ p: 0.25 }}
                                        />
                                        <Box sx={{ flex: 1, minWidth: 0 }}>
                                            <Stack direction="row" spacing={0.75} alignItems="center" flexWrap="wrap">
                                                <Typography variant="body2" fontWeight={700} noWrap>
                                                    {item.sender || 'UnknownSender'}
                                                </Typography>
                                                <Typography
                                                    variant="caption"
                                                    color="text.secondary"
                                                    sx={{ fontFamily: MONO_FONT, fontSize: '0.68rem' }}
                                                >
                                                    {formatShortTime(item.timestamp)}
                                                </Typography>
                                                {item.kind === 'album' && (
                                                    <Chip
                                                        size="small"
                                                        variant="outlined"
                                                        color="primary"
                                                        label={`Album · ~${item.photoCount}`}
                                                        sx={{ height: 18, fontSize: '0.62rem', fontWeight: 700 }}
                                                    />
                                                )}
                                            </Stack>
                                            <Typography
                                                variant="caption"
                                                color={item.caption ? 'text.primary' : 'text.disabled'}
                                                noWrap
                                                display="block"
                                                title={item.caption}
                                                sx={{ mt: 0.2 }}
                                            >
                                                {item.caption || (isId ? '(tanpa caption — foto pasangan)' : '(no caption — companion photo)')}
                                            </Typography>
                                        </Box>
                                    </ListItemButton>
                                </Box>
                            );
                        })}
                    </List>
                )}
            </DialogContent>

            <DialogActions sx={{ px: 2.5, py: 1.5, justifyContent: 'space-between' }}>
                <Button color="inherit" disabled={busy !== null} onClick={() => void handleCancel()}>
                    {busy === 'cancel' ? (isId ? 'Membatalkan…' : 'Cancelling…') : isId ? 'Lewati / Batal' : 'Skip / Cancel'}
                </Button>
                <Button
                    variant="contained"
                    disabled={busy !== null || selectedKeys.size === 0}
                    startIcon={
                        busy === 'confirm' ? (
                            <CircularProgress size={14} color="inherit" />
                        ) : (
                            <DownloadOutlinedIcon fontSize="small" />
                        )
                    }
                    onClick={() => void handleConfirm()}
                >
                    {busy === 'confirm'
                        ? isId
                            ? 'Memulai…'
                            : 'Starting…'
                        : isId
                          ? `Unduh Terpilih (${selectedPhotoCount} foto)`
                          : `Download Selected (${selectedPhotoCount})`}
                </Button>
            </DialogActions>
        </Dialog>
    );
}
