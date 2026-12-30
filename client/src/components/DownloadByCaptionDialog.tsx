import { useEffect, useState } from 'react';
import {
    Alert,
    Box,
    Button,
    Checkbox,
    CircularProgress,
    Dialog,
    DialogActions,
    DialogContent,
    DialogTitle,
    FormControl,
    FormControlLabel,
    IconButton,
    InputLabel,
    ListItemText,
    MenuItem,
    Select,
    Stack,
    TextField,
    Typography,
} from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';
import SearchOutlinedIcon from '@mui/icons-material/SearchOutlined';
import { startDownloadByCaption } from '../api';
import { useI18n } from '../i18n/I18nContext';
import type { GroupConfig } from '../types';
import { DateRangePresetBar, isDateRangeInvalid } from './DateRangePresetBar';

interface DownloadByCaptionDialogProps {
    open: boolean;
    groups: GroupConfig[];
    fallbackGroupName?: string;
    onClose: () => void;
    onStarted: (message: string) => void;
}

export function DownloadByCaptionDialog({
    open,
    groups,
    fallbackGroupName = '',
    onClose,
    onStarted,
}: DownloadByCaptionDialogProps) {
    const { t } = useI18n();

    const availableGroups =
        groups.length > 0
            ? groups.map((g) => g.name).filter(Boolean)
            : fallbackGroupName.trim()
              ? [fallbackGroupName.trim()]
              : [];

    const [selectedGroups, setSelectedGroups] = useState<string[]>([]);
    const [query, setQuery] = useState('');
    const [matchMode, setMatchMode] = useState<'any' | 'all' | 'regex'>('any');
    const [dateFrom, setDateFrom] = useState('');
    const [dateTo, setDateTo] = useState('');
    const [includeCompanions, setIncludeCompanions] = useState(true);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        if (!open) return;
        setError(null);
        setSelectedGroups((prev) => {
            if (prev.length > 0) return prev.filter((n) => availableGroups.includes(n));
            const enabled = groups.filter((g) => g.enabled).map((g) => g.name);
            return enabled.length > 0 ? enabled : availableGroups.slice(0, 1);
        });
    }, [open]);

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (selectedGroups.length === 0) {
            setError(t('caption.needGroup'));
            return;
        }
        if (!query.trim()) {
            setError(t('caption.needQuery'));
            return;
        }
        if (isDateRangeInvalid(dateFrom, dateTo)) {
            setError(t('dateRange.invalidOrder'));
            return;
        }

        setBusy(true);
        setError(null);
        try {
            const res = await startDownloadByCaption({
                groupNames: selectedGroups,
                query: query.trim(),
                matchMode,
                dateFrom,
                dateTo,
                includeCompanions,
            });
            onStarted(res.message);
            onClose();
        } catch (err: unknown) {
            setError(err instanceof Error ? err.message : t('caption.failed'));
        } finally {
            setBusy(false);
        }
    };

    return (
        <Dialog open={open} onClose={busy ? undefined : onClose} maxWidth="sm" fullWidth>
            <form onSubmit={(e) => void handleSubmit(e)}>
                <DialogTitle sx={{ pb: 1 }}>
                    <Stack direction="row" alignItems="center" justifyContent="space-between">
                        <Stack direction="row" spacing={1} alignItems="center">
                            <SearchOutlinedIcon color="primary" />
                            <Box>
                                <Typography variant="h6" fontWeight={700} lineHeight={1.2}>
                                    {t('caption.title')}
                                </Typography>
                                <Typography variant="caption" color="text.secondary">
                                    {t('caption.subtitle')}
                                </Typography>
                            </Box>
                        </Stack>
                        <IconButton size="small" onClick={onClose} disabled={busy}>
                            <CloseIcon fontSize="small" />
                        </IconButton>
                    </Stack>
                </DialogTitle>

                <DialogContent dividers>
                    <Stack spacing={2}>
                        {error && <Alert severity="error">{error}</Alert>}

                        {availableGroups.length === 0 ? (
                            <Alert severity="warning">
                                {t('caption.noGroups')}
                            </Alert>
                        ) : (
                            <FormControl size="small" fullWidth>
                                <InputLabel>{t('caption.groupsLabel')}</InputLabel>
                                <Select
                                    multiple
                                    value={selectedGroups}
                                    label={t('caption.groupsLabel')}
                                    onChange={(e) =>
                                        setSelectedGroups(
                                            typeof e.target.value === 'string'
                                                ? e.target.value.split(',')
                                                : e.target.value
                                        )
                                    }
                                    renderValue={(vals) => vals.join(', ')}
                                >
                                    {availableGroups.map((name) => (
                                        <MenuItem key={name} value={name}>
                                            <Checkbox size="small" checked={selectedGroups.includes(name)} />
                                            <ListItemText primary={name} />
                                        </MenuItem>
                                    ))}
                                </Select>
                            </FormControl>
                        )}

                        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.25}>
                            <TextField
                                autoFocus
                                size="small"
                                fullWidth
                                required
                                label={t('caption.queryLabel')}
                                placeholder={
                                    matchMode === 'regex'
                                        ? 'kdkmp_[a-z]+_baula'
                                        : 'puubunga, sonai, kdkmp_'
                                }
                                value={query}
                                onChange={(e) => setQuery(e.target.value)}
                                helperText={
                                    matchMode === 'regex'
                                        ? t('caption.modeRegex')
                                        : t('caption.queryHelper')
                                }
                            />
                            <FormControl size="small" sx={{ minWidth: 145 }}>
                                <InputLabel>{t('caption.modeLabel')}</InputLabel>
                                <Select
                                    label={t('caption.modeLabel')}
                                    value={matchMode}
                                    onChange={(e) => setMatchMode(e.target.value as 'any' | 'all' | 'regex')}
                                >
                                    <MenuItem value="any">{t('caption.modeAny')}</MenuItem>
                                    <MenuItem value="all">{t('caption.modeAll')}</MenuItem>
                                    <MenuItem value="regex">Regex</MenuItem>
                                </Select>
                            </FormControl>
                        </Stack>

                        <Box>
                            <Typography variant="caption" fontWeight={700} color="text.secondary" display="block" sx={{ mb: 0.75 }}>
                                {t('caption.dateRange')}
                            </Typography>
                            <DateRangePresetBar
                                dateFrom={dateFrom}
                                dateTo={dateTo}
                                onChange={({ dateFrom: f, dateTo: dt }) => {
                                    setDateFrom(f);
                                    setDateTo(dt);
                                }}
                            />
                        </Box>

                        <FormControlLabel
                            control={
                                <Checkbox
                                    size="small"
                                    checked={includeCompanions}
                                    onChange={(e) => setIncludeCompanions(e.target.checked)}
                                />
                            }
                            label={
                                <Box>
                                    <Typography variant="body2" fontWeight={600}>
                                        {t('caption.companionsLabel')}
                                    </Typography>
                                    <Typography variant="caption" color="text.secondary">
                                        {t('caption.companionsHelper')}
                                    </Typography>
                                </Box>
                            }
                            sx={{ alignItems: 'flex-start', m: 0 }}
                        />
                    </Stack>
                </DialogContent>

                <DialogActions sx={{ px: 2.5, py: 1.5 }}>
                    <Button onClick={onClose} color="inherit" disabled={busy}>
                        {t('common.cancel')}
                    </Button>
                    <Button
                        type="submit"
                        variant="contained"
                        disabled={busy || availableGroups.length === 0}
                        startIcon={
                            busy ? (
                                <CircularProgress size={15} color="inherit" />
                            ) : (
                                <SearchOutlinedIcon fontSize="small" />
                            )
                        }
                    >
                        {busy ? t('caption.starting') : t('caption.start')}
                    </Button>
                </DialogActions>
            </form>
        </Dialog>
    );
}
