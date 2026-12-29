import { useEffect, useState } from 'react';
import {
    Alert,
    Button,
    CircularProgress,
    Dialog,
    DialogActions,
    DialogContent,
    DialogTitle,
    IconButton,
    Stack,
    TextField,
    Typography,
} from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';
import CloudSyncOutlinedIcon from '@mui/icons-material/CloudSyncOutlined';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import { fetchSheetsScriptTemplate, syncDriveToKdmp } from '../../api';
import { useI18n } from '../../i18n/I18nContext';

interface DriveLinkSyncDialogProps {
    open: boolean;
    defaultDriveUrl: string;
    sheetsConfigured: boolean;
    onClose: () => void;
    onSynced: () => void;
    onOpenSettings: () => void;
    onNotify: (message: string, severity?: 'success' | 'error' | 'info') => void;
}

export function DriveLinkSyncDialog({
    open,
    defaultDriveUrl,
    sheetsConfigured,
    onClose,
    onSynced,
    onOpenSettings,
    onNotify,
}: DriveLinkSyncDialogProps) {
    const { lang } = useI18n();
    const isId = lang === 'id';
    const [driveUrl, setDriveUrl] = useState(defaultDriveUrl);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        if (open) {
            setDriveUrl(defaultDriveUrl || '');
            setError(null);
        }
    }, [open, defaultDriveUrl]);

    const handleCopyScript = async () => {
        try {
            const res = await fetchSheetsScriptTemplate();
            await navigator.clipboard.writeText(res.script);
            onNotify(
                isId
                    ? 'Script Code.gs berhasil disalin! Paste di Extensions → Apps Script.'
                    : 'Code.gs copied! Paste into Extensions → Apps Script.',
                'success'
            );
        } catch (err: unknown) {
            onNotify(err instanceof Error ? err.message : 'Failed to copy script', 'error');
        }
    };

    const handleSync = async () => {
        if (!driveUrl.trim() || busy) return;
        setBusy(true);
        setError(null);
        try {
            const res = await syncDriveToKdmp(driveUrl.trim());
            onNotify(res.message, 'success');
            onSynced();
            onClose();
        } catch (err: unknown) {
            setError(err instanceof Error ? err.message : 'Drive sync failed');
        } finally {
            setBusy(false);
        }
    };

    return (
        <Dialog open={open} onClose={() => !busy && onClose()} maxWidth="sm" fullWidth>
            <DialogTitle sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <Stack direction="row" spacing={1} alignItems="center">
                    <CloudSyncOutlinedIcon color="primary" />
                    <span>{isId ? 'Hubungkan Folder Google Drive' : 'Connect Google Drive Folder Link'}</span>
                </Stack>
                <IconButton size="small" onClick={onClose} disabled={busy}>
                    <CloseIcon fontSize="small" />
                </IconButton>
            </DialogTitle>

            <DialogContent dividers>
                <Stack spacing={2}>
                    {!sheetsConfigured && (
                        <Alert
                            severity="warning"
                            action={
                                <Button size="small" color="inherit" onClick={() => { onClose(); onOpenSettings(); }}>
                                    {isId ? 'Pengaturan' : 'Settings'}
                                </Button>
                            }
                        >
                            {isId
                                ? 'Masukkan URL Web App Google Sheets terlebih dahulu di Pengaturan agar aplikasi bisa membaca folder Drive (termasuk folder privat).'
                                : 'Set your Google Sheets Web App URL in Settings first so the app can scan private or shared Drive folders.'}
                        </Alert>
                    )}

                    {error && <Alert severity="error">{error}</Alert>}

                    <Typography variant="body2" color="text.secondary">
                        {isId
                            ? 'Tempel tautan folder induk Google Drive yang berisi subfolder foto per KDMP. Semua foto akan masuk otomatis ke daftar untuk diverifikasi.'
                            : 'Paste the parent Google Drive folder URL containing per-KDMP photo subfolders. Photos will be indexed automatically for verification.'}
                    </Typography>

                    <TextField
                        autoFocus
                        fullWidth
                        size="small"
                        label={isId ? 'Link Folder Google Drive' : 'Google Drive Folder URL'}
                        placeholder="https://drive.google.com/drive/folders/…"
                        value={driveUrl}
                        onChange={(e) => setDriveUrl(e.target.value)}
                    />

                    <Stack direction="row" spacing={1} alignItems="center" justifyContent="space-between">
                        <Typography variant="caption" color="text.secondary">
                            {isId
                                ? 'Pastikan script Code.gs terbaru sudah terpasang di Apps Script.'
                                : 'Make sure the latest Code.gs script is deployed in Apps Script.'}
                        </Typography>
                        <Button
                            size="small"
                            variant="text"
                            startIcon={<ContentCopyIcon fontSize="small" />}
                            onClick={() => void handleCopyScript()}
                            sx={{ whiteSpace: 'nowrap' }}
                        >
                            {isId ? 'Salin Code.gs' : 'Copy Code.gs'}
                        </Button>
                    </Stack>
                </Stack>
            </DialogContent>

            <DialogActions sx={{ px: 3, py: 1.75 }}>
                <Button onClick={onClose} disabled={busy} color="inherit">
                    {isId ? 'Batal' : 'Cancel'}
                </Button>
                <Button
                    variant="contained"
                    disabled={busy || !driveUrl.trim() || !sheetsConfigured}
                    startIcon={busy ? <CircularProgress size={16} color="inherit" /> : <CloudSyncOutlinedIcon />}
                    onClick={() => void handleSync()}
                >
                    {busy ? (isId ? 'Memindai Drive…' : 'Scanning Drive…') : isId ? 'Hubungkan & Pindai' : 'Connect & Scan'}
                </Button>
            </DialogActions>
        </Dialog>
    );
}
