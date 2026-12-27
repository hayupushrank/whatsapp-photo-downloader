import {
    Box,
    Button,
    CircularProgress,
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

interface ValidationSettingsSectionProps {
    driveSyncFolder: string;
    validation: ValidationSettings;
    browsingTarget: string | null;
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
}

export function ValidationSettingsSection({
    driveSyncFolder,
    validation,
    browsingTarget,
    onChangeValidation,
    onBrowseFolder,
}: ValidationSettingsSectionProps) {
    const exampleValidatedFolder = (validation.folderTemplate || 'KDKMP_{district}_{village}')
        .replace(/\{district\}/gi, 'CIWARINGIN')
        .replace(/\{village\}/gi, 'GINTUNGKIDUL')
        .replace(/\{regency\}/gi, 'CIREBON');

    return (
        <Stack spacing={1.5}>
            <Box>
                <Typography variant="subtitle1" fontWeight={700}>
                    Photo Validation (OCR Watermark &amp; Map Geocoding)
                </Typography>
                <Typography variant="caption" color="text.secondary">
                    Configure how downloaded photos are verified for camera timestamps, reverse-geocoded to
                    District &amp; Village, and organized into validated/ and rejected/ folders.
                </Typography>
            </Box>

            <Paper variant="outlined" sx={{ p: 2, bgcolor: 'background.default', borderRadius: 2 }}>
                <Stack spacing={1.75}>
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
                        <Grid size={{ xs: 12, sm: 6 }}>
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
                                helperText="Merge nearby GPS coordinates inside the same village"
                            />
                        </Grid>
                        <Grid size={{ xs: 12, sm: 6 }}>
                            <TextField
                                label="Rejected Folder Name"
                                size="small"
                                fullWidth
                                value={validation.rejectedFolderName || 'rejected'}
                                onChange={(e) => onChangeValidation('rejectedFolderName', e.target.value)}
                                helperText="Created inside Drive Sync Folder"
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
                                    Require camera timestamp watermark (reject &amp; move if missing)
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

                    <Grid container spacing={1.5}>
                        <Grid size={{ xs: 12, md: 6 }}>
                            <TextField
                                label="Google Maps Geocoding API Key (optional)"
                                size="small"
                                fullWidth
                                type="password"
                                placeholder="Leave blank for free Nominatim + BigDataCloud"
                                value={validation.googleMapsApiKey}
                                onChange={(e) => onChangeValidation('googleMapsApiKey', e.target.value)}
                                helperText="Optional override for District/Village map lookup."
                            />
                        </Grid>
                        <Grid size={{ xs: 12, md: 6 }}>
                            <TextField
                                label="Gemini API Key for OCR & SOP Vision (optional)"
                                size="small"
                                fullWidth
                                type="password"
                                placeholder="Leave blank for 100% local OCR + ONNX CLIP"
                                value={validation.geminiApiKey}
                                onChange={(e) => onChangeValidation('geminiApiKey', e.target.value)}
                                helperText="Used for blurry watermarks, borderline visuals & Doc-1 audits."
                            />
                        </Grid>
                    </Grid>
                </Stack>
            </Paper>
        </Stack>
    );
}
