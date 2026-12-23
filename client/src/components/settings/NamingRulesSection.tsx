import {
    Alert,
    FormControl,
    Grid,
    InputLabel,
    MenuItem,
    Select,
    Stack,
    TextField,
} from '@mui/material';
import { MONO_FONT } from '../../theme';
import type { BatchMode } from '../../types';

export interface FolderPreviewState {
    valid: boolean;
    matched: string;
    fallback: string;
    error: string;
}

interface NamingRulesSectionProps {
    batchMode: BatchMode;
    timeWindowMinutes: number;
    captionRegex: string;
    folderTemplate: string;
    fallbackFolderTemplate: string;
    folderPreview: FolderPreviewState;
    onChangeBatchMode: (val: BatchMode) => void;
    onChangeTimeWindowMinutes: (val: number) => void;
    onChangeCaptionRegex: (val: string) => void;
    onChangeFolderTemplate: (val: string) => void;
    onChangeFallbackFolderTemplate: (val: string) => void;
}

export function NamingRulesSection({
    batchMode,
    timeWindowMinutes,
    captionRegex,
    folderTemplate,
    fallbackFolderTemplate,
    folderPreview,
    onChangeBatchMode,
    onChangeTimeWindowMinutes,
    onChangeCaptionRegex,
    onChangeFolderTemplate,
    onChangeFallbackFolderTemplate,
}: NamingRulesSectionProps) {
    return (
        <>
            <Grid container spacing={1.5}>
                <Grid size={{ xs: 7 }}>
                    <FormControl size="small" fullWidth>
                        <InputLabel id="settings-batch-mode-label">Batch Mode</InputLabel>
                        <Select
                            labelId="settings-batch-mode-label"
                            label="Batch Mode"
                            value={batchMode}
                            onChange={(e) => onChangeBatchMode(e.target.value as BatchMode)}
                        >
                            <MenuItem value="caption-fallback">
                                Caption Match + Fallback (Default)
                            </MenuItem>
                            <MenuItem value="hybrid">Hybrid (Match + Time-Window)</MenuItem>
                            <MenuItem value="time-window">Time-Window Only</MenuItem>
                        </Select>
                    </FormControl>
                </Grid>
                <Grid size={{ xs: 5 }}>
                    <TextField
                        label="Time Window (min)"
                        type="number"
                        size="small"
                        fullWidth
                        value={timeWindowMinutes}
                        onChange={(e) => onChangeTimeWindowMinutes(Number(e.target.value))}
                        slotProps={{ htmlInput: { min: 1, max: 1440 } }}
                    />
                </Grid>
            </Grid>

            <TextField
                label="Caption Pattern Regex (Shared)"
                size="small"
                fullWidth
                required
                value={captionRegex}
                onChange={(e) => onChangeCaptionRegex(e.target.value)}
                slotProps={{ input: { sx: { fontFamily: MONO_FONT, fontSize: '0.82rem' } } }}
                helperText="Matched pattern is forced UPPERCASE (default: KDKMP_...)."
            />

            <Grid container spacing={1.5}>
                <Grid size={{ xs: 6 }}>
                    <TextField
                        label="Folder Template (Matched)"
                        size="small"
                        fullWidth
                        required
                        value={folderTemplate}
                        onChange={(e) => onChangeFolderTemplate(e.target.value)}
                        slotProps={{ input: { sx: { fontFamily: MONO_FONT, fontSize: '0.8rem' } } }}
                    />
                </Grid>
                <Grid size={{ xs: 6 }}>
                    <TextField
                        label="Fallback Template"
                        size="small"
                        fullWidth
                        required
                        value={fallbackFolderTemplate}
                        onChange={(e) => onChangeFallbackFolderTemplate(e.target.value)}
                        slotProps={{ input: { sx: { fontFamily: MONO_FONT, fontSize: '0.8rem' } } }}
                    />
                </Grid>
            </Grid>

            <Alert severity={folderPreview.valid ? 'info' : 'error'} sx={{ py: 0.75 }}>
                {folderPreview.valid ? (
                    <Stack spacing={0.5} sx={{ fontSize: '0.76rem' }}>
                        <div>
                            Matched:{' '}
                            <strong style={{ fontFamily: MONO_FONT, wordBreak: 'break-all' }}>
                                {folderPreview.matched}
                            </strong>
                        </div>
                        <div>
                            No match:{' '}
                            <code style={{ fontFamily: MONO_FONT }}>{folderPreview.fallback}</code>
                        </div>
                    </Stack>
                ) : (
                    <span>Invalid regex: {folderPreview.error}</span>
                )}
            </Alert>
        </>
    );
}
