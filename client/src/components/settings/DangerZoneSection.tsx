import { useCallback, useState } from 'react';
import {
    Alert,
    Box,
    Button,
    Chip,
    CircularProgress,
    Dialog,
    DialogActions,
    DialogContent,
    DialogTitle,
    Stack,
    TextField,
    Typography,
} from '@mui/material';
import CheckCircleOutlineIcon from '@mui/icons-material/CheckCircleOutline';
import DeleteForeverOutlinedIcon from '@mui/icons-material/DeleteForeverOutlined';
import RestartAltIcon from '@mui/icons-material/RestartAlt';
import WarningAmberIcon from '@mui/icons-material/WarningAmber';
import { executeFactoryReset, fetchFactoryResetPreview } from '../../api';
import { MONO_FONT } from '../../theme';
import type { FactoryResetPreview } from '../../types';

interface DangerZoneSectionProps {
    onNotify: (message: string, severity?: 'success' | 'error' | 'info') => void;
    onResetComplete?: () => void;
}

export function DangerZoneSection({ onNotify, onResetComplete }: DangerZoneSectionProps) {
    const [open, setOpen] = useState(false);
    const [loadingPreview, setLoadingPreview] = useState(false);
    const [preview, setPreview] = useState<FactoryResetPreview | null>(null);
    const [previewError, setPreviewError] = useState<string | null>(null);
    const [confirmText, setConfirmText] = useState('');
    const [resetting, setResetting] = useState(false);

    const handleOpen = useCallback(() => {
        setOpen(true);
        setConfirmText('');
        setPreviewError(null);
        setLoadingPreview(true);
        void fetchFactoryResetPreview()
            .then((data) => setPreview(data))
            .catch((err: unknown) => {
                setPreviewError(err instanceof Error ? err.message : 'Failed to load reset preview.');
            })
            .finally(() => setLoadingPreview(false));
    }, []);

    const handleClose = () => {
        if (resetting) return;
        setOpen(false);
    };

    const handleConfirmReset = async () => {
        if (resetting || confirmText.trim().toUpperCase() !== 'RESET') return;
        setResetting(true);
        try {
            const res = await executeFactoryReset('RESET');
            try {
                window.localStorage.clear();
                window.sessionStorage.clear();
            } catch {
                // Ignore browser storage restrictions
            }
            setOpen(false);
            onResetComplete?.();
            onNotify(
                res.warnings && res.warnings.length > 0
                    ? `${res.message} (${res.warnings.length} warning(s))`
                    : res.message,
                'success'
            );
            window.setTimeout(() => {
                window.location.reload();
            }, 650);
        } catch (err: unknown) {
            onNotify(err instanceof Error ? err.message : 'Factory reset failed.', 'error');
        } finally {
            setResetting(false);
        }
    };

    const confirmReady = confirmText.trim().toUpperCase() === 'RESET' && !resetting && !loadingPreview;

    return (
        <>
            <Box
                sx={{
                    p: 2,
                    borderRadius: 2,
                    border: 1,
                    borderColor: 'error.main',
                    bgcolor: (theme) =>
                        theme.palette.mode === 'dark'
                            ? 'rgba(239, 68, 68, 0.08)'
                            : 'rgba(239, 68, 68, 0.04)',
                }}
            >
                <Stack spacing={1.25}>
                    <Stack direction="row" spacing={1} alignItems="center">
                        <WarningAmberIcon color="error" fontSize="small" />
                        <Typography variant="subtitle2" color="error.main" fontWeight={700}>
                            Danger Zone — Factory Reset (Testing)
                        </Typography>
                    </Stack>
                    <Typography variant="caption" color="text.secondary" sx={{ lineHeight: 1.45 }}>
                        Wipes all downloaded photos &amp; configured Drive/validated/rejected folder contents,
                        resets SQLite data &amp; settings to factory defaults, clears WhatsApp Web cookies/profile
                        (requiring a fresh QR login), and deletes activity logs.{' '}
                        <strong>
                            Your trained SOP CLIP model knowledge base (<code>sop_training_samples</code> &amp;
                            local model cache) is strictly preserved.
                        </strong>
                    </Typography>
                    <Box>
                        <Button
                            size="small"
                            variant="outlined"
                            color="error"
                            startIcon={<RestartAltIcon />}
                            onClick={handleOpen}
                        >
                            Factory Reset App…
                        </Button>
                    </Box>
                </Stack>
            </Box>

            <Dialog open={open} onClose={handleClose} maxWidth="sm" fullWidth>
                <DialogTitle sx={{ display: 'flex', alignItems: 'center', gap: 1, color: 'error.main' }}>
                    <DeleteForeverOutlinedIcon />
                    Confirm Factory Reset
                </DialogTitle>
                <DialogContent dividers>
                    <Stack spacing={2}>
                        <Alert severity="error">
                            This action permanently deletes downloaded photos, resets all settings &amp; SQLite
                            history, and signs out WhatsApp Web. Running watcher/validation tasks will be stopped
                            automatically.
                        </Alert>

                        {loadingPreview ? (
                            <Stack direction="row" spacing={1.5} alignItems="center" justifyContent="center" sx={{ py: 3 }}>
                                <CircularProgress size={22} />
                                <Typography variant="body2" color="text.secondary">
                                    Scanning folders and database counts…
                                </Typography>
                            </Stack>
                        ) : previewError ? (
                            <Alert severity="warning">{previewError}</Alert>
                        ) : (
                            preview && (
                                <Stack spacing={1.5}>
                                    {/* Will Be Deleted */}
                                    <Box
                                        sx={{
                                            p: 1.5,
                                            borderRadius: 1.5,
                                            border: 1,
                                            borderColor: 'error.light',
                                            bgcolor: 'action.hover',
                                        }}
                                    >
                                        <Typography variant="caption" fontWeight={700} color="error.main" display="block" sx={{ mb: 0.75 }}>
                                            WILL BE PERMANENTLY DELETED &amp; RESET:
                                        </Typography>
                                        <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap sx={{ mb: 1 }}>
                                            <Chip size="small" color="error" variant="outlined" label={`${preview.willDelete.batchesCount} Batch(es)`} />
                                            <Chip size="small" color="error" variant="outlined" label={`${preview.willDelete.photosCount} Photo(s)`} />
                                            <Chip size="small" color="error" variant="outlined" label={`${preview.willDelete.retryCount} Retry Item(s)`} />
                                            <Chip size="small" color="error" variant="outlined" label={`${preview.willDelete.hashesCount} Hash(es)`} />
                                            <Chip size="small" color="error" variant="outlined" label={`${preview.willDelete.geocodeCacheCount} Cached Geocode(s)`} />
                                        </Stack>

                                        <Typography variant="caption" fontWeight={600} display="block" sx={{ mb: 0.5 }}>
                                            Folders whose contents will be wiped:
                                        </Typography>
                                        <Stack spacing={0.4} sx={{ mb: 1 }}>
                                            {preview.willDelete.folders.map((f) => (
                                                <Stack key={f.path} direction="row" spacing={0.75} alignItems="center" flexWrap="wrap" useFlexGap>
                                                    <Typography
                                                        variant="caption"
                                                        sx={{
                                                            fontFamily: MONO_FONT,
                                                            fontSize: '0.7rem',
                                                            wordBreak: 'break-all',
                                                            color: f.safe ? 'text.primary' : 'warning.main',
                                                        }}
                                                    >
                                                        {f.path}
                                                    </Typography>
                                                    {!f.safe && (
                                                        <Chip
                                                            size="small"
                                                            color="warning"
                                                            label="Protected (skipped)"
                                                            sx={{ height: 18, fontSize: '0.64rem' }}
                                                        />
                                                    )}
                                                    {f.safe && !f.exists && (
                                                        <Chip
                                                            size="small"
                                                            label="Empty / not created"
                                                            sx={{ height: 18, fontSize: '0.64rem' }}
                                                        />
                                                    )}
                                                </Stack>
                                            ))}
                                        </Stack>

                                        <Typography variant="caption" color="text.secondary" display="block">
                                            • WhatsApp profile &amp; cookies:{' '}
                                            <Box component="span" sx={{ fontFamily: MONO_FONT, fontSize: '0.68rem' }}>
                                                {preview.willDelete.profileDir}
                                            </Box>
                                        </Typography>
                                        <Typography variant="caption" color="text.secondary" display="block">
                                            • Activity logs, auth session cookie (<code>wa_session</code>), all settings &amp; browser localStorage
                                        </Typography>
                                    </Box>

                                    {/* Will Be Preserved */}
                                    <Box
                                        sx={{
                                            p: 1.5,
                                            borderRadius: 1.5,
                                            border: 1,
                                            borderColor: 'success.main',
                                            bgcolor: (theme) =>
                                                theme.palette.mode === 'dark'
                                                    ? 'rgba(34, 197, 94, 0.08)'
                                                    : 'rgba(34, 197, 94, 0.05)',
                                        }}
                                    >
                                        <Stack direction="row" spacing={0.75} alignItems="center" sx={{ mb: 0.5 }}>
                                            <CheckCircleOutlineIcon fontSize="small" color="success" />
                                            <Typography variant="caption" fontWeight={700} color="success.main">
                                                WILL BE PRESERVED (TRAINED MODEL KNOWLEDGE BASE):
                                            </Typography>
                                        </Stack>
                                        <Typography variant="caption" display="block">
                                            • SQLite <code>sop_training_samples</code>:{' '}
                                            <strong>
                                                {preview.willPreserve.trainedSamplesCount} trained embedding(s)
                                            </strong>{' '}
                                            across {preview.willPreserve.trainedCategoriesCount} category(ies)
                                        </Typography>
                                        <Typography variant="caption" color="text.secondary" display="block">
                                            • Local ONNX CLIP weights:{' '}
                                            <Box component="span" sx={{ fontFamily: MONO_FONT, fontSize: '0.68rem' }}>
                                                {preview.willPreserve.modelsDir}
                                            </Box>
                                        </Typography>
                                        <Typography variant="caption" color="text.secondary" display="block">
                                            • Local Tesseract OCR weights:{' '}
                                            <Box component="span" sx={{ fontFamily: MONO_FONT, fontSize: '0.68rem' }}>
                                                {preview.willPreserve.tessdataDir}
                                            </Box>
                                        </Typography>
                                    </Box>
                                </Stack>
                            )
                        )}

                        <TextField
                            size="small"
                            fullWidth
                            autoFocus
                            label='Type "RESET" to confirm'
                            placeholder="RESET"
                            value={confirmText}
                            disabled={resetting}
                            onChange={(e) => setConfirmText(e.target.value)}
                            inputProps={{ style: { fontFamily: MONO_FONT, fontWeight: 700 } }}
                        />
                    </Stack>
                </DialogContent>
                <DialogActions sx={{ px: 2.5, py: 1.5 }}>
                    <Button onClick={handleClose} disabled={resetting}>
                        Cancel
                    </Button>
                    <Button
                        variant="contained"
                        color="error"
                        startIcon={
                            resetting ? <CircularProgress size={16} color="inherit" /> : <DeleteForeverOutlinedIcon />
                        }
                        disabled={!confirmReady}
                        onClick={() => void handleConfirmReset()}
                    >
                        {resetting ? 'Resetting…' : 'Factory Reset Everything'}
                    </Button>
                </DialogActions>
            </Dialog>
        </>
    );
}
