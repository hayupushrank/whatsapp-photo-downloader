import {
    FormControlLabel,
    Grid,
    Paper,
    Stack,
    Switch,
    TextField,
    Typography,
} from '@mui/material';
import type { MediaFilters } from '../../types';

interface MediaFiltersSectionProps {
    mediaFilters: MediaFilters;
    onChangeFilter: <K extends keyof MediaFilters>(key: K, value: MediaFilters[K]) => void;
}

export function MediaFiltersSection({ mediaFilters, onChangeFilter }: MediaFiltersSectionProps) {
    return (
        <Stack spacing={1}>
            <Typography variant="subtitle2" fontWeight={700}>
                Exception Filters (Skip Non-Photos)
            </Typography>
            <Paper variant="outlined" sx={{ p: 1.5, bgcolor: 'background.default' }}>
                <Stack spacing={0.5}>
                    <FormControlLabel
                        control={
                            <Switch
                                size="small"
                                checked={mediaFilters.excludeLinkPreviews !== false}
                                onChange={(e) =>
                                    onChangeFilter('excludeLinkPreviews', e.target.checked)
                                }
                            />
                        }
                        label={
                            <Typography variant="body2">
                                Skip Link &amp; Map preview thumbnails (URL cards, Google Maps)
                            </Typography>
                        }
                    />
                    <FormControlLabel
                        control={
                            <Switch
                                size="small"
                                checked={mediaFilters.excludeStickers !== false}
                                onChange={(e) => onChangeFilter('excludeStickers', e.target.checked)}
                            />
                        }
                        label={<Typography variant="body2">Skip Stickers (.webp)</Typography>}
                    />
                    <FormControlLabel
                        control={
                            <Switch
                                size="small"
                                checked={mediaFilters.excludeEmojis !== false}
                                onChange={(e) => onChangeFilter('excludeEmojis', e.target.checked)}
                            />
                        }
                        label={<Typography variant="body2">Skip Emojis &amp; Reactions</Typography>}
                    />
                    <FormControlLabel
                        control={
                            <Switch
                                size="small"
                                checked={mediaFilters.excludeGifs !== false}
                                onChange={(e) => onChangeFilter('excludeGifs', e.target.checked)}
                            />
                        }
                        label={<Typography variant="body2">Skip Animated GIFs</Typography>}
                    />
                    <FormControlLabel
                        control={
                            <Switch
                                size="small"
                                checked={mediaFilters.excludeDocumentsAndAvatars !== false}
                                onChange={(e) =>
                                    onChangeFilter('excludeDocumentsAndAvatars', e.target.checked)
                                }
                            />
                        }
                        label={
                            <Typography variant="body2">
                                Skip Document / PDF previews &amp; Contact avatars
                            </Typography>
                        }
                    />
                    <FormControlLabel
                        control={
                            <Switch
                                size="small"
                                checked={mediaFilters.requireMediaViewer !== false}
                                onChange={(e) =>
                                    onChangeFilter('requireMediaViewer', e.target.checked)
                                }
                            />
                        }
                        label={
                            <Typography variant="body2">
                                Require Media Viewer (block thumbnail-only fallback)
                            </Typography>
                        }
                    />
                </Stack>

                <Grid container spacing={1.5} sx={{ mt: 1 }}>
                    <Grid size={{ xs: 6 }}>
                        <TextField
                            label="Min File Size (KB)"
                            type="number"
                            size="small"
                            fullWidth
                            value={mediaFilters.minFileSizeKb ?? 15}
                            onChange={(e) => onChangeFilter('minFileSizeKb', Number(e.target.value))}
                            slotProps={{ htmlInput: { min: 0, max: 10240, step: 1 } }}
                            helperText="0 = disabled"
                        />
                    </Grid>
                    <Grid size={{ xs: 6 }}>
                        <TextField
                            label="Min Resolution (px)"
                            type="number"
                            size="small"
                            fullWidth
                            value={mediaFilters.minImageDimensionPx ?? 200}
                            onChange={(e) =>
                                onChangeFilter('minImageDimensionPx', Number(e.target.value))
                            }
                            slotProps={{ htmlInput: { min: 0, max: 4000, step: 10 } }}
                            helperText="Width & height (0 = off)"
                        />
                    </Grid>
                </Grid>
            </Paper>
        </Stack>
    );
}
