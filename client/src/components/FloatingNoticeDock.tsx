import { useEffect, useRef, useState } from 'react';
import {
    alpha,
    Box,
    Button,
    IconButton,
    LinearProgress,
    Paper,
    Stack,
    Tooltip,
    Typography,
} from '@mui/material';
import KeyboardArrowDownIcon from '@mui/icons-material/KeyboardArrowDown';
import QrCodeScannerIcon from '@mui/icons-material/QrCodeScanner';
import RemoveRoundedIcon from '@mui/icons-material/RemoveRounded';
import WarningAmberRoundedIcon from '@mui/icons-material/WarningAmberRounded';
import { useI18n } from '../i18n/I18nContext';
import { MONO_FONT } from '../theme';
import type { WatcherSnapshot } from '../types';
import { deriveWatcherProgressDisplay } from '../utils/statusBadges';
import type { NavSection } from './SidebarNav';

interface FloatingNoticeDockProps {
    snapshot: WatcherSnapshot | null;
    isBackendStale: boolean;
    activeSection: NavSection;
    onGoToDashboard: () => void;
    onOpenGroupPicker: () => void;
}

export function FloatingNoticeDock({
    snapshot,
    isBackendStale,
    activeSection,
    onGoToDashboard,
    onOpenGroupPicker,
}: FloatingNoticeDockProps) {
    const { t } = useI18n();
    const [minimized, setMinimized] = useState(false);

    const qrDataUrl = snapshot?.runtime.qrDataUrl || null;
    const state = snapshot?.runtime.state || 'Idle';
    const progressDisplay = deriveWatcherProgressDisplay(snapshot);

    const showQr = Boolean(snapshot && activeSection !== 'dashboard' && qrDataUrl);
    const showLive = Boolean(snapshot && activeSection !== 'dashboard' && progressDisplay.active && !qrDataUrl);
    const showStale = Boolean(isBackendStale);

    const warningCount = (showQr ? 1 : 0) + (showStale ? 1 : 0);
    const warningSig = `${showQr ? 'qr' : ''}|${showStale ? 'stale' : ''}`;
    const prevWarningSigRef = useRef(warningSig);

    // Re-expand automatically only if a new warning or QR notice arrives while minimized
    useEffect(() => {
        const prev = prevWarningSigRef.current;
        if (warningSig && warningSig !== prev && warningSig.length > prev.length) {
            setMinimized(false);
        }
        prevWarningSigRef.current = warningSig;
    }, [warningSig]);

    if (!showLive && !showQr && !showStale) {
        return null;
    }

    const dotColor =
        progressDisplay.color === 'success'
            ? 'success.main'
            : progressDisplay.color === 'warning'
              ? 'warning.main'
              : progressDisplay.color === 'error'
                ? 'error.main'
                : progressDisplay.color === 'info'
                  ? 'info.main'
                  : 'text.disabled';

    // Collapsed compact floating pill at top-right
    if (minimized) {
        return (
            <Box
                sx={(theme) => ({
                    position: 'fixed',
                    top: 72,
                    right: 16,
                    zIndex: theme.zIndex.snackbar,
                })}
            >
                <Tooltip title={t('notice.expand')} arrow placement="left">
                    <Paper
                        elevation={4}
                        role="button"
                        tabIndex={0}
                        onClick={() => setMinimized(false)}
                        onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                setMinimized(false);
                            }
                        }}
                        sx={(theme) => ({
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 0.85,
                            px: 1.25,
                            py: 0.55,
                            borderRadius: 999,
                            cursor: 'pointer',
                            userSelect: 'none',
                            border: 1,
                            borderColor:
                                warningCount > 0
                                    ? alpha(theme.palette.warning.main, 0.55)
                                    : theme.palette.divider,
                            bgcolor: alpha(
                                theme.palette.background.paper,
                                theme.palette.mode === 'dark' ? 0.92 : 0.96
                            ),
                            backdropFilter: 'blur(10px)',
                            transition: 'transform 120ms ease, box-shadow 120ms ease',
                            '&:hover': {
                                transform: 'translateY(-1px)',
                                boxShadow: theme.shadows[6],
                            },
                        })}
                    >
                        {showLive && (
                            <Stack direction="row" spacing={0.65} alignItems="center" sx={{ minWidth: 0 }}>
                                <Box
                                    sx={{
                                        width: 8,
                                        height: 8,
                                        borderRadius: '50%',
                                        bgcolor: dotColor,
                                        flexShrink: 0,
                                    }}
                                />
                                <Typography
                                    variant="caption"
                                    fontWeight={600}
                                    noWrap
                                    sx={{ maxWidth: 165, fontSize: '0.73rem' }}
                                >
                                    {progressDisplay.label}
                                </Typography>
                            </Stack>
                        )}

                        {warningCount > 0 && (
                            <Stack
                                direction="row"
                                spacing={0.35}
                                alignItems="center"
                                sx={(theme) => ({
                                    px: 0.7,
                                    py: 0.1,
                                    borderRadius: 999,
                                    bgcolor: alpha(theme.palette.warning.main, 0.16),
                                    color:
                                        theme.palette.mode === 'dark'
                                            ? theme.palette.warning.light
                                            : theme.palette.warning.dark,
                                })}
                            >
                                <WarningAmberRoundedIcon sx={{ fontSize: '0.88rem' }} />
                                <Typography
                                    variant="caption"
                                    fontWeight={700}
                                    sx={{ fontFamily: MONO_FONT, fontSize: '0.68rem', lineHeight: 1.2 }}
                                >
                                    {showQr ? 'QR' : warningCount}
                                </Typography>
                            </Stack>
                        )}

                        <KeyboardArrowDownIcon sx={{ fontSize: '1rem', color: 'text.secondary' }} />
                    </Paper>
                </Tooltip>
            </Box>
        );
    }

    // Expanded floating toast card at top-right (0px layout footprint)
    return (
        <Box
            sx={(theme) => ({
                position: 'fixed',
                top: 72,
                right: 16,
                zIndex: theme.zIndex.snackbar,
                width: { xs: 'calc(100vw - 32px)', sm: 360 },
                maxWidth: 360,
            })}
        >
            <Paper
                elevation={6}
                sx={(theme) => ({
                    borderRadius: 2.25,
                    border: 1,
                    borderColor:
                        state === 'Error'
                            ? alpha(theme.palette.error.main, 0.55)
                            : warningCount > 0
                              ? alpha(theme.palette.warning.main, 0.45)
                              : theme.palette.divider,
                    bgcolor: alpha(
                        theme.palette.background.paper,
                        theme.palette.mode === 'dark' ? 0.94 : 0.98
                    ),
                    backdropFilter: 'blur(12px)',
                    overflow: 'hidden',
                })}
            >
                {/* Compact Header + Single Minimize Button */}
                <Stack
                    direction="row"
                    alignItems="center"
                    justifyContent="space-between"
                    sx={(theme) => ({
                        px: 1.5,
                        py: 0.65,
                        borderBottom: 1,
                        borderColor: theme.palette.divider,
                        bgcolor:
                            theme.palette.mode === 'dark'
                                ? alpha(theme.palette.common.white, 0.03)
                                : theme.palette.grey[50],
                    })}
                >
                    <Stack direction="row" spacing={0.75} alignItems="center">
                        <Box
                            sx={{
                                width: 7,
                                height: 7,
                                borderRadius: '50%',
                                bgcolor: warningCount > 0 && !showLive ? 'warning.main' : dotColor,
                            }}
                        />
                        <Typography
                            variant="caption"
                            fontWeight={700}
                            color="text.secondary"
                            sx={{ fontSize: '0.72rem', letterSpacing: 0.2 }}
                        >
                            {t('notice.title')}
                        </Typography>
                    </Stack>

                    <Tooltip title={t('notice.minimize')} arrow>
                        <IconButton
                            size="small"
                            onClick={() => setMinimized(true)}
                            aria-label={t('notice.minimize')}
                            sx={{ p: 0.3, borderRadius: 1 }}
                        >
                            <RemoveRoundedIcon sx={{ fontSize: '1rem' }} />
                        </IconButton>
                    </Tooltip>
                </Stack>

                <Stack spacing={1} sx={{ p: 1.35 }}>
                    {/* 1. Live Watcher / Download / Validation Progress */}
                    {showLive && (
                        <Stack spacing={0.65}>
                            <Stack direction="row" spacing={0.85} alignItems="center" justifyContent="space-between">
                                <Stack direction="row" spacing={0.75} alignItems="center" sx={{ minWidth: 0 }}>
                                    <Box
                                        sx={{
                                            width: 8,
                                            height: 8,
                                            borderRadius: '50%',
                                            bgcolor: dotColor,
                                            flexShrink: 0,
                                        }}
                                    />
                                    <Typography
                                        variant="body2"
                                        fontWeight={600}
                                        noWrap
                                        title={progressDisplay.label}
                                        sx={{ fontSize: '0.78rem' }}
                                    >
                                        {progressDisplay.label}
                                    </Typography>
                                </Stack>
                                {state === 'Selecting Groups' ? (
                                    <Button
                                        size="small"
                                        variant="contained"
                                        onClick={onOpenGroupPicker}
                                        sx={{ py: 0.15, px: 1, fontSize: '0.7rem', flexShrink: 0 }}
                                    >
                                        {t('banner.pickGroupsNow')}
                                    </Button>
                                ) : (
                                    <Button
                                        size="small"
                                        variant="text"
                                        onClick={onGoToDashboard}
                                        sx={{ py: 0, px: 0.6, minWidth: 0, fontSize: '0.71rem', flexShrink: 0 }}
                                    >
                                        {t('banner.viewDashboard')}
                                    </Button>
                                )}
                            </Stack>

                            {progressDisplay.showBar && (
                                <LinearProgress
                                    variant={progressDisplay.indeterminate ? 'indeterminate' : 'determinate'}
                                    value={Math.max(0, Math.min(100, progressDisplay.percent))}
                                    sx={{ height: 4, borderRadius: 999 }}
                                />
                            )}
                        </Stack>
                    )}

                    {/* 2. QR Ready Notice */}
                    {showQr && (
                        <Stack
                            direction="row"
                            spacing={1}
                            alignItems="center"
                            justifyContent="space-between"
                            sx={(theme) => ({
                                p: 1,
                                borderRadius: 1.5,
                                bgcolor: alpha(theme.palette.warning.main, theme.palette.mode === 'dark' ? 0.16 : 0.1),
                                border: 1,
                                borderColor: alpha(theme.palette.warning.main, 0.35),
                            })}
                        >
                            <Stack direction="row" spacing={0.75} alignItems="center" sx={{ minWidth: 0 }}>
                                <QrCodeScannerIcon color="warning" sx={{ fontSize: '1.1rem', flexShrink: 0 }} />
                                <Typography variant="caption" fontWeight={700} sx={{ fontSize: '0.75rem' }}>
                                    {t('banner.qrReady')}
                                </Typography>
                            </Stack>
                            <Button
                                size="small"
                                variant="outlined"
                                color="warning"
                                onClick={onGoToDashboard}
                                sx={{ py: 0.15, px: 0.85, fontSize: '0.7rem', flexShrink: 0 }}
                            >
                                {t('banner.viewDashboard')}
                            </Button>
                        </Stack>
                    )}

                    {/* 3. Stale Backend Restart Warning */}
                    {showStale && (
                        <Stack
                            direction="row"
                            spacing={0.85}
                            alignItems="flex-start"
                            sx={(theme) => ({
                                p: 1,
                                borderRadius: 1.5,
                                bgcolor: alpha(theme.palette.warning.main, theme.palette.mode === 'dark' ? 0.14 : 0.1),
                                border: 1,
                                borderColor: alpha(theme.palette.warning.main, 0.35),
                            })}
                        >
                            <WarningAmberRoundedIcon
                                color="warning"
                                sx={{ fontSize: '1.05rem', mt: 0.15, flexShrink: 0 }}
                            />
                            <Typography variant="caption" sx={{ fontSize: '0.73rem', lineHeight: 1.4 }}>
                                <strong>{t('banner.staleTitle')}</strong> {t('banner.staleBody')}
                            </Typography>
                        </Stack>
                    )}
                </Stack>
            </Paper>
        </Box>
    );
}
