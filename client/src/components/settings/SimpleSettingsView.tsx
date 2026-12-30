import { useState } from 'react';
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
    Divider,
    FormControlLabel,
    Paper,
    Stack,
    Switch,
    TextField,
    Typography,
} from '@mui/material';
import CheckCircleOutlineIcon from '@mui/icons-material/CheckCircleOutline';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import FolderOpenIcon from '@mui/icons-material/FolderOpen';
import GroupsOutlinedIcon from '@mui/icons-material/GroupsOutlined';
import SaveIcon from '@mui/icons-material/Save';
import TableViewOutlinedIcon from '@mui/icons-material/TableViewOutlined';
import TuneOutlinedIcon from '@mui/icons-material/TuneOutlined';
import UndoIcon from '@mui/icons-material/Undo';
import { fetchSheetsScriptTemplate } from '../../api';
import { useUiMode } from '../../context/UiModeContext';
import { useI18n } from '../../i18n/I18nContext';
import type { GoogleSheetsSettings, GroupConfig, Settings, UpdateCheckInfo } from '../../types';
import { DateRangePresetBar } from '../DateRangePresetBar';
import { AboutUpdatesCard } from './AboutUpdatesCard';

interface SimpleSettingsViewProps {
    form: Settings;
    dirty: boolean;
    saving: boolean;
    browsingTarget: string | null;
    updateInfo?: UpdateCheckInfo | null;
    installingUpdate?: boolean;
    onInstallUpdate?: () => void;
    onUpdateInfo?: (info: UpdateCheckInfo) => void;
    onChangeDriveSyncFolder: (val: string) => void;
    onChangeDateRange: (next: { dateFrom: string; dateTo: string }) => void;
    onChangeGroups: (groups: GroupConfig[]) => void;
    onChangeSheets: (patch: Partial<GoogleSheetsSettings>) => void;
    onOpenCloudSetup?: () => void;
    onBrowseFolder: (
        targetKey: string,
        initialPath: string,
        title: string,
        applyPath: (selected: string) => void
    ) => void;
    onOpenGroupPicker: () => void;
    onDiscard: () => void;
    onNotify?: (message: string, severity?: 'success' | 'error' | 'info') => void;
}

export function SimpleSettingsView({
    form,
    dirty,
    saving,
    browsingTarget,
    updateInfo = null,
    installingUpdate = false,
    onInstallUpdate,
    onUpdateInfo,
    onChangeDriveSyncFolder,
    onChangeDateRange,
    onChangeGroups,
    onChangeSheets,
    onOpenCloudSetup,
    onBrowseFolder,
    onOpenGroupPicker,
    onDiscard,
    onNotify,
}: SimpleSettingsViewProps) {
    const { t, lang } = useI18n();
    const isId = lang === 'id';
    const { isAdvanced, setUiMode } = useUiMode();
    const [copyingScript, setCopyingScript] = useState(false);
    const [copiedScript, setCopiedScript] = useState(false);
    const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);

    const handleCopyScript = async () => {
        setCopyingScript(true);
        try {
            const res = await fetchSheetsScriptTemplate();
            const code = res.script || '';
            if (!code) throw new Error(t('cloud.copyScriptEmpty'));
            await navigator.clipboard.writeText(code);
            setCopiedScript(true);
            onNotify?.(t('cloud.copiedScriptToast'), 'success');
            window.setTimeout(() => setCopiedScript(false), 3000);
        } catch (err: unknown) {
            onNotify?.(err instanceof Error ? err.message : t('cloud.copyScriptFailed'), 'error');
        } finally {
            setCopyingScript(false);
        }
    };

    const handleToggleGroup = (id: string) => {
        onChangeGroups(
            form.groups.map((g) => (g.id === id ? { ...g, enabled: !g.enabled } : g))
        );
    };

    const handleRemoveGroup = (id: string) => {
        onChangeGroups(form.groups.filter((g) => g.id !== id));
    };

    return (
        <Box sx={{ maxWidth: 740, mx: 'auto' }}>
            <Stack spacing={2.5}>
                <Box>
                    <Stack direction="row" spacing={1} alignItems="center">
                        <Typography variant="h5" fontWeight={800}>
                            {t('simple.settings.title')}
                        </Typography>
                        {dirty && <Chip size="small" color="warning" label={t('settings.unsavedNotice')} />}
                    </Stack>
                    <Typography variant="body2" color="text.secondary" sx={{ mt: 0.4 }}>
                        {t('simple.settings.subtitle')}
                    </Typography>
                </Box>

                {/* Main Calm Settings Card */}
                <Paper variant="outlined" sx={{ p: { xs: 2, sm: 3 }, borderRadius: 3 }}>
                    <Stack spacing={3}>
                        {/* 1. WhatsApp Groups */}
                        <Stack spacing={1.25}>
                            <Stack direction="row" justifyContent="space-between" alignItems="center" flexWrap="wrap" useFlexGap spacing={1}>
                                <Stack direction="row" spacing={0.75} alignItems="center">
                                    <GroupsOutlinedIcon fontSize="small" color="primary" />
                                    <Typography variant="subtitle1" fontWeight={700}>
                                        WhatsApp Groups
                                    </Typography>
                                </Stack>
                                <Button
                                    size="small"
                                    variant="contained"
                                    startIcon={<GroupsOutlinedIcon fontSize="small" />}
                                    onClick={onOpenGroupPicker}
                                    sx={{ borderRadius: 2 }}
                                >
                                    Pick from WhatsApp
                                </Button>
                            </Stack>

                            {form.groups.length === 0 ? (
                                <Typography variant="body2" color="text.secondary" sx={{ py: 0.5 }}>
                                    {t('simple.settings.noGroups')}
                                </Typography>
                            ) : (
                                <Stack direction="row" spacing={0.85} flexWrap="wrap" useFlexGap>
                                    {form.groups.map((grp) => (
                                        <Chip
                                            key={grp.id}
                                            label={grp.name}
                                            color={grp.enabled ? 'primary' : 'default'}
                                            variant={grp.enabled ? 'filled' : 'outlined'}
                                            onClick={() => handleToggleGroup(grp.id)}
                                            onDelete={() => handleRemoveGroup(grp.id)}
                                            sx={{ fontWeight: grp.enabled ? 600 : 400 }}
                                        />
                                    ))}
                                </Stack>
                            )}
                        </Stack>

                        <Divider />

                        {/* 2. Download Date Range */}
                        <DateRangePresetBar
                            dateFrom={form.downloadDateFrom || ''}
                            dateTo={form.downloadDateTo || ''}
                            onChange={onChangeDateRange}
                            helperText={t('dateRange.subtitle')}
                        />

                        <Divider />

                        {/* 3. Where to Save Photos */}
                        <Stack spacing={1}>
                            <Stack direction="row" spacing={0.75} alignItems="center">
                                <FolderOpenIcon fontSize="small" color="primary" />
                                <Typography variant="subtitle1" fontWeight={700}>
                                    {t('simple.settings.saveFolder')}
                                </Typography>
                            </Stack>
                            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ xs: 'stretch', sm: 'flex-start' }}>
                                <TextField
                                    size="small"
                                    fullWidth
                                    required
                                    value={form.driveSyncFolder}
                                    onChange={(e) => onChangeDriveSyncFolder(e.target.value)}
                                    helperText={t('simple.settings.saveFolderHint')}
                                />
                                <Button
                                    variant="outlined"
                                    startIcon={browsingTarget === 'root' ? <CircularProgress size={15} /> : <FolderOpenIcon />}
                                    disabled={browsingTarget !== null}
                                    onClick={() =>
                                        onBrowseFolder(
                                            'root',
                                            form.driveSyncFolder,
                                            t('simple.settings.saveFolder'),
                                            onChangeDriveSyncFolder
                                        )
                                    }
                                    sx={{ height: 40, borderRadius: 2, whiteSpace: 'nowrap', flexShrink: 0 }}
                                >
                                    Browse
                                </Button>
                            </Stack>
                        </Stack>

                        <Divider />

                        {/* 4. Google Sheets & Drive Link (Optional) */}
                        <Stack spacing={1.25}>
                            <Stack direction="row" justifyContent="space-between" alignItems="center" flexWrap="wrap" useFlexGap spacing={1}>
                                <Stack direction="row" spacing={0.75} alignItems="center">
                                    <TableViewOutlinedIcon fontSize="small" color="success" />
                                    <Typography variant="subtitle1" fontWeight={700}>
                                        {t('simple.settings.sheetsTitle')}
                                    </Typography>
                                </Stack>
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
                                        variant={copiedScript ? 'contained' : 'text'}
                                        color={copiedScript ? 'success' : 'primary'}
                                        disabled={copyingScript}
                                        startIcon={
                                            copyingScript ? (
                                                <CircularProgress size={13} color="inherit" />
                                            ) : copiedScript ? (
                                                <CheckCircleOutlineIcon fontSize="small" />
                                            ) : (
                                                <ContentCopyIcon fontSize="small" />
                                            )
                                        }
                                        onClick={() => void handleCopyScript()}
                                    >
                                        {copiedScript ? t('cloud.copiedScript') : t('cloud.copyScript')}
                                    </Button>
                                </Stack>
                            </Stack>
                            <Typography variant="caption" color="text.secondary" sx={{ mt: -0.75 }}>
                                {t('simple.settings.sheetsHint')}
                            </Typography>
                            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.25}>
                                <TextField
                                    size="small"
                                    fullWidth
                                    label="Web App URL"
                                    placeholder="https://script.google.com/macros/s/…/exec"
                                    value={form.googleSheets?.webAppUrl || ''}
                                    onChange={(e) => onChangeSheets({ webAppUrl: e.target.value })}
                                />
                                <TextField
                                    size="small"
                                    label="Sheet Tab"
                                    value={form.googleSheets?.kdmpSheetName || form.googleSheets?.sheetName || 'KDMP Verification'}
                                    onChange={(e) => onChangeSheets({ kdmpSheetName: e.target.value })}
                                    sx={{ width: { xs: '100%', sm: 190 }, flexShrink: 0 }}
                                />
                            </Stack>
                            <TextField
                                size="small"
                                fullWidth
                                label="Google Drive Folder Link (Optional)"
                                placeholder="https://drive.google.com/drive/folders/…"
                                value={form.googleSheets?.driveSourceUrl || ''}
                                onChange={(e) => onChangeSheets({ driveSourceUrl: e.target.value })}
                            />
                            <FormControlLabel
                                control={
                                    <Switch
                                        size="small"
                                        checked={Boolean(form.googleSheets?.autoSyncKdmpOnValidate)}
                                        onChange={(e) =>
                                            onChangeSheets({ autoSyncKdmpOnValidate: e.target.checked })
                                        }
                                    />
                                }
                                label={
                                    <Typography variant="body2">
                                        Auto-sync to Google Sheets after every KDMP validation
                                    </Typography>
                                }
                            />
                            <FormControlLabel
                                control={
                                    <Switch
                                        size="small"
                                        color="warning"
                                        checked={Boolean(form.googleSheets?.autoDeleteAfterDriveSync)}
                                        onChange={(e) => {
                                            if (e.target.checked) {
                                                setConfirmDeleteOpen(true);
                                            } else {
                                                onChangeSheets({ autoDeleteAfterDriveSync: false });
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
                        </Stack>

                        {/* Save / Discard Actions */}
                        {dirty && (
                            <>
                                <Divider />
                                <Stack direction="row" spacing={1} justifyContent="flex-end">
                                    <Button
                                        variant="text"
                                        color="inherit"
                                        startIcon={<UndoIcon />}
                                        disabled={saving}
                                        onClick={onDiscard}
                                    >
                                        Discard
                                    </Button>
                                    <Button
                                        type="submit"
                                        variant="contained"
                                        startIcon={saving ? <CircularProgress size={16} color="inherit" /> : <SaveIcon />}
                                        disabled={saving}
                                        sx={{ borderRadius: 2, px: 3 }}
                                    >
                                        {saving ? 'Saving…' : 'Save Changes'}
                                    </Button>
                                </Stack>
                            </>
                        )}
                    </Stack>
                </Paper>

                {/* Visible Mode Switch Card */}
                <Paper
                    id="advanced-mode-card"
                    variant="outlined"
                    sx={(theme) => ({
                        p: 2,
                        borderRadius: 2.5,
                        bgcolor: isAdvanced
                            ? alpha(theme.palette.primary.main, 0.06)
                            : theme.palette.background.paper,
                    })}
                >
                    <Stack direction="row" spacing={2} alignItems="center" justifyContent="space-between">
                        <Stack direction="row" spacing={1.25} alignItems="center">
                            <TuneOutlinedIcon color="action" />
                            <Box>
                                <Typography variant="subtitle2" fontWeight={700}>
                                    {t('uiMode.advancedTitle')}
                                </Typography>
                                <Typography variant="caption" color="text.secondary">
                                    {t('uiMode.advancedDesc')}
                                </Typography>
                            </Box>
                        </Stack>
                        <Switch
                            checked={isAdvanced}
                            onChange={(e) => setUiMode(e.target.checked ? 'advanced' : 'simple')}
                            inputProps={{ 'aria-label': t('uiMode.advancedTitle') }}
                        />
                    </Stack>
                </Paper>

                <AboutUpdatesCard
                    updateInfo={updateInfo}
                    installingUpdate={installingUpdate}
                    onInstallUpdate={onInstallUpdate}
                    onUpdateInfo={onUpdateInfo}
                />
            </Stack>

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
                            onChangeSheets({ autoDeleteAfterDriveSync: true });
                            setConfirmDeleteOpen(false);
                        }}
                    >
                        {isId ? 'Ya, Aktifkan' : 'Yes, Enable'}
                    </Button>
                </DialogActions>
            </Dialog>
        </Box>
    );
}
