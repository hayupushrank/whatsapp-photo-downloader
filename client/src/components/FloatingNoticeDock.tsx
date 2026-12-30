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
import DragIndicatorIcon from '@mui/icons-material/DragIndicator';
import KeyboardArrowDownIcon from '@mui/icons-material/KeyboardArrowDown';
import QrCodeScannerIcon from '@mui/icons-material/QrCodeScanner';
import RemoveRoundedIcon from '@mui/icons-material/RemoveRounded';
import SystemUpdateAltIcon from '@mui/icons-material/SystemUpdateAlt';
import WarningAmberRoundedIcon from '@mui/icons-material/WarningAmberRounded';
import { useI18n } from '../i18n/I18nContext';
import { MONO_FONT } from '../theme';
import type { UpdateCheckInfo, WatcherSnapshot } from '../types';
import {
    deriveValidationProgressDisplay,
    deriveWatcherDownloadDisplay,
} from '../utils/statusBadges';
import type { NavSection } from './SidebarNav';

interface FloatingNoticeDockProps {
    snapshot: WatcherSnapshot | null;
    isBackendStale: boolean;
    activeSection: NavSection;
    updateInfo?: UpdateCheckInfo | null;
    installingUpdate?: boolean;
    onInstallUpdate?: () => void;
    onDismissUpdate?: () => void;
    onStopValidation?: () => void;
    onGoToDashboard: () => void;
    onOpenGroupPicker: () => void;
}

const NOTICE_POS_KEY = 'wa-drive-batcher-notice-pos';
const DEFAULT_TOP = 72;
const DEFAULT_RIGHT = 16;

interface FloatingPos {
    x: number;
    y: number;
}

function readSavedPos(): FloatingPos | null {
    try {
        const raw = window.localStorage.getItem(NOTICE_POS_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw) as Partial<FloatingPos>;
        if (typeof parsed.x === 'number' && typeof parsed.y === 'number' && Number.isFinite(parsed.x) && Number.isFinite(parsed.y)) {
            return { x: parsed.x, y: parsed.y };
        }
    } catch {
        // Ignore
    }
    return null;
}

function clampPos(pos: FloatingPos, el: HTMLElement | null): FloatingPos {
    const w = el ? el.offsetWidth : 340;
    const h = el ? el.offsetHeight : 88;
    const maxX = Math.max(8, window.innerWidth - w - 8);
    const maxY = Math.max(8, window.innerHeight - h - 8);
    return {
        x: Math.max(8, Math.min(maxX, Math.round(pos.x))),
        y: Math.max(8, Math.min(maxY, Math.round(pos.y))),
    };
}

export function FloatingNoticeDock({
    snapshot,
    isBackendStale,
    activeSection,
    updateInfo = null,
    installingUpdate = false,
    onInstallUpdate,
    onDismissUpdate,
    onStopValidation,
    onGoToDashboard,
    onOpenGroupPicker,
}: FloatingNoticeDockProps) {
    const { t } = useI18n();
    const [minimized, setMinimized] = useState(false);
    const [position, setPosition] = useState<FloatingPos | null>(() => readSavedPos());
    const [dragging, setDragging] = useState(false);
    const containerRef = useRef<HTMLDivElement | null>(null);
    const dragRef = useRef<{
        pointerId: number;
        startX: number;
        startY: number;
        originX: number;
        originY: number;
        moved: boolean;
    } | null>(null);

    // Keep saved coordinates clamped when viewport resizes or content expands/collapses
    useEffect(() => {
        const syncClamp = () => {
            setPosition((prev) => {
                if (!prev) return prev;
                const clamped = clampPos(prev, containerRef.current);
                if (clamped.x === prev.x && clamped.y === prev.y) return prev;
                return clamped;
            });
        };
        syncClamp();
        window.addEventListener('resize', syncClamp);
        return () => window.removeEventListener('resize', syncClamp);
    }, [minimized]);

    const handleResetPosition = () => {
        setPosition(null);
        try {
            window.localStorage.removeItem(NOTICE_POS_KEY);
        } catch {
            // Ignore
        }
    };

    const handlePointerDown = (e: React.PointerEvent<HTMLElement>) => {
        if (e.button !== 0) return;
        const target = e.target as HTMLElement | null;
        if (target && target.closest('button, a, input')) return;
        const el = containerRef.current;
        if (!el) return;
        const rect = el.getBoundingClientRect();
        dragRef.current = {
            pointerId: e.pointerId,
            startX: e.clientX,
            startY: e.clientY,
            originX: rect.left,
            originY: rect.top,
            moved: false,
        };
        e.currentTarget.setPointerCapture(e.pointerId);
        setDragging(true);
    };

    const handlePointerMove = (e: React.PointerEvent<HTMLElement>) => {
        const drag = dragRef.current;
        if (!drag || drag.pointerId !== e.pointerId) return;
        const dx = e.clientX - drag.startX;
        const dy = e.clientY - drag.startY;
        if (Math.abs(dx) > 4 || Math.abs(dy) > 4) {
            drag.moved = true;
        }
        if (!drag.moved) return;
        const next = clampPos({ x: drag.originX + dx, y: drag.originY + dy }, containerRef.current);
        setPosition(next);
    };

    const handlePointerUp = (e: React.PointerEvent<HTMLElement>, onTapWhenNotDragged?: () => void) => {
        const drag = dragRef.current;
        if (!drag || drag.pointerId !== e.pointerId) return;
        const didMove = drag.moved;
        dragRef.current = null;
        setDragging(false);
        try {
            e.currentTarget.releasePointerCapture(e.pointerId);
        } catch {
            // Ignore
        }
        if (didMove) {
            setPosition((prev) => {
                if (prev) {
                    try {
                        window.localStorage.setItem(NOTICE_POS_KEY, JSON.stringify(prev));
                    } catch {
                        // Ignore
                    }
                }
                return prev;
            });
        } else if (onTapWhenNotDragged) {
            onTapWhenNotDragged();
        }
    };

    const floatingBoxSx = (theme: { zIndex: { snackbar: number } }, extra?: object) => ({
        position: 'fixed',
        zIndex: theme.zIndex.snackbar + 1,
        ...(position
            ? { top: position.y, left: position.x }
            : { top: DEFAULT_TOP, right: DEFAULT_RIGHT }),
        ...extra,
    });

    const qrDataUrl = snapshot?.runtime.qrDataUrl || null;
    const state = snapshot?.runtime.state || 'Idle';
    const downloadDisplay = deriveWatcherDownloadDisplay(snapshot);
    const validationDisplay = deriveValidationProgressDisplay(snapshot);

    const showQr = Boolean(snapshot && activeSection !== 'dashboard' && qrDataUrl);
    const showDownload = Boolean(
        snapshot && activeSection !== 'dashboard' && downloadDisplay.active && !qrDataUrl
    );
    const showValidation = Boolean(snapshot && validationDisplay.active);
    const showLive = showDownload || showValidation;
    const showStale = Boolean(isBackendStale);
    const showUpdate = Boolean(updateInfo?.updateAvailable);

    const warningCount = (showQr ? 1 : 0) + (showStale ? 1 : 0);
    const warningSig = `${showQr ? 'qr' : ''}|${showStale ? 'stale' : ''}|${showUpdate ? updateInfo?.latestVersion : ''}`;
    const prevWarningSigRef = useRef(warningSig);

    // Re-expand automatically only if a new warning or QR notice arrives while minimized
    useEffect(() => {
        const prev = prevWarningSigRef.current;
        if (warningSig && warningSig !== prev && warningSig.length > prev.length) {
            setMinimized(false);
        }
        prevWarningSigRef.current = warningSig;
    }, [warningSig]);

    if (!showLive && !showQr && !showStale && !showUpdate) {
        return null;
    }

    const activePrimary = showDownload ? downloadDisplay : validationDisplay;
    const dotColor =
        activePrimary.color === 'success'
            ? 'success.main'
            : activePrimary.color === 'warning'
              ? 'warning.main'
              : activePrimary.color === 'error'
                ? 'error.main'
                : activePrimary.color === 'info'
                  ? 'info.main'
                  : 'text.disabled';

    // Collapsed compact floating pill (draggable!)
    if (minimized) {
        return (
            <Box
                ref={containerRef}
                sx={(theme) => floatingBoxSx(theme)}
            >
                <Tooltip title={`${t('notice.expand')} • ${t('dock.dragHint')}`} arrow placement="left">
                    <Paper
                        elevation={4}
                        role="button"
                        tabIndex={0}
                        onPointerDown={handlePointerDown}
                        onPointerMove={handlePointerMove}
                        onPointerUp={(e) => handlePointerUp(e, () => setMinimized(false))}
                        onPointerCancel={(e) => handlePointerUp(e)}
                        onDoubleClick={handleResetPosition}
                        onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                setMinimized(false);
                            }
                        }}
                        sx={(theme) => ({
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 0.75,
                            px: 1.1,
                            py: 0.55,
                            borderRadius: 999,
                            cursor: dragging ? 'grabbing' : 'grab',
                            touchAction: 'none',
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
                            transition: dragging ? 'none' : 'transform 120ms ease, box-shadow 120ms ease',
                            '&:hover': {
                                transform: dragging ? 'none' : 'translateY(-1px)',
                                boxShadow: theme.shadows[6],
                            },
                        })}
                    >
                        <DragIndicatorIcon sx={{ fontSize: '0.9rem', color: 'text.disabled', ml: -0.35 }} />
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
                                    {showDownload ? downloadDisplay.label : validationDisplay.label}
                                </Typography>
                                {showDownload && showValidation && (
                                    <Typography
                                        variant="caption"
                                        fontWeight={700}
                                        sx={(theme) => ({
                                            px: 0.65,
                                            py: 0.1,
                                            borderRadius: 999,
                                            fontFamily: MONO_FONT,
                                            fontSize: '0.67rem',
                                            bgcolor: alpha(theme.palette.info.main, 0.16),
                                            color:
                                                theme.palette.mode === 'dark'
                                                    ? theme.palette.info.light
                                                    : theme.palette.info.dark,
                                            flexShrink: 0,
                                        })}
                                    >
                                        {validationDisplay.chipLabel}
                                    </Typography>
                                )}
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

    // Expanded floating toast card (draggable by header; double-click header resets to top-right)
    return (
        <Box
            ref={containerRef}
            sx={(theme) =>
                floatingBoxSx(theme, {
                    width: { xs: 'calc(100vw - 32px)', sm: 360 },
                    maxWidth: 360,
                })
            }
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
                {/* Draggable Header + Single Minimize Button */}
                <Stack
                    direction="row"
                    alignItems="center"
                    justifyContent="space-between"
                    title={t('dock.dragResetHint')}
                    onPointerDown={handlePointerDown}
                    onPointerMove={handlePointerMove}
                    onPointerUp={(e) => handlePointerUp(e)}
                    onPointerCancel={(e) => handlePointerUp(e)}
                    onDoubleClick={handleResetPosition}
                    sx={(theme) => ({
                        px: 1.25,
                        py: 0.65,
                        cursor: dragging ? 'grabbing' : 'grab',
                        touchAction: 'none',
                        userSelect: 'none',
                        borderBottom: 1,
                        borderColor: theme.palette.divider,
                        bgcolor:
                            theme.palette.mode === 'dark'
                                ? alpha(theme.palette.common.white, 0.03)
                                : theme.palette.grey[50],
                    })}
                >
                    <Stack direction="row" spacing={0.6} alignItems="center">
                        <DragIndicatorIcon sx={{ fontSize: '0.95rem', color: 'text.disabled' }} />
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
                    {/* 1a. Live Watcher / Download Progress (always separate from validation) */}
                    {showDownload && (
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
                                        title={downloadDisplay.label}
                                        sx={{ fontSize: '0.78rem' }}
                                    >
                                        {downloadDisplay.label}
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

                            {downloadDisplay.showBar && (
                                <LinearProgress
                                    variant={downloadDisplay.indeterminate ? 'indeterminate' : 'determinate'}
                                    value={Math.max(0, Math.min(100, downloadDisplay.percent))}
                                    sx={{ height: 4, borderRadius: 999 }}
                                />
                            )}
                        </Stack>
                    )}

                    {/* 1b. Live Photo Validation Progress (shown simultaneously alongside downloads and on Dashboard/Home) */}
                    {showValidation && (
                        <Stack
                            spacing={0.6}
                            sx={(theme) =>
                                showDownload
                                    ? {
                                          pt: 0.85,
                                          borderTop: 1,
                                          borderColor: theme.palette.divider,
                                      }
                                    : {}
                            }
                        >
                            <Stack direction="row" spacing={0.85} alignItems="center" justifyContent="space-between">
                                <Stack direction="row" spacing={0.75} alignItems="center" sx={{ minWidth: 0 }}>
                                    <Box
                                        sx={{
                                            width: 8,
                                            height: 8,
                                            borderRadius: '50%',
                                            bgcolor: 'info.main',
                                            flexShrink: 0,
                                        }}
                                    />
                                    <Typography
                                        variant="body2"
                                        fontWeight={600}
                                        noWrap
                                        title={validationDisplay.label}
                                        sx={{ fontSize: '0.78rem' }}
                                    >
                                        {validationDisplay.label}
                                    </Typography>
                                </Stack>
                                {onStopValidation && (
                                    <Button
                                        size="small"
                                        color="warning"
                                        variant="text"
                                        onClick={onStopValidation}
                                        sx={{ py: 0, px: 0.6, minWidth: 0, fontSize: '0.71rem', flexShrink: 0 }}
                                    >
                                        {t('topbar.stop')}
                                    </Button>
                                )}
                            </Stack>

                            <LinearProgress
                                color="info"
                                variant={validationDisplay.indeterminate ? 'indeterminate' : 'determinate'}
                                value={Math.max(0, Math.min(100, validationDisplay.percent))}
                                sx={{ height: 4, borderRadius: 999 }}
                            />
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

                    {/* 4. New Release Update Available */}
                    {showUpdate && updateInfo && (
                        <Stack
                            spacing={0.75}
                            sx={(theme) => ({
                                p: 1,
                                borderRadius: 1.5,
                                bgcolor: alpha(theme.palette.primary.main, theme.palette.mode === 'dark' ? 0.16 : 0.08),
                                border: 1,
                                borderColor: alpha(theme.palette.primary.main, 0.35),
                            })}
                        >
                            <Stack direction="row" spacing={0.75} alignItems="center">
                                <SystemUpdateAltIcon color="primary" sx={{ fontSize: '1.05rem', flexShrink: 0 }} />
                                <Typography variant="caption" fontWeight={700} sx={{ fontSize: '0.75rem' }}>
                                    {t('dock.updateAvailable', { version: updateInfo.latestVersion })}
                                </Typography>
                            </Stack>
                            <Typography variant="caption" color="text.secondary" sx={{ fontSize: '0.7rem', lineHeight: 1.35 }}>
                                {t('dock.updateSafe')}
                            </Typography>
                            <Stack direction="row" spacing={0.75} justifyContent="flex-end">
                                {onDismissUpdate && (
                                    <Button size="small" color="inherit" disabled={installingUpdate} onClick={onDismissUpdate} sx={{ py: 0.15, fontSize: '0.7rem' }}>
                                        {t('dock.later')}
                                    </Button>
                                )}
                                {updateInfo.canAutoInstall && onInstallUpdate ? (
                                    <Button size="small" variant="contained" disabled={installingUpdate} onClick={onInstallUpdate} sx={{ py: 0.2, px: 1.1, fontSize: '0.7rem' }}>
                                        {installingUpdate ? t('dock.downloading') : t('dock.updateNow')}
                                    </Button>
                                ) : (
                                    <Button
                                        size="small"
                                        variant="contained"
                                        component="a"
                                        href={updateInfo.releaseUrl}
                                        target="_blank"
                                        rel="noreferrer"
                                        sx={{ py: 0.2, px: 1.1, fontSize: '0.7rem' }}
                                    >
                                        {t('dock.download')}
                                    </Button>
                                )}
                            </Stack>
                        </Stack>
                    )}
                </Stack>
            </Paper>
        </Box>
    );
}
