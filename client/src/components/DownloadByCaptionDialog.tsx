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
    const { lang } = useI18n();
    const isId = lang === 'id';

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
            setError(isId ? 'Pilih minimal 1 grup WhatsApp.' : 'Select at least one WhatsApp group.');
            return;
        }
        if (!query.trim()) {
            setError(
                isId
                    ? 'Masukkan kata kunci caption (misal: puubunga, sonai).'
                    : 'Enter at least one caption keyword (e.g. puubunga, sonai).'
            );
            return;
        }
        if (isDateRangeInvalid(dateFrom, dateTo)) {
            setError(isId ? 'Tanggal mulai harus sebelum tanggal akhir.' : 'Start Date must be on or before End Date.');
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
            setError(err instanceof Error ? err.message : 'Failed to start caption download.');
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
                                    {isId ? 'Unduh Foto Berdasarkan Caption' : 'Download Photos by Caption'}
                                </Typography>
                                <Typography variant="caption" color="text.secondary">
                                    {isId
                                        ? 'Pencarian sekali jalan — tidak mengubah pengaturan tersimpan atau monitoring rutin.'
                                        : 'One-off scan — does not change saved settings or live monitoring.'}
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
                                {isId
                                    ? 'Belum ada grup WhatsApp yang dikonfigurasi. Klik Mulai terlebih dahulu untuk memilih grup.'
                                    : 'No WhatsApp groups configured yet. Start the watcher once or add groups in Settings first.'}
                            </Alert>
                        ) : (
                            <FormControl size="small" fullWidth>
                                <InputLabel>{isId ? 'Grup WhatsApp' : 'WhatsApp Group(s)'}</InputLabel>
                                <Select
                                    multiple
                                    value={selectedGroups}
                                    label={isId ? 'Grup WhatsApp' : 'WhatsApp Group(s)'}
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
                                label={isId ? 'Kata Kunci Caption' : 'Caption Keyword(s)'}
                                placeholder={
                                    matchMode === 'regex'
                                        ? 'kdkmp_[a-z]+_baula'
                                        : 'puubunga, sonai, kdkmp_'
                                }
                                value={query}
                                onChange={(e) => setQuery(e.target.value)}
                                helperText={
                                    matchMode === 'regex'
                                        ? isId
                                            ? 'Ekspresi reguler (tidak peka huruf besar/kecil).'
                                            : 'Case-insensitive regex pattern.'
                                        : isId
                                          ? 'Pisahkan beberapa kata kunci dengan koma.'
                                          : 'Separate multiple keywords with commas.'
                                }
                            />
                            <FormControl size="small" sx={{ minWidth: 145 }}>
                                <InputLabel>{isId ? 'Mode Cocok' : 'Match Mode'}</InputLabel>
                                <Select
                                    label={isId ? 'Mode Cocok' : 'Match Mode'}
                                    value={matchMode}
                                    onChange={(e) => setMatchMode(e.target.value as 'any' | 'all' | 'regex')}
                                >
                                    <MenuItem value="any">{isId ? 'Salah satu (Any)' : 'Any keyword'}</MenuItem>
                                    <MenuItem value="all">{isId ? 'Semua (All)' : 'All keywords'}</MenuItem>
                                    <MenuItem value="regex">Regex</MenuItem>
                                </Select>
                            </FormControl>
                        </Stack>

                        <Box>
                            <Typography variant="caption" fontWeight={700} color="text.secondary" display="block" sx={{ mb: 0.75 }}>
                                {isId ? 'Rentang Tanggal (Opsional)' : 'Date Range (Optional)'}
                            </Typography>
                            <DateRangePresetBar
                                dateFrom={dateFrom}
                                dateTo={dateTo}
                                onChange={({ dateFrom: f, dateTo: t }) => {
                                    setDateFrom(f);
                                    setDateTo(t);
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
                                        {isId
                                            ? 'Sertakan foto pasangan tanpa caption (album / kirim beruntun)'
                                            : 'Include uncaptioned companion photos (album / same-sender burst)'}
                                    </Typography>
                                    <Typography variant="caption" color="text.secondary">
                                        {isId
                                            ? 'Mencegah foto POD yang tidak memiliki caption sendiri ikut terlewat.'
                                            : 'Keeps companion POD photos sent in the same burst as a matching caption.'}
                                    </Typography>
                                </Box>
                            }
                            sx={{ alignItems: 'flex-start', m: 0 }}
                        />
                    </Stack>
                </DialogContent>

                <DialogActions sx={{ px: 2.5, py: 1.5 }}>
                    <Button onClick={onClose} color="inherit" disabled={busy}>
                        {isId ? 'Batal' : 'Cancel'}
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
                        {busy
                            ? isId
                                ? 'Memulai…'
                                : 'Starting…'
                            : isId
                              ? 'Cari & Unduh'
                              : 'Search & Download'}
                    </Button>
                </DialogActions>
            </form>
        </Dialog>
    );
}
