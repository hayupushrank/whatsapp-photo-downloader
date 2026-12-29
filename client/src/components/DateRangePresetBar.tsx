import { useMemo } from 'react';
import {
    Box,
    Button,
    Chip,
    Stack,
    TextField,
    Typography,
} from '@mui/material';
import CalendarMonthOutlinedIcon from '@mui/icons-material/CalendarMonthOutlined';
import CloseIcon from '@mui/icons-material/Close';
import { useI18n } from '../i18n/I18nContext';

type DatePresetId = 'all' | 'today' | '7d' | '30d' | 'custom';

function toLocalYmd(date: Date): string {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
}

function getPresetBounds(preset: 'all' | 'today' | '7d' | '30d'): { dateFrom: string; dateTo: string } {
    if (preset === 'all') return { dateFrom: '', dateTo: '' };
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12, 0, 0, 0);
    const to = toLocalYmd(today);
    if (preset === 'today') return { dateFrom: to, dateTo: to };
    const start = new Date(today);
    start.setDate(start.getDate() - (preset === '7d' ? 6 : 29));
    return { dateFrom: toLocalYmd(start), dateTo: to };
}

export function formatDisplayDateRange(dateFrom?: string, dateTo?: string, allLabel = 'All dates'): string {
    const from = String(dateFrom || '').trim();
    const to = String(dateTo || '').trim();
    if (!from && !to) return allLabel;
    if (from && to) return `${from} → ${to}`;
    if (from) return `≥ ${from}`;
    return `≤ ${to}`;
}

export function isDateRangeInvalid(dateFrom?: string, dateTo?: string): boolean {
    const from = String(dateFrom || '').trim();
    const to = String(dateTo || '').trim();
    return Boolean(from && to && from > to);
}

interface DateRangePresetBarProps {
    dateFrom: string;
    dateTo: string;
    onChange: (next: { dateFrom: string; dateTo: string }) => void;
    compact?: boolean;
    label?: string;
    helperText?: string;
}

export function DateRangePresetBar({
    dateFrom,
    dateTo,
    onChange,
    compact = false,
    label,
    helperText,
}: DateRangePresetBarProps) {
    const { t } = useI18n();
    const normFrom = String(dateFrom || '').trim();
    const normTo = String(dateTo || '').trim();
    const invalidOrder = isDateRangeInvalid(normFrom, normTo);

    const activePreset = useMemo<DatePresetId>(() => {
        if (!normFrom && !normTo) return 'all';
        const todayBounds = getPresetBounds('today');
        if (normFrom === todayBounds.dateFrom && normTo === todayBounds.dateTo) return 'today';
        const weekBounds = getPresetBounds('7d');
        if (normFrom === weekBounds.dateFrom && normTo === weekBounds.dateTo) return '7d';
        const monthBounds = getPresetBounds('30d');
        if (normFrom === monthBounds.dateFrom && normTo === monthBounds.dateTo) return '30d';
        return 'custom';
    }, [normFrom, normTo]);

    const presets: Array<{ id: 'all' | 'today' | '7d' | '30d'; label: string }> = [
        { id: 'all', label: t('dateRange.preset.all') },
        { id: 'today', label: t('dateRange.preset.today') },
        { id: '7d', label: t('dateRange.preset.7d') },
        { id: '30d', label: t('dateRange.preset.30d') },
    ];

    return (
        <Stack spacing={compact ? 0.85 : 1.15}>
            <Stack
                direction="row"
                alignItems="center"
                justifyContent="space-between"
                spacing={1}
                flexWrap="wrap"
                useFlexGap
            >
                <Stack direction="row" spacing={0.75} alignItems="center">
                    <CalendarMonthOutlinedIcon
                        fontSize={compact ? 'small' : 'small'}
                        color={normFrom || normTo ? 'primary' : 'action'}
                    />
                    <Typography
                        variant={compact ? 'caption' : 'subtitle2'}
                        fontWeight={700}
                        color="text.primary"
                    >
                        {label || t('dateRange.title')}
                    </Typography>
                </Stack>

                <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap>
                    {presets.map((p) => {
                        const selected = activePreset === p.id;
                        return (
                            <Chip
                                key={p.id}
                                size="small"
                                clickable
                                label={p.label}
                                color={selected ? 'primary' : 'default'}
                                variant={selected ? 'filled' : 'outlined'}
                                onClick={() => onChange(getPresetBounds(p.id))}
                                sx={{
                                    height: compact ? 22 : 25,
                                    fontSize: compact ? '0.68rem' : '0.73rem',
                                    fontWeight: selected ? 700 : 500,
                                }}
                            />
                        );
                    })}
                    {activePreset === 'custom' && (
                        <Chip
                            size="small"
                            label={t('dateRange.preset.custom')}
                            color="primary"
                            variant="filled"
                            sx={{
                                height: compact ? 22 : 25,
                                fontSize: compact ? '0.68rem' : '0.73rem',
                                fontWeight: 700,
                            }}
                        />
                    )}
                </Stack>
            </Stack>

            {helperText && (
                <Typography variant="caption" color="text.secondary" sx={{ mt: -0.35 }}>
                    {helperText}
                </Typography>
            )}

            <Stack
                direction={{ xs: 'column', sm: 'row' }}
                spacing={1}
                alignItems={{ xs: 'stretch', sm: 'center' }}
            >
                <TextField
                    type="date"
                    size="small"
                    label={t('dateRange.from')}
                    value={normFrom}
                    error={invalidOrder}
                    onChange={(e) => onChange({ dateFrom: e.target.value, dateTo: normTo })}
                    slotProps={{ inputLabel: { shrink: true } }}
                    sx={{ flex: 1, minWidth: 145 }}
                />
                <Box
                    component="span"
                    sx={{
                        display: { xs: 'none', sm: 'inline' },
                        color: 'text.secondary',
                        fontSize: '0.85rem',
                    }}
                >
                    →
                </Box>
                <TextField
                    type="date"
                    size="small"
                    label={t('dateRange.to')}
                    value={normTo}
                    error={invalidOrder}
                    onChange={(e) => onChange({ dateFrom: normFrom, dateTo: e.target.value })}
                    slotProps={{ inputLabel: { shrink: true } }}
                    sx={{ flex: 1, minWidth: 145 }}
                />
                {(normFrom || normTo) && (
                    <Button
                        size="small"
                        color="inherit"
                        startIcon={<CloseIcon fontSize="small" />}
                        onClick={() => onChange({ dateFrom: '', dateTo: '' })}
                        sx={{ whiteSpace: 'nowrap', flexShrink: 0, height: 36 }}
                    >
                        {t('dateRange.clear')}
                    </Button>
                )}
            </Stack>

            {invalidOrder && (
                <Typography variant="caption" color="error.main" fontWeight={600}>
                    {t('dateRange.invalidOrder')}
                </Typography>
            )}
        </Stack>
    );
}
