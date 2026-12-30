import { useEffect, useState } from 'react';
import {
    Alert,
    alpha,
    Box,
    Button,
    Chip,
    CircularProgress,
    Dialog,
    DialogActions,
    DialogContent,
    DialogTitle,
    Grid,
    IconButton,
    Link,
    Paper,
    Stack,
    TextField,
    Typography,
} from '@mui/material';
import CheckCircleOutlineIcon from '@mui/icons-material/CheckCircleOutline';
import CloseIcon from '@mui/icons-material/Close';
import CloudQueueOutlinedIcon from '@mui/icons-material/CloudQueueOutlined';
import CodeIcon from '@mui/icons-material/Code';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import DownloadOutlinedIcon from '@mui/icons-material/DownloadOutlined';
import FolderOpenIcon from '@mui/icons-material/FolderOpen';
import LaptopWindowsOutlinedIcon from '@mui/icons-material/LaptopWindowsOutlined';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import WifiTetheringIcon from '@mui/icons-material/WifiTethering';
import { browseFolderNative, fetchSheetsScriptTemplate, testSheetsConnection } from '../api';
import { DEFAULT_GOOGLE_SHEETS } from '../constants/defaults';
import { useI18n } from '../i18n/I18nContext';
import { MONO_FONT } from '../theme';
import type { DriveSyncMode, GoogleSheetsSettings } from '../types';
import { FolderBrowserDialog } from './FolderBrowserDialog';

export const CLOUD_SETUP_DONE_STORAGE_KEY = 'wa-drive-batcher-cloud-setup-v1-done';
const GOOGLE_DRIVE_DESKTOP_DOWNLOAD_URL = 'https://www.google.com/drive/download/';

interface CloudSetupDialogProps {
    open: boolean;
    sheetsSettings: GoogleSheetsSettings | null;
    driveSyncFolder?: string;
    onSave: (patch: Partial<GoogleSheetsSettings>, nextDriveSyncFolder?: string) => Promise<void>;
    onSkip: () => void;
    onClose: () => void;
    onNotify: (message: string, severity?: 'success' | 'error' | 'info') => void;
}

function extractDriveFolderId(raw: string): string {
    const trimmed = String(raw || '').trim();
    if (!trimmed) return '';
    const m =
        trimmed.match(/\/folders\/([a-zA-Z0-9_-]{10,})/) ||
        trimmed.match(/[?&]id=([a-zA-Z0-9_-]{10,})/);
    if (m) return m[1];
    if (/^[a-zA-Z0-9_-]{15,}$/.test(trimmed)) return trimmed;
    return '';
}

export function CloudSetupDialog({
    open,
    sheetsSettings,
    driveSyncFolder = '',
    onSave,
    onSkip,
    onClose,
    onNotify,
}: CloudSetupDialogProps) {
    const { t } = useI18n();

    const [syncMode, setSyncMode] = useState<DriveSyncMode>('local_app');
    const [localFolder, setLocalFolder] = useState('');
    const [driveUrl, setDriveUrl] = useState('');
    const [webAppUrl, setWebAppUrl] = useState('');
    const [testing, setTesting] = useState(false);
    const [copying, setCopying] = useState(false);
    const [saving, setSaving] = useState(false);
    const [browsing, setBrowsing] = useState(false);
    const [folderBrowserOpen, setFolderBrowserOpen] = useState(false);
    const [copiedScript, setCopiedScript] = useState(false);
    const [showSteps, setShowSteps] = useState(false);
    const [testFeedback, setTestFeedback] = useState<{
        severity: 'success' | 'error' | 'info';
        message: string;
    } | null>(null);

    useEffect(() => {
        if (!open) return;
        setSyncMode(sheetsSettings?.driveSyncMode === 'apps_script' ? 'apps_script' : 'local_app');
        setLocalFolder(driveSyncFolder || '');
        setDriveUrl(sheetsSettings?.driveSourceUrl || sheetsSettings?.driveParentFolderId || '');
        setWebAppUrl(sheetsSettings?.webAppUrl || '');
        setTestFeedback(null);
        setCopiedScript(false);
    }, [
        open,
        driveSyncFolder,
        sheetsSettings?.driveSyncMode,
        sheetsSettings?.driveSourceUrl,
        sheetsSettings?.driveParentFolderId,
        sheetsSettings?.webAppUrl,
    ]);

    const parsedFolderId = extractDriveFolderId(driveUrl);

    const handleBrowseLocalFolder = async () => {
        setBrowsing(true);
        try {
            const res = await browseFolderNative(localFolder.trim() || undefined);
            if (res.fallbackRecommended) {
                setFolderBrowserOpen(true);
                return;
            }
            if (!res.cancelled && res.path) {
                setLocalFolder(res.path);
            }
        } catch (err: unknown) {
            setFolderBrowserOpen(true);
            if (err instanceof Error && err.message) {
                onNotify(err.message, 'info');
            }
        } finally {
            setBrowsing(false);
        }
    };

    const handleCopyScript = async () => {
        setCopying(true);
        try {
            const res = await fetchSheetsScriptTemplate();
            const code = res.script || '';
            if (!code) throw new Error(t('cloud.copyScriptEmpty'));
            await navigator.clipboard.writeText(code);
            setCopiedScript(true);
            onNotify(t('cloud.copiedScriptToast'), 'success');
        } catch (err: unknown) {
            onNotify(err instanceof Error ? err.message : t('cloud.copyScriptFailed'), 'error');
        } finally {
            setCopying(false);
        }
    };

    const handleTestConnection = async () => {
        const cleanUrl = webAppUrl.trim();
        if (!cleanUrl) {
            setTestFeedback({ severity: 'error', message: t('cloud.testMissingUrl') });
            return;
        }
        setTesting(true);
        setTestFeedback(null);
        try {
            const merged: GoogleSheetsSettings = {
                ...DEFAULT_GOOGLE_SHEETS,
                ...(sheetsSettings || {}),
                driveSyncMode: syncMode,
                webAppUrl: cleanUrl,
                driveSourceUrl: driveUrl.trim(),
                driveParentFolderId: parsedFolderId || sheetsSettings?.driveParentFolderId || '',
            };
            const res = await testSheetsConnection(merged);
            const driveInfo = res.driveParentFolderName
                ? ` · Drive: "${res.driveParentFolderName}"`
                : res.driveWarning
                  ? ` · ${res.driveWarning}`
                  : '';
            setTestFeedback({
                severity: res.driveWarning ? 'info' : 'success',
                message: t('cloud.testConnected', {
                    spreadsheet: res.spreadsheetName,
                    sheet: res.sheetName,
                    driveInfo,
                }),
            });
        } catch (err: unknown) {
            setTestFeedback({
                severity: 'error',
                message: err instanceof Error ? err.message : t('cloud.testFailed'),
            });
        } finally {
            setTesting(false);
        }
    };

    const handleSave = async () => {
        setSaving(true);
        try {
            const cleanDrive = driveUrl.trim();
            const cleanWebApp = webAppUrl.trim();
            const nextFolder =
                syncMode === 'local_app' && localFolder.trim() && localFolder.trim() !== driveSyncFolder
                    ? localFolder.trim()
                    : undefined;
            await onSave(
                {
                    driveSyncMode: syncMode,
                    webAppUrl: cleanWebApp,
                    driveSourceUrl: cleanDrive,
                    driveParentFolderId:
                        parsedFolderId || (cleanDrive ? '' : sheetsSettings?.driveParentFolderId || ''),
                },
                nextFolder
            );
        } finally {
            setSaving(false);
        }
    };

    const steps =
        syncMode === 'local_app'
            ? [t('cloud.guide.local1'), t('cloud.guide.local2'), t('cloud.guide.local3')]
            : [
                  t('cloud.guide.script1'),
                  t('cloud.guide.script2'),
                  t('cloud.guide.script3'),
                  t('cloud.guide.script4'),
              ];

    const hasAnyValue = Boolean(
        driveUrl.trim() ||
            webAppUrl.trim() ||
            (syncMode === 'local_app' && localFolder.trim() && localFolder.trim() !== driveSyncFolder)
    );

    return (
        <>
            <Dialog open={open} onClose={onClose} maxWidth="md" fullWidth>
                <DialogTitle sx={{ pb: 1 }}>
                    <Stack direction="row" justifyContent="space-between" alignItems="center" spacing={1}>
                        <Stack direction="row" spacing={1.1} alignItems="center">
                            <Box
                                sx={(theme) => ({
                                    width: 34,
                                    height: 34,
                                    borderRadius: 2,
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    bgcolor: alpha(theme.palette.primary.main, 0.14),
                                    color: 'primary.main',
                                    flexShrink: 0,
                                })}
                            >
                                <CloudQueueOutlinedIcon fontSize="small" />
                            </Box>
                            <Box>
                                <Stack direction="row" spacing={1} alignItems="center">
                                    <Typography variant="h6" fontWeight={700} sx={{ lineHeight: 1.2 }}>
                                        {t('cloud.title')}
                                    </Typography>
                                    <Chip
                                        size="small"
                                        label={t('cloud.optional')}
                                        variant="outlined"
                                        sx={{ height: 20, fontSize: '0.68rem', fontWeight: 700 }}
                                    />
                                </Stack>
                                <Typography variant="caption" color="text.secondary">
                                    {t('cloud.subtitle')}
                                </Typography>
                            </Box>
                        </Stack>
                        <IconButton size="small" onClick={onClose} aria-label={t('common.close')}>
                            <CloseIcon fontSize="small" />
                        </IconButton>
                    </Stack>
                </DialogTitle>

                <DialogContent dividers>
                    <Stack spacing={2}>
                        {/* Method Selector Cards */}
                        <Grid container spacing={1.5}>
                            <Grid size={{ xs: 12, sm: 6 }}>
                                <Paper
                                    variant="outlined"
                                    role="button"
                                    tabIndex={0}
                                    onClick={() => setSyncMode('local_app')}
                                    onKeyDown={(e) => {
                                        if (e.key === 'Enter' || e.key === ' ') {
                                            e.preventDefault();
                                            setSyncMode('local_app');
                                        }
                                    }}
                                    sx={(theme) => ({
                                        p: 1.5,
                                        borderRadius: 2,
                                        cursor: 'pointer',
                                        borderWidth: syncMode === 'local_app' ? 2 : 1,
                                        borderColor:
                                            syncMode === 'local_app'
                                                ? theme.palette.primary.main
                                                : theme.palette.divider,
                                        bgcolor:
                                            syncMode === 'local_app'
                                                ? alpha(theme.palette.primary.main, theme.palette.mode === 'dark' ? 0.14 : 0.06)
                                                : 'background.paper',
                                        transition: 'border-color 140ms ease, background-color 140ms ease',
                                    })}
                                >
                                    <Stack direction="row" spacing={1.1} alignItems="flex-start">
                                        <LaptopWindowsOutlinedIcon
                                            color={syncMode === 'local_app' ? 'primary' : 'action'}
                                            sx={{ mt: 0.2 }}
                                        />
                                        <Box>
                                            <Stack direction="row" spacing={0.75} alignItems="center">
                                                <Typography variant="subtitle2" fontWeight={700}>
                                                    {t('cloud.mode.local.title')}
                                                </Typography>
                                                <Chip
                                                    size="small"
                                                    color="success"
                                                    label={t('cloud.mode.local.badge')}
                                                    sx={{ height: 18, fontSize: '0.62rem', fontWeight: 700 }}
                                                />
                                            </Stack>
                                            <Typography variant="caption" color="text.secondary">
                                                {t('cloud.mode.local.desc')}
                                            </Typography>
                                        </Box>
                                    </Stack>
                                </Paper>
                            </Grid>

                            <Grid size={{ xs: 12, sm: 6 }}>
                                <Paper
                                    variant="outlined"
                                    role="button"
                                    tabIndex={0}
                                    onClick={() => setSyncMode('apps_script')}
                                    onKeyDown={(e) => {
                                        if (e.key === 'Enter' || e.key === ' ') {
                                            e.preventDefault();
                                            setSyncMode('apps_script');
                                        }
                                    }}
                                    sx={(theme) => ({
                                        p: 1.5,
                                        borderRadius: 2,
                                        cursor: 'pointer',
                                        borderWidth: syncMode === 'apps_script' ? 2 : 1,
                                        borderColor:
                                            syncMode === 'apps_script'
                                                ? theme.palette.primary.main
                                                : theme.palette.divider,
                                        bgcolor:
                                            syncMode === 'apps_script'
                                                ? alpha(theme.palette.primary.main, theme.palette.mode === 'dark' ? 0.14 : 0.06)
                                                : 'background.paper',
                                        transition: 'border-color 140ms ease, background-color 140ms ease',
                                    })}
                                >
                                    <Stack direction="row" spacing={1.1} alignItems="flex-start">
                                        <CodeIcon
                                            color={syncMode === 'apps_script' ? 'primary' : 'action'}
                                            sx={{ mt: 0.2 }}
                                        />
                                        <Box>
                                            <Typography variant="subtitle2" fontWeight={700}>
                                                {t('cloud.mode.script.title')}
                                            </Typography>
                                            <Typography variant="caption" color="text.secondary">
                                                {t('cloud.mode.script.desc')}
                                            </Typography>
                                        </Box>
                                    </Stack>
                                </Paper>
                            </Grid>
                        </Grid>

                        {/* Local Drive App Download Banner + Folder Picker */}
                        {syncMode === 'local_app' && (
                            <Stack spacing={1.25}>
                                <Alert
                                    severity="info"
                                    icon={<DownloadOutlinedIcon fontSize="small" />}
                                    action={
                                        <Button
                                            component={Link}
                                            href={GOOGLE_DRIVE_DESKTOP_DOWNLOAD_URL}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            color="info"
                                            size="small"
                                            variant="outlined"
                                            endIcon={<OpenInNewIcon sx={{ fontSize: '0.85rem' }} />}
                                            sx={{ whiteSpace: 'nowrap', textDecoration: 'none' }}
                                        >
                                            {t('cloud.downloadBtn')}
                                        </Button>
                                    }
                                    sx={{ alignItems: 'center' }}
                                >
                                    {t('cloud.downloadBanner')}
                                </Alert>

                                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'flex-start' }}>
                                    <TextField
                                        fullWidth
                                        size="small"
                                        label={t('cloud.localFolder.label')}
                                        placeholder="G:\\My Drive\\WA Foto"
                                        value={localFolder}
                                        onChange={(e) => setLocalFolder(e.target.value)}
                                        helperText={t('cloud.localFolder.helper')}
                                    />
                                    <Button
                                        variant="outlined"
                                        size="small"
                                        startIcon={
                                            browsing ? <CircularProgress size={14} color="inherit" /> : <FolderOpenIcon />
                                        }
                                        disabled={browsing}
                                        onClick={() => void handleBrowseLocalFolder()}
                                        sx={{ height: 40, px: 1.75, flexShrink: 0, whiteSpace: 'nowrap' }}
                                    >
                                        {t('cloud.browseBtn')}
                                    </Button>
                                </Stack>
                            </Stack>
                        )}

                        {/* Shared Optional Drive Link & Apps Script Web App URL */}
                        <Stack spacing={1.5}>
                            <TextField
                                fullWidth
                                size="small"
                                label={t('cloud.driveUrl.label')}
                                placeholder="https://drive.google.com/drive/folders/…"
                                value={driveUrl}
                                onChange={(e) => setDriveUrl(e.target.value)}
                                helperText={
                                    parsedFolderId
                                        ? t('cloud.driveUrl.detected', { id: parsedFolderId })
                                        : t('cloud.driveUrl.helper')
                                }
                            />

                            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'flex-start' }}>
                                <TextField
                                    fullWidth
                                    size="small"
                                    label={t('cloud.webAppUrl.label')}
                                    placeholder="https://script.google.com/macros/s/…/exec"
                                    value={webAppUrl}
                                    onChange={(e) => setWebAppUrl(e.target.value)}
                                    helperText={t('cloud.webAppUrl.helper')}
                                />
                                <Button
                                    variant="outlined"
                                    size="small"
                                    startIcon={
                                        testing ? <CircularProgress size={14} color="inherit" /> : <WifiTetheringIcon />
                                    }
                                    disabled={testing || !webAppUrl.trim()}
                                    onClick={() => void handleTestConnection()}
                                    sx={{ height: 40, px: 1.75, flexShrink: 0, whiteSpace: 'nowrap' }}
                                >
                                    {testing ? t('cloud.testing') : t('cloud.testBtn')}
                                </Button>
                            </Stack>

                            {testFeedback && (
                                <Alert severity={testFeedback.severity} sx={{ py: 0.25 }}>
                                    {testFeedback.message}
                                </Alert>
                            )}
                        </Stack>

                        {/* Context-Aware Setup Guide (collapsed by default to keep first launch calm) */}
                        <Paper
                            variant="outlined"
                            sx={(theme) => ({
                                p: 1.5,
                                borderRadius: 2,
                                bgcolor:
                                    theme.palette.mode === 'dark'
                                        ? alpha(theme.palette.common.white, 0.025)
                                        : theme.palette.grey[50],
                            })}
                        >
                            <Stack
                                direction={{ xs: 'column', sm: 'row' }}
                                justifyContent="space-between"
                                alignItems={{ sm: 'center' }}
                                spacing={1}
                            >
                                <Typography variant="subtitle2" fontWeight={700}>
                                    {syncMode === 'local_app'
                                        ? t('cloud.guide.localTitle')
                                        : t('cloud.guide.scriptTitle')}
                                </Typography>
                                <Stack direction="row" spacing={1} alignItems="center">
                                    {syncMode === 'apps_script' && (
                                        <Button
                                            size="small"
                                            variant={copiedScript ? 'contained' : 'outlined'}
                                            color={copiedScript ? 'success' : 'primary'}
                                            startIcon={
                                                copying ? (
                                                    <CircularProgress size={13} color="inherit" />
                                                ) : copiedScript ? (
                                                    <CheckCircleOutlineIcon fontSize="small" />
                                                ) : (
                                                    <ContentCopyIcon fontSize="small" />
                                                )
                                            }
                                            disabled={copying}
                                            onClick={() => void handleCopyScript()}
                                            sx={{ flexShrink: 0, whiteSpace: 'nowrap' }}
                                        >
                                            {copiedScript ? t('cloud.copiedScript') : t('cloud.copyScript')}
                                        </Button>
                                    )}
                                    <Button
                                        size="small"
                                        color="inherit"
                                        onClick={() => setShowSteps((v) => !v)}
                                        sx={{ whiteSpace: 'nowrap', flexShrink: 0 }}
                                    >
                                        {showSteps ? t('common.close') : t('cloud.helpBtn')}
                                    </Button>
                                </Stack>
                            </Stack>

                            {showSteps && (
                                <Stack spacing={0.85} sx={{ mt: 1.25 }}>
                                    {steps.map((text, idx) => (
                                        <Stack key={idx} direction="row" spacing={1} alignItems="flex-start">
                                            <Box
                                                sx={(theme) => ({
                                                    width: 20,
                                                    height: 20,
                                                    borderRadius: '50%',
                                                    bgcolor: alpha(theme.palette.primary.main, 0.14),
                                                    color: 'primary.main',
                                                    fontFamily: MONO_FONT,
                                                    fontSize: '0.7rem',
                                                    fontWeight: 700,
                                                    display: 'flex',
                                                    alignItems: 'center',
                                                    justifyContent: 'center',
                                                    flexShrink: 0,
                                                    mt: 0.15,
                                                })}
                                            >
                                                {idx + 1}
                                            </Box>
                                            <Typography
                                                variant="body2"
                                                color="text.secondary"
                                                sx={{ fontSize: '0.84rem', lineHeight: 1.45 }}
                                            >
                                                {text}
                                            </Typography>
                                        </Stack>
                                    ))}
                                </Stack>
                            )}
                        </Paper>
                    </Stack>
                </DialogContent>

                <DialogActions
                    sx={{
                        px: 3,
                        py: 1.75,
                        justifyContent: 'space-between',
                        flexWrap: 'wrap',
                        gap: 1,
                    }}
                >
                    <Button color="inherit" onClick={onSkip} disabled={saving}>
                        {t('cloud.skip')}
                    </Button>
                    <Button
                        variant="contained"
                        onClick={() => void handleSave()}
                        disabled={saving}
                        startIcon={saving ? <CircularProgress size={14} color="inherit" /> : undefined}
                    >
                        {hasAnyValue ? t('cloud.saveContinue') : t('cloud.continue')}
                    </Button>
                </DialogActions>
            </Dialog>

            <FolderBrowserDialog
                open={folderBrowserOpen}
                initialPath={localFolder.trim()}
                title={t('cloud.localFolder.pickerTitle')}
                onClose={() => setFolderBrowserOpen(false)}
                onSelect={(selectedPath) => {
                    setLocalFolder(selectedPath);
                    setFolderBrowserOpen(false);
                }}
            />
        </>
    );
}
