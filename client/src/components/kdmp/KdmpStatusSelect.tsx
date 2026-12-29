import { useState } from 'react';
import {
    alpha,
    Box,
    CircularProgress,
    Menu,
    MenuItem,
    Stack,
    Typography,
    useTheme,
} from '@mui/material';
import CheckIcon from '@mui/icons-material/Check';
import KeyboardArrowDownIcon from '@mui/icons-material/KeyboardArrowDown';
import type { KdmpStatus } from '../../types';

const STATUS_OPTIONS: KdmpStatus[] = ['Waiting', 'Pending', 'Done'];

interface KdmpStatusSelectProps {
    value: KdmpStatus;
    disabled?: boolean;
    onChange: (next: KdmpStatus) => void;
}

export function KdmpStatusSelect({ value, disabled = false, onChange }: KdmpStatusSelectProps) {
    const theme = useTheme();
    const isDark = theme.palette.mode === 'dark';
    const [anchorEl, setAnchorEl] = useState<HTMLElement | null>(null);
    const open = Boolean(anchorEl);

    const getPalette = (status: KdmpStatus) => {
        if (status === 'Done') {
            return {
                dot: theme.palette.success.main,
                fg: isDark ? theme.palette.success.light : theme.palette.success.dark,
                bg: alpha(theme.palette.success.main, isDark ? 0.2 : 0.12),
                bgHover: alpha(theme.palette.success.main, isDark ? 0.3 : 0.2),
                border: alpha(theme.palette.success.main, isDark ? 0.4 : 0.28),
            };
        }
        if (status === 'Pending') {
            return {
                dot: theme.palette.warning.main,
                fg: isDark ? theme.palette.warning.light : theme.palette.warning.dark,
                bg: alpha(theme.palette.warning.main, isDark ? 0.22 : 0.14),
                bgHover: alpha(theme.palette.warning.main, isDark ? 0.32 : 0.22),
                border: alpha(theme.palette.warning.main, isDark ? 0.45 : 0.32),
            };
        }
        return {
            dot: theme.palette.text.secondary,
            fg: theme.palette.text.secondary,
            bg: alpha(theme.palette.text.primary, isDark ? 0.1 : 0.06),
            bgHover: alpha(theme.palette.text.primary, isDark ? 0.16 : 0.11),
            border: alpha(theme.palette.text.primary, isDark ? 0.2 : 0.14),
        };
    };

    const current = getPalette(value);

    return (
        <Box onClick={(e) => e.stopPropagation()} sx={{ display: 'inline-flex' }}>
            <Box
                component="button"
                type="button"
                disabled={disabled}
                aria-haspopup="listbox"
                aria-expanded={open}
                onClick={(e) => {
                    e.stopPropagation();
                    setAnchorEl(e.currentTarget);
                }}
                sx={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 0.65,
                    pl: 1.05,
                    pr: 0.65,
                    py: 0.35,
                    height: 26,
                    borderRadius: 999,
                    border: '1px solid',
                    borderColor: current.border,
                    bgcolor: current.bg,
                    color: current.fg,
                    cursor: disabled ? 'default' : 'pointer',
                    fontFamily: 'inherit',
                    fontSize: '0.75rem',
                    fontWeight: 700,
                    lineHeight: 1,
                    whiteSpace: 'nowrap',
                    transition: 'background-color 140ms ease, border-color 140ms ease, transform 100ms ease',
                    '&:hover': disabled
                        ? undefined
                        : {
                              bgcolor: current.bgHover,
                          },
                    '&:focus-visible': {
                        outline: `2px solid ${alpha(current.dot, 0.55)}`,
                        outlineOffset: 1,
                    },
                    '&:disabled': {
                        opacity: 0.72,
                    },
                }}
            >
                <Box
                    sx={{
                        width: 7,
                        height: 7,
                        borderRadius: '50%',
                        bgcolor: current.dot,
                        flexShrink: 0,
                    }}
                />
                <span>{value}</span>
                {disabled ? (
                    <CircularProgress size={11} thickness={5} sx={{ color: current.fg, ml: 0.15 }} />
                ) : (
                    <KeyboardArrowDownIcon
                        sx={{
                            fontSize: '0.98rem',
                            color: current.fg,
                            opacity: 0.85,
                            ml: -0.2,
                            transition: 'transform 160ms ease',
                            transform: open ? 'rotate(180deg)' : 'rotate(0deg)',
                        }}
                    />
                )}
            </Box>

            <Menu
                anchorEl={anchorEl}
                open={open}
                onClose={() => setAnchorEl(null)}
                onClick={(e) => e.stopPropagation()}
                anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }}
                transformOrigin={{ vertical: 'top', horizontal: 'left' }}
                slotProps={{
                    paper: {
                        elevation: 6,
                        sx: {
                            mt: 0.6,
                            minWidth: 146,
                            p: 0.5,
                            borderRadius: 2,
                            border: 1,
                            borderColor: 'divider',
                        },
                    },
                }}
            >
                {STATUS_OPTIONS.map((opt) => {
                    const p = getPalette(opt);
                    const active = opt === value;
                    return (
                        <MenuItem
                            key={opt}
                            selected={active}
                            onClick={(e) => {
                                e.stopPropagation();
                                setAnchorEl(null);
                                if (opt !== value) onChange(opt);
                            }}
                            sx={{
                                borderRadius: 1.5,
                                px: 0.85,
                                py: 0.6,
                                mb: 0.25,
                                '&:last-of-type': { mb: 0 },
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'space-between',
                                gap: 1,
                            }}
                        >
                            <Stack
                                direction="row"
                                spacing={0.65}
                                alignItems="center"
                                sx={{
                                    px: 0.9,
                                    py: 0.3,
                                    borderRadius: 999,
                                    bgcolor: p.bg,
                                    color: p.fg,
                                    border: '1px solid',
                                    borderColor: p.border,
                                }}
                            >
                                <Box
                                    sx={{
                                        width: 6.5,
                                        height: 6.5,
                                        borderRadius: '50%',
                                        bgcolor: p.dot,
                                        flexShrink: 0,
                                    }}
                                />
                                <Typography variant="caption" fontWeight={700} sx={{ lineHeight: 1.1 }}>
                                    {opt}
                                </Typography>
                            </Stack>
                            {active && <CheckIcon sx={{ fontSize: '0.95rem', color: p.fg }} />}
                        </MenuItem>
                    );
                })}
            </Menu>
        </Box>
    );
}
