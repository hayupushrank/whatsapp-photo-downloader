import { useState } from 'react';
import {
    Alert,
    Box,
    Button,
    CircularProgress,
    Dialog,
    DialogActions,
    DialogContent,
    DialogContentText,
    DialogTitle,
    Divider,
    FormControl,
    FormControlLabel,
    Grid,
    InputLabel,
    MenuItem,
    Paper,
    Select,
    Stack,
    Switch,
    TextField,
    Typography,
} from '@mui/material';
import FolderOpenIcon from '@mui/icons-material/FolderOpen';
import RestartAltIcon from '@mui/icons-material/RestartAlt';
import { resetWhatsAppProfile } from '../../api';
import type { BrowserChannel, ConfiguredLogLevel, DuplicateMode, ValidationSettings } from '../../types';

interface ValidationAndPacingSectionProps {
    driveSyncFolder: string;
    duplicateMode: DuplicateMode;
    validation: ValidationSettings;
    browsingTarget: string | null;
    scrollDelayMinMs: number;
    scrollDelayMaxMs: number;
    saveDelayMinMs: number;
    saveDelayMaxMs: number;
    scanFullHistory: boolean;
    browserChannel: BrowserChannel;
    autoStartOnBoot: boolean;
    logLevel: ConfiguredLogLevel;
    logRetentionDays: number;
    maxRetryAttempts: number;
    onChangeDuplicateMode: (val: DuplicateMode) => void;
    onChangeValidation: <K extends keyof ValidationSettings>(
        key: K,
        value: ValidationSettings[K]
    ) => void;
    onBrowseFolder: (
        targetKey: string,
        initialPath: string,
        title: string,
        applyPath: (selected: string) => void
    ) => void;
    onChangeScrollDelayMin: (val: number) => void;
    onChangeScrollDelayMax: (val: number) => void;
    onChangeSaveDelayMin: (val: number) => void;
    onChangeSaveDelayMax: (val: number) => void;
    onChangeScanFullHistory: (val: boolean) => void;
    onChangeBrowserChannel: (val: BrowserChannel) => void;
    onChangeAutoStartOnBoot: (val: boolean) => void;
    onChangeLogLevel: (val: ConfiguredLogLevel) => void;
    onChangeLogRetentionDays: (val: number) => void;
    onChangeMaxRetryAttempts: (val: number) => void;
    onNotify: (message: string, severity?: 'success' | 'error' | 'info') => void;
}

export function ValidationAndPacingSection({
    driveSyncFolder,
    duplicateMode,
    validation,
    browsingTarget,
    scrollDelayMinMs,
    scrollDelayMaxMs,
    saveDelayMinMs,
    saveDelayMaxMs,
    scanFullHistory,
    browserChannel,
    autoStartOnBoot,
    logLevel,
    logRetentionDays,
    maxRetryAttempts,
    onChangeDuplicateMode,
    onChangeValidation,
    onBrowseFolder,
    onChangeScrollDelayMin,
    onChangeScrollDelayMax,
    onChangeSaveDelayMin,
    onChangeSaveDelayMax,
    onChangeScanFullHistory,
    onChangeBrowserChannel,
    onChangeAutoStartOnBoot,
    onChangeLogLevel,
    onChangeLogRetentionDays,
    onChangeMaxRetryAttempts,
    onNotify,
}: ValidationAndPacingSectionProps) {
    const [resetDialogOpen, setResetDialogOpen] = useState(false);
    const [resettingProfile, setResettingProfile] = useState(false);

    const handleConfirmResetProfile = async () => {
        if (resettingProfile) return;
        setResettingProfile(true);
        try {
            const res = await resetWhatsAppProfile();
            onNotify(res.message || 'WhatsApp browser profile cleared.', 'success');
            setResetDialogOpen(false);
        } catch (err: unknown) {
            onNotify(err instanceof Error ? err.message : 'Failed to reset browser profile', 'error');
        } finally {
            setResettingProfile(false);
        }
    };
    const exampleValidatedFolder = (validation.folderTemplate || 'KDKMP_{district}_{village}')
        .replace(/\{district\}/gi, 'CIWARINGIN')
        .replace(/\{village\}/gi, 'GINTUNGKIDUL')
        .replace(/\{regency\}/gi, 'CIREBON');

    return (
        <>
            <Stack spacing={1.25}>
                <Typography variant="subtitle2" color="text.secondary">
                    Photo Validation (OCR &amp; Map Geocoding)
                </Typography>
                <Paper variant="outlined" sx={{ p: 1.5, bgcolor: 'background.default' }}>
                    <Stack spacing={1.5}>
                        <Stack direction="row" spacing={1} alignItems="flex-start">
                            <TextField
                                label="Validated Output Folder (optional)"
                                size="small"
                                fullWidth
                                placeholder="Default: <Sync Folder>\validated"
                                value={validation.validatedFolder}
                                onChange={(e) => onChangeValidation('validatedFolder', e.target.value)}
                                helperText="Leave blank to place validated folders inside <Drive Sync Folder>\validated."
                            />
                            <Button
                                variant="outlined"
                                size="small"
                                startIcon={
                                    browsingTarget === 'validated' ? (
                                        <CircularProgress size={14} />
                                    ) : (
                                        <FolderOpenIcon fontSize="small" />
                                    )
                                }
                                disabled={browsingTarget !== null}
                                onClick={() =>
                                    onBrowseFolder(
                                        'validated',
                                        validation.validatedFolder || driveSyncFolder,
                                        'Select Validated Output Folder',
                                        (selected) => onChangeValidation('validatedFolder', selected)
                                    )
                                }
                                sx={{ height: 40, whiteSpace: 'nowrap', flexShrink: 0 }}
                            >
                                Browse
                            </Button>
                        </Stack>

                        <TextField
                            label="Validated Folder Name Template"
                            size="small"
                            fullWidth
                            value={validation.folderTemplate}
                            onChange={(e) => onChangeValidation('folderTemplate', e.target.value)}
                            helperText={`Tokens: {district}, {village}, {regency} · Example: ${exampleValidatedFolder}`}
                        />

                        <Grid container spacing={1.5}>
                            <Grid size={{ xs: 6 }}>
                                <TextField
                                    label="Village Snap Radius (m)"
                                    type="number"
                                    size="small"
                                    fullWidth
                                    value={validation.villageSnapRadiusMeters ?? 500}
                                    onChange={(e) =>
                                        onChangeValidation('villageSnapRadiusMeters', Number(e.target.value))
                                    }
                                    slotProps={{ htmlInput: { min: 0, max: 5000, step: 50 } }}
                                    helperText="Merge nearby coords in same village"
                                />
                            </Grid>
                            <Grid size={{ xs: 6 }}>
                                <TextField
                                    label="Rejected Folder Name"
                                    size="small"
                                    fullWidth
                                    value={validation.rejectedFolderName || 'rejected'}
                                    onChange={(e) =>
                                        onChangeValidation('rejectedFolderName', e.target.value)
                                    }
                                    helperText="Inside Drive Sync Folder"
                                />
                            </Grid>
                        </Grid>

                        <FormControlLabel
                            control={
                                <Switch
                                    size="small"
                                    checked={validation.requireTimestampWatermark !== false}
                                    onChange={(e) =>
                                        onChangeValidation('requireTimestampWatermark', e.target.checked)
                                    }
                                />
                            }
                            label={
                                <Box>
                                    <Typography variant="body2" fontWeight={600}>
                                        Require timestamp watermark (reject &amp; move if missing)
                                    </Typography>
                                    <Typography variant="caption" color="text.secondary">
                                        Photos without a printed camera timestamp are moved to rejected/ and excluded from Sheets.
                                    </Typography>
                                </Box>
                            }
                        />

                        <FormControlLabel
                            control={
                                <Switch
                                    size="small"
                                    checked={Boolean(validation.autoValidateOnDownload)}
                                    onChange={(e) =>
                                        onChangeValidation('autoValidateOnDownload', e.target.checked)
                                    }
                                />
                            }
                            label={
                                <Typography variant="body2">
                                    Auto-validate photos immediately after downloading
                                </Typography>
                            }
                        />

                        <TextField
                            label="Google Maps Geocoding API Key (optional)"
                            size="small"
                            fullWidth
                            type="password"
                            placeholder="Leave blank to use free Nominatim + BigDataCloud"
                            value={validation.googleMapsApiKey}
                            onChange={(e) => onChangeValidation('googleMapsApiKey', e.target.value)}
                            helperText="Optional override for map District/Village lookup."
                        />

                        <TextField
                            label="Gemini API Key for OCR Fallback (optional)"
                            size="small"
                            fullWidth
                            type="password"
                            placeholder="Leave blank to use 100% local tesseract.js OCR"
                            value={validation.geminiApiKey}
                            onChange={(e) => onChangeValidation('geminiApiKey', e.target.value)}
                            helperText="Only called if local OCR cannot read a blurry watermark."
                        />
                    </Stack>
                </Paper>
            </Stack>

            <Divider />

            <Typography variant="subtitle2" color="text.secondary">
                Human-like Scroll Delay (ms)
            </Typography>
            <Grid container spacing={1.5}>
                <Grid size={{ xs: 6 }}>
                    <TextField
                        label="Min (ms)"
                        type="number"
                        size="small"
                        fullWidth
                        value={scrollDelayMinMs}
                        onChange={(e) => onChangeScrollDelayMin(Number(e.target.value))}
                        slotProps={{ htmlInput: { min: 500, step: 100 } }}
                    />
                </Grid>
                <Grid size={{ xs: 6 }}>
                    <TextField
                        label="Max (ms)"
                        type="number"
                        size="small"
                        fullWidth
                        value={scrollDelayMaxMs}
                        onChange={(e) => onChangeScrollDelayMax(Number(e.target.value))}
                        slotProps={{ htmlInput: { min: 500, step: 100 } }}
                    />
                </Grid>
            </Grid>

            <Typography variant="subtitle2" color="text.secondary">
                Human-like Save Delay (ms)
            </Typography>
            <Grid container spacing={1.5}>
                <Grid size={{ xs: 6 }}>
                    <TextField
                        label="Min (ms)"
                        type="number"
                        size="small"
                        fullWidth
                        value={saveDelayMinMs}
                        onChange={(e) => onChangeSaveDelayMin(Number(e.target.value))}
                        slotProps={{ htmlInput: { min: 300, step: 100 } }}
                    />
                </Grid>
                <Grid size={{ xs: 6 }}>
                    <TextField
                        label="Max (ms)"
                        type="number"
                        size="small"
                        fullWidth
                        value={saveDelayMaxMs}
                        onChange={(e) => onChangeSaveDelayMax(Number(e.target.value))}
                        slotProps={{ htmlInput: { min: 300, step: 100 } }}
                    />
                </Grid>
            </Grid>

            <FormControl size="small" fullWidth>
                <InputLabel id="settings-duplicate-mode">Duplicate Photo Action (Per Group SHA-256)</InputLabel>
                <Select
                    labelId="settings-duplicate-mode"
                    label="Duplicate Photo Action (Per Group SHA-256)"
                    value={duplicateMode || 'tag'}
                    onChange={(e) => onChangeDuplicateMode(e.target.value as DuplicateMode)}
                >
                    <MenuItem value="tag">Save with dup_ prefix (preserve duplicates — Default)</MenuItem>
                    <MenuItem value="skip">Skip duplicates silently (do not save duplicate files)</MenuItem>
                </Select>
            </FormControl>

            <FormControlLabel
                control={
                    <Switch
                        checked={scanFullHistory !== false}
                        onChange={(e) => onChangeScanFullHistory(e.target.checked)}
                    />
                }
                label={
                    <Box>
                        <Typography variant="body2" fontWeight={600}>
                            Scan full group history (oldest → latest)
                        </Typography>
                        <Typography variant="caption" color="text.secondary">
                            Reads all photos including hidden +N albums per group, counts undownloaded items, then downloads with per-group dup_ tagging.
                        </Typography>
                    </Box>
                }
            />

            <Divider />

            <Stack spacing={1.25}>
                <Typography variant="subtitle2" color="text.secondary">
                    Browser Engine &amp; Startup Recovery
                </Typography>
                <Paper variant="outlined" sx={{ p: 1.5, bgcolor: 'background.default' }}>
                    <Stack spacing={1.5}>
                        <FormControl size="small" fullWidth>
                            <InputLabel id="settings-browser-channel">Browser Engine</InputLabel>
                            <Select
                                labelId="settings-browser-channel"
                                label="Browser Engine"
                                value={browserChannel || 'auto'}
                                onChange={(e) => onChangeBrowserChannel(e.target.value as BrowserChannel)}
                            >
                                <MenuItem value="auto">Auto (Playwright Chromium first — Recommended)</MenuItem>
                                <MenuItem value="chromium">Playwright Bundled Chromium Only</MenuItem>
                                <MenuItem value="chrome">System Google Chrome</MenuItem>
                                <MenuItem value="msedge">System Microsoft Edge</MenuItem>
                            </Select>
                        </FormControl>

                        <FormControlLabel
                            control={
                                <Switch
                                    size="small"
                                    checked={Boolean(autoStartOnBoot)}
                                    onChange={(e) => onChangeAutoStartOnBoot(e.target.checked)}
                                />
                            }
                            label={
                                <Box>
                                    <Typography variant="body2" fontWeight={600}>
                                        Auto-start watcher on app launch
                                    </Typography>
                                    <Typography variant="caption" color="text.secondary">
                                        Automatically starts monitoring enabled groups after a PC or server restart.
                                    </Typography>
                                </Box>
                            }
                        />

                        <Box>
                            <Button
                                size="small"
                                variant="outlined"
                                color="warning"
                                startIcon={<RestartAltIcon fontSize="small" />}
                                onClick={() => setResetDialogOpen(true)}
                            >
                                Reset WA Browser Profile
                            </Button>
                            <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 0.5 }}>
                                Fixes browser crashes or locked sessions after power loss (keeps SQLite history &amp; photos intact; requires re-scanning QR once).
                            </Typography>
                        </Box>

                        <Divider />

                        <Typography variant="caption" fontWeight={700} color="text.secondary">
                            LOGGING &amp; RETRY POLICY
                        </Typography>

                        <Grid container spacing={1.25}>
                            <Grid size={{ xs: 12, sm: 4 }}>
                                <FormControl size="small" fullWidth>
                                    <InputLabel id="settings-log-level">Log Level</InputLabel>
                                    <Select
                                        labelId="settings-log-level"
                                        label="Log Level"
                                        value={logLevel || 'info'}
                                        onChange={(e) => onChangeLogLevel(e.target.value as ConfiguredLogLevel)}
                                    >
                                        <MenuItem value="debug">Debug</MenuItem>
                                        <MenuItem value="info">Info</MenuItem>
                                        <MenuItem value="warn">Warn</MenuItem>
                                        <MenuItem value="error">Error</MenuItem>
                                    </Select>
                                </FormControl>
                            </Grid>
                            <Grid size={{ xs: 6, sm: 4 }}>
                                <TextField
                                    label="Retention (days)"
                                    type="number"
                                    size="small"
                                    fullWidth
                                    value={logRetentionDays}
                                    onChange={(e) => onChangeLogRetentionDays(Number(e.target.value))}
                                    slotProps={{ htmlInput: { min: 1, max: 90 } }}
                                />
                            </Grid>
                            <Grid size={{ xs: 6, sm: 4 }}>
                                <TextField
                                    label="Max Retries"
                                    type="number"
                                    size="small"
                                    fullWidth
                                    value={maxRetryAttempts}
                                    onChange={(e) => onChangeMaxRetryAttempts(Number(e.target.value))}
                                    slotProps={{ htmlInput: { min: 1, max: 20 } }}
                                />
                            </Grid>
                        </Grid>
                    </Stack>
                </Paper>
            </Stack>

            <Dialog
                open={resetDialogOpen}
                onClose={() => !resettingProfile && setResetDialogOpen(false)}
                maxWidth="xs"
                fullWidth
            >
                <DialogTitle>Reset WhatsApp Browser Profile?</DialogTitle>
                <DialogContent>
                    <DialogContentText sx={{ mb: 1.5 }}>
                        This stops the watcher and clears the local Chromium session folder (<code>wa_profile</code>).
                        You will need to scan the WhatsApp Web QR code again on the next start.
                    </DialogContentText>
                    <Alert severity="info">
                        Your downloaded photos, validated folders, settings, and SQLite database will NOT be deleted.
                    </Alert>
                </DialogContent>
                <DialogActions sx={{ px: 2.5, py: 1.5 }}>
                    <Button onClick={() => setResetDialogOpen(false)} disabled={resettingProfile} color="inherit">
                        Cancel
                    </Button>
                    <Button
                        variant="contained"
                        color="warning"
                        disabled={resettingProfile}
                        onClick={() => void handleConfirmResetProfile()}
                    >
                        {resettingProfile ? 'Resetting…' : 'Reset Profile'}
                    </Button>
                </DialogActions>
            </Dialog>
        </>
    );
}
