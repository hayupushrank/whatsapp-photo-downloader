import { useState } from 'react';
import {
    Alert,
    Box,
    Button,
    CircularProgress,
    Dialog,
    DialogActions,
    DialogContent,
    DialogTitle,
    FormControl,
    FormControlLabel,
    Grid,
    IconButton,
    InputLabel,
    MenuItem,
    Paper,
    Select,
    Stack,
    Switch,
    TextField,
    Typography,
} from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';
import CodeIcon from '@mui/icons-material/Code';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import WifiTetheringIcon from '@mui/icons-material/WifiTethering';
import { fetchSheetsScriptTemplate, testSheetsConnection } from '../../api';
import { useI18n } from '../../i18n/I18nContext';
import { MONO_FONT } from '../../theme';
import type { GoogleSheetsSettings, SheetLinkMode } from '../../types';

interface GoogleSheetsSectionProps {
    googleSheets: GoogleSheetsSettings;
    onChangeField: <K extends keyof GoogleSheetsSettings>(
        key: K,
        value: GoogleSheetsSettings[K]
    ) => void;
    onOpenCloudSetup?: () => void;
    onNotify: (message: string, severity?: 'success' | 'error' | 'info') => void;
}

export function GoogleSheetsSection({
    googleSheets,
    onChangeField,
    onOpenCloudSetup,
    onNotify,
}: GoogleSheetsSectionProps) {
    const { t, lang } = useI18n();
    const isId = lang === 'id';
    const [testingSheets, setTestingSheets] = useState(false);
    const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
    const [scriptDialogOpen, setScriptDialogOpen] = useState(false);
    const [scriptCode, setScriptCode] = useState('');
    const [loadingScript, setLoadingScript] = useState(false);

    const handleTestConnection = async () => {
        if (!googleSheets.webAppUrl.trim()) {
            onNotify('Enter your Google Apps Script Web App URL first.', 'error');
            return;
        }
        setTestingSheets(true);
        try {
            const res = await testSheetsConnection(googleSheets);
            const driveInfo = res.driveParentFolderName
                ? ` · Drive folder: "${res.driveParentFolderName}"`
                : res.driveWarning
                  ? ` · Warning: ${res.driveWarning}`
                  : '';
            onNotify(
                `Connected to "${res.spreadsheetName}" (tab: ${res.sheetName})${driveInfo}`,
                res.driveWarning ? 'info' : 'success'
            );
        } catch (err: unknown) {
            onNotify(
                err instanceof Error ? err.message : 'Google Sheets connection test failed',
                'error'
            );
        } finally {
            setTestingSheets(false);
        }
    };

    const handleOpenScriptDialog = async () => {
        setScriptDialogOpen(true);
        if (scriptCode) return;
        setLoadingScript(true);
        try {
            const res = await fetchSheetsScriptTemplate();
            setScriptCode(res.script || '');
        } catch (err: unknown) {
            onNotify(
                err instanceof Error ? err.message : 'Could not load Apps Script template',
                'error'
            );
        } finally {
            setLoadingScript(false);
        }
    };

    const handleCopyScript = async () => {
        if (!scriptCode) return;
        try {
            await navigator.clipboard.writeText(scriptCode);
            onNotify('Copied Code.gs to clipboard!', 'success');
        } catch {
            onNotify(
                'Could not access clipboard — select the code manually and press Ctrl+C.',
                'info'
            );
        }
    };

    return (
        <>
            <Stack spacing={1.25}>
                <Stack direction="row" justifyContent="space-between" alignItems="center" flexWrap="wrap" useFlexGap spacing={0.5}>
                    <Typography variant="subtitle2" color="text.secondary">
                        Google Sheets Export (Apps Script)
                    </Typography>
                    <Stack direction="row" spacing={0.5}>
                        {onOpenCloudSetup && (
                            <Button
                                size="small"
                                variant="text"
                                onClick={onOpenCloudSetup}
                            >
                                Setup Guide
                            </Button>
                        )}
                        <Button
                            size="small"
                            variant="text"
                            startIcon={<CodeIcon fontSize="small" />}
                            onClick={() => void handleOpenScriptDialog()}
                        >
                            View / Copy Script
                        </Button>
                    </Stack>
                </Stack>

                <Paper variant="outlined" sx={{ p: 1.5, bgcolor: 'background.default' }}>
                    <Stack spacing={1.5}>
                        <TextField
                            label="Apps Script Web App URL"
                            size="small"
                            fullWidth
                            placeholder="https://script.google.com/macros/s/.../exec"
                            value={googleSheets.webAppUrl}
                            onChange={(e) => onChangeField('webAppUrl', e.target.value)}
                            helperText="Deploy the built-in Code.gs inside your Google Sheet (Execute as: Me, Who has access: Anyone)."
                        />

                        <Grid container spacing={1.5}>
                            <Grid size={{ xs: 6 }}>
                                <TextField
                                    label="Sheet Tab Name"
                                    size="small"
                                    fullWidth
                                    value={googleSheets.sheetName}
                                    onChange={(e) => onChangeField('sheetName', e.target.value)}
                                />
                            </Grid>
                            <Grid size={{ xs: 6 }}>
                                <FormControl fullWidth size="small">
                                    <InputLabel id="settings-sheet-link-mode">
                                        Default Link Mode
                                    </InputLabel>
                                    <Select
                                        labelId="settings-sheet-link-mode"
                                        label="Default Link Mode"
                                        value={googleSheets.linkMode}
                                        onChange={(e) =>
                                            onChangeField('linkMode', e.target.value as SheetLinkMode)
                                        }
                                    >
                                        <MenuItem value="both">Both (Path + Drive URL)</MenuItem>
                                        <MenuItem value="drive">Drive URL only</MenuItem>
                                        <MenuItem value="local">Local Path only</MenuItem>
                                    </Select>
                                </FormControl>
                            </Grid>
                        </Grid>

                        <TextField
                            label="Google Drive Parent Folder ID (optional)"
                            size="small"
                            fullWidth
                            placeholder="e.g. 1AbCdeFgHiJkLmNoPqRsTuVwXyZ"
                            value={googleSheets.driveParentFolderId}
                            onChange={(e) => onChangeField('driveParentFolderId', e.target.value)}
                            helperText="Copy the ID from https://drive.google.com/drive/folders/<ID> of your synced output folder so Apps Script resolves real Drive photo URLs."
                        />

                        <FormControlLabel
                            control={
                                <Switch
                                    size="small"
                                    color="warning"
                                    checked={Boolean(googleSheets.autoDeleteAfterDriveSync)}
                                    onChange={(e) => {
                                        if (e.target.checked) {
                                            setConfirmDeleteOpen(true);
                                        } else {
                                            onChangeField('autoDeleteAfterDriveSync', false);
                                        }
                                    }}
                                />
                            }
                            label={
                                <Box>
                                    <Typography variant="body2" fontWeight={600}>
                                        {t('sheets.autoDeleteLabel')}
                                    </Typography>
                                    <Typography variant="caption" color="text.secondary">
                                        {t('sheets.autoDeleteDesc')}
                                    </Typography>
                                </Box>
                            }
                            sx={{ alignItems: 'flex-start', m: 0 }}
                        />

                        <Button
                            size="small"
                            variant="outlined"
                            color="success"
                            disabled={testingSheets || !googleSheets.webAppUrl.trim()}
                            startIcon={
                                testingSheets ? (
                                    <CircularProgress size={14} color="inherit" />
                                ) : (
                                    <WifiTetheringIcon fontSize="small" />
                                )
                            }
                            onClick={() => void handleTestConnection()}
                        >
                            {testingSheets ? 'Testing Connection…' : 'Test Connection'}
                        </Button>
                    </Stack>
                </Paper>
            </Stack>

            <Dialog
                open={scriptDialogOpen}
                onClose={() => setScriptDialogOpen(false)}
                maxWidth="md"
                fullWidth
            >
                <DialogTitle sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <span>Google Apps Script Setup (Code.gs)</span>
                    <IconButton size="small" onClick={() => setScriptDialogOpen(false)}>
                        <CloseIcon fontSize="small" />
                    </IconButton>
                </DialogTitle>
                <DialogContent dividers>
                    <Stack spacing={1.5}>
                        <Alert severity="info">
                            <strong>4-Step Setup (No Google Cloud Console needed):</strong>
                            <ol style={{ margin: '6px 0 0 18px', padding: 0 }}>
                                <li>Open your Google Sheet → <strong>Extensions → Apps Script</strong>.</li>
                                <li>Replace the editor content with the script below and click <strong>Save</strong>.</li>
                                <li>
                                    Click <strong>Deploy → New deployment → Web app</strong>, set{' '}
                                    <strong>Execute as: Me</strong> and <strong>Who has access: Anyone</strong>.
                                </li>
                                <li>Authorize Sheets &amp; Drive access, then paste the Web App URL into Settings.</li>
                            </ol>
                        </Alert>

                        {loadingScript ? (
                            <Stack direction="row" spacing={1.5} alignItems="center" sx={{ py: 3 }}>
                                <CircularProgress size={20} />
                                <Typography variant="body2">Loading Code.gs template…</Typography>
                            </Stack>
                        ) : (
                            <Paper
                                variant="outlined"
                                sx={{
                                    p: 1.5,
                                    bgcolor: 'background.default',
                                    maxHeight: 360,
                                    overflow: 'auto',
                                }}
                            >
                                <Box
                                    component="pre"
                                    sx={{
                                        m: 0,
                                        fontFamily: MONO_FONT,
                                        fontSize: '0.75rem',
                                        lineHeight: 1.45,
                                        whiteSpace: 'pre',
                                    }}
                                >
                                    {scriptCode}
                                </Box>
                            </Paper>
                        )}
                    </Stack>
                </DialogContent>
                <DialogActions sx={{ px: 3, py: 1.5 }}>
                    <Button onClick={() => setScriptDialogOpen(false)} color="inherit">
                        Close
                    </Button>
                    <Button
                        variant="contained"
                        startIcon={<ContentCopyIcon fontSize="small" />}
                        disabled={!scriptCode}
                        onClick={() => void handleCopyScript()}
                    >
                        Copy Code.gs
                    </Button>
                </DialogActions>
            </Dialog>

            <Dialog open={confirmDeleteOpen} onClose={() => setConfirmDeleteOpen(false)} maxWidth="xs" fullWidth>
                <DialogTitle sx={{ fontWeight: 700 }}>
                    {isId ? 'Aktifkan Hapus File Otomatis?' : 'Enable Auto-Delete Local Files?'}
                </DialogTitle>
                <DialogContent>
                    <Alert severity="warning">{t('sheets.autoDeleteDesc')}</Alert>
                </DialogContent>
                <DialogActions sx={{ px: 3, pb: 2 }}>
                    <Button color="inherit" onClick={() => setConfirmDeleteOpen(false)}>
                        {t('common.cancel')}
                    </Button>
                    <Button
                        variant="contained"
                        color="warning"
                        onClick={() => {
                            onChangeField('autoDeleteAfterDriveSync', true);
                            setConfirmDeleteOpen(false);
                        }}
                    >
                        {isId ? 'Ya, Aktifkan' : 'Yes, Enable'}
                    </Button>
                </DialogActions>
            </Dialog>
        </>
    );
}
