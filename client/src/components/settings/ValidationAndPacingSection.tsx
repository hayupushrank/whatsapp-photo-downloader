import {
    Box,
    Button,
    CircularProgress,
    Divider,
    FormControlLabel,
    Grid,
    Paper,
    Stack,
    Switch,
    TextField,
    Typography,
} from '@mui/material';
import FolderOpenIcon from '@mui/icons-material/FolderOpen';
import type { ValidationSettings } from '../../types';

interface ValidationAndPacingSectionProps {
    driveSyncFolder: string;
    validation: ValidationSettings;
    browsingTarget: string | null;
    scrollDelayMinMs: number;
    scrollDelayMaxMs: number;
    saveDelayMinMs: number;
    saveDelayMaxMs: number;
    scanFullHistory: boolean;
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
}

export function ValidationAndPacingSection({
    driveSyncFolder,
    validation,
    browsingTarget,
    scrollDelayMinMs,
    scrollDelayMaxMs,
    saveDelayMinMs,
    saveDelayMaxMs,
    scanFullHistory,
    onChangeValidation,
    onBrowseFolder,
    onChangeScrollDelayMin,
    onChangeScrollDelayMax,
    onChangeSaveDelayMin,
    onChangeSaveDelayMax,
    onChangeScanFullHistory,
}: ValidationAndPacingSectionProps) {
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
        </>
    );
}
