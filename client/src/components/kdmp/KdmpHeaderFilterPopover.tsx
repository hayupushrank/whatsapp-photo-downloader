import { useEffect, useState } from 'react';
import {
    Box,
    Button,
    Divider,
    MenuItem,
    Popover,
    Stack,
    TextField,
    Typography,
} from '@mui/material';
import ArrowDownwardIcon from '@mui/icons-material/ArrowDownward';
import ArrowUpwardIcon from '@mui/icons-material/ArrowUpward';
import FilterAltOffOutlinedIcon from '@mui/icons-material/FilterAltOffOutlined';
import { useI18n } from '../../i18n/I18nContext';

export interface KdmpHeaderFilterOption {
    value: string;
    label: string;
}

interface KdmpHeaderFilterPopoverProps {
    anchorEl: HTMLElement | null;
    title: string;
    mode: 'text' | 'select' | 'none';
    value: string;
    options?: KdmpHeaderFilterOption[];
    sortActive: 'asc' | 'desc' | null;
    onClose: () => void;
    onApplyValue: (val: string) => void;
    onSort: (dir: 'asc' | 'desc' | null) => void;
}

export function KdmpHeaderFilterPopover({
    anchorEl,
    title,
    mode,
    value,
    options = [],
    sortActive,
    onClose,
    onApplyValue,
    onSort,
}: KdmpHeaderFilterPopoverProps) {
    const { lang } = useI18n();
    const isId = lang === 'id';
    const [draft, setDraft] = useState(value);

    useEffect(() => {
        if (anchorEl) setDraft(value);
    }, [anchorEl, value]);

    return (
        <Popover
            open={Boolean(anchorEl)}
            anchorEl={anchorEl}
            onClose={onClose}
            anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }}
            transformOrigin={{ vertical: 'top', horizontal: 'left' }}
            slotProps={{ paper: { sx: { mt: 0.5, width: 230, borderRadius: 2, p: 1.25, boxShadow: 6 } } }}
        >
            <Stack spacing={1}>
                <Typography variant="caption" fontWeight={700} color="text.secondary" sx={{ letterSpacing: '0.04em' }}>
                    {title}
                </Typography>

                <Stack direction="row" spacing={0.5}>
                    <Button
                        fullWidth
                        size="small"
                        variant={sortActive === 'asc' ? 'contained' : 'outlined'}
                        startIcon={<ArrowUpwardIcon sx={{ fontSize: '0.9rem' }} />}
                        onClick={() => {
                            onSort(sortActive === 'asc' ? null : 'asc');
                            onClose();
                        }}
                        sx={{ fontSize: '0.72rem', py: 0.35 }}
                    >
                        {isId ? 'A → Z' : 'Asc'}
                    </Button>
                    <Button
                        fullWidth
                        size="small"
                        variant={sortActive === 'desc' ? 'contained' : 'outlined'}
                        startIcon={<ArrowDownwardIcon sx={{ fontSize: '0.9rem' }} />}
                        onClick={() => {
                            onSort(sortActive === 'desc' ? null : 'desc');
                            onClose();
                        }}
                        sx={{ fontSize: '0.72rem', py: 0.35 }}
                    >
                        {isId ? 'Z → A' : 'Desc'}
                    </Button>
                </Stack>

                {mode !== 'none' && <Divider />}

                {mode === 'text' && (
                    <TextField
                        autoFocus
                        size="small"
                        fullWidth
                        placeholder={isId ? `Filter ${title}…` : `Filter ${title}…`}
                        value={draft}
                        onChange={(e) => setDraft(e.target.value)}
                        onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                                e.preventDefault();
                                onApplyValue(draft.trim());
                                onClose();
                            }
                        }}
                    />
                )}

                {mode === 'select' && (
                    <Box>
                        {options.map((opt) => (
                            <MenuItem
                                key={opt.value}
                                selected={draft === opt.value}
                                onClick={() => {
                                    onApplyValue(opt.value);
                                    onClose();
                                }}
                                sx={{ borderRadius: 1, py: 0.55, fontSize: '0.82rem' }}
                            >
                                {opt.label}
                            </MenuItem>
                        ))}
                    </Box>
                )}

                {mode === 'text' && (
                    <Stack direction="row" spacing={0.75} justifyContent="space-between">
                        <Button
                            size="small"
                            color="inherit"
                            startIcon={<FilterAltOffOutlinedIcon sx={{ fontSize: '0.95rem' }} />}
                            onClick={() => {
                                setDraft('');
                                onApplyValue('');
                                onClose();
                            }}
                            sx={{ fontSize: '0.72rem' }}
                        >
                            {isId ? 'Hapus' : 'Clear'}
                        </Button>
                        <Button
                            size="small"
                            variant="contained"
                            onClick={() => {
                                onApplyValue(draft.trim());
                                onClose();
                            }}
                            sx={{ fontSize: '0.72rem' }}
                        >
                            {isId ? 'Terapkan' : 'Apply'}
                        </Button>
                    </Stack>
                )}
            </Stack>
        </Popover>
    );
}
