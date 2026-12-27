import { useState } from 'react';
import {
    Alert,
    Box,
    Button,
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
import RestartAltIcon from '@mui/icons-material/RestartAlt';
import { resetWhatsAppProfile } from '../../api';
import type { BrowserChannel, ConfiguredLogLevel, DuplicateMode } from '../../types';

interface SystemAndPacingSectionProps {
    duplicateMode: DuplicateMode;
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

export function SystemAndPacingSection({
    duplicateMode,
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
}: SystemAndPacingSectionProps) {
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

    return (
        <Stack spacing={2}>
            <Box>
                <Typography variant="subtitle1" fontWeight={700}>
                    Pacing, Browser Engine &amp; Logging
                </Typography>
                <Typography variant="caption" color="text.secondary">
                    Tune human-like WhatsApp pacing, duplicate handling, Chromium startup recovery, and log retention.
                </Typography>
            </Box>

            <Paper variant="outlined" sx={{ p: 2, bgcolor: 'background.default', borderRadius: 2 }}>
                <Stack spacing={1.75}>
                    <Grid container spacing={1.5}>
                        <Grid size={{ xs: 6, sm: 3 }}>
                            <TextField
                                label="Scroll Delay Min (ms)"
                                type="number"
                                size="small"
                                fullWidth
                                value={scrollDelayMinMs}
                                onChange={(e) => onChangeScrollDelayMin(Number(e.target.value))}
                                slotProps={{ htmlInput: { min: 500, step: 100 } }}
                            />
                        </Grid>
                        <Grid size={{ xs: 6, sm: 3 }}>
                            <TextField
                                label="Scroll Delay Max (ms)"
                                type="number"
                                size="small"
                                fullWidth
                                value={scrollDelayMaxMs}
                                onChange={(e) => onChangeScrollDelayMax(Number(e.target.value))}
                                slotProps={{ htmlInput: { min: 500, step: 100 } }}
                            />
                        </Grid>
                        <Grid size={{ xs: 6, sm: 3 }}>
                            <TextField
                                label="Save Delay Min (ms)"
                                type="number"
                                size="small"
                                fullWidth
                                value={saveDelayMinMs}
                                onChange={(e) => onChangeSaveDelayMin(Number(e.target.value))}
                                slotProps={{ htmlInput: { min: 300, step: 100 } }}
                            />
                        </Grid>
                        <Grid size={{ xs: 6, sm: 3 }}>
                            <TextField
                                label="Save Delay Max (ms)"
                                type="number"
                                size="small"
                                fullWidth
                                value={saveDelayMaxMs}
                                onChange={(e) => onChangeSaveDelayMax(Number(e.target.value))}
                                slotProps={{ htmlInput: { min: 300, step: 100 } }}
                            />
                        </Grid>
                    </Grid>

                    <Grid container spacing={1.5}>
                        <Grid size={{ xs: 12, md: 6 }}>
                            <FormControl size="small" fullWidth>
                                <InputLabel id="settings-duplicate-mode">Duplicate Photo Action (Per Group)</InputLabel>
                                <Select
                                    labelId="settings-duplicate-mode"
                                    label="Duplicate Photo Action (Per Group)"
                                    value={duplicateMode || 'tag'}
                                    onChange={(e) => onChangeDuplicateMode(e.target.value as DuplicateMode)}
                                >
                                    <MenuItem value="tag">Save with dup_ prefix (preserve duplicates)</MenuItem>
                                    <MenuItem value="skip">Skip duplicates silently (do not save)</MenuItem>
                                </Select>
                            </FormControl>
                        </Grid>
                        <Grid size={{ xs: 12, md: 6 }}>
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
                        </Grid>
                    </Grid>

                    <Stack spacing={0.75}>
                        <FormControlLabel
                            control={
                                <Switch
                                    size="small"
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
                                        Reads all photos including hidden +N albums per group, counts undownloaded items, then downloads chronologically.
                                    </Typography>
                                </Box>
                            }
                        />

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
                                        Automatically resumes monitoring enabled groups after a PC or server restart.
                                    </Typography>
                                </Box>
                            }
                        />
                    </Stack>

                    <Divider />

                    <Grid container spacing={1.5}>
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
                                label="Log Retention (days)"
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
                                label="Max Retry Attempts"
                                type="number"
                                size="small"
                                fullWidth
                                value={maxRetryAttempts}
                                onChange={(e) => onChangeMaxRetryAttempts(Number(e.target.value))}
                                slotProps={{ htmlInput: { min: 1, max: 20 } }}
                            />
                        </Grid>
                    </Grid>

                    <Box>
                        <Button
                            size="small"
                            variant="outlined"
                            color="warning"
                            startIcon={<RestartAltIcon fontSize="small" />}
                            onClick={() => setResetDialogOpen(true)}
                        >
                            Reset WA Browser Profile Only
                        </Button>
                        <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 0.5 }}>
                            Fixes browser crashes or locked sessions after power loss (keeps photos &amp; SQLite intact; requires re-scanning QR once).
                        </Typography>
                    </Box>
                </Stack>
            </Paper>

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
        </Stack>
    );
}
