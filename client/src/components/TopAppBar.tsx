import { useEffect, useState } from 'react';
import {
    AppBar,
    Badge,
    Box,
    Button,
    Chip,
    IconButton,
    Stack,
    Toolbar,
    Tooltip,
    Typography,
    type PaletteMode,
} from '@mui/material';
import Brightness4Icon from '@mui/icons-material/Brightness4';
import Brightness7Icon from '@mui/icons-material/Brightness7';
import FolderOpenIcon from '@mui/icons-material/FolderOpen';
import GroupsIcon from '@mui/icons-material/Groups';
import LogoutIcon from '@mui/icons-material/Logout';
import MenuIcon from '@mui/icons-material/Menu';
import PauseIcon from '@mui/icons-material/Pause';
import PhotoLibraryIcon from '@mui/icons-material/PhotoLibrary';
import PlayArrowIcon from '@mui/icons-material/PlayArrow';
import RefreshIcon from '@mui/icons-material/Refresh';
import ReplayIcon from '@mui/icons-material/Replay';
import SettingsIcon from '@mui/icons-material/Settings';
import StopIcon from '@mui/icons-material/Stop';
import type { StreamHealth } from '../hooks/useWatcherStream';
import type { WatcherSnapshot } from '../types';

interface TopAppBarProps {
    snapshot: WatcherSnapshot | null;
    streamHealth: StreamHealth;
    mode: PaletteMode;
    onToggleTheme: () => void;
    onOpenSettings: () => void;
    onOpenGroupPicker: () => void;
    onStart: () => void;
    onPause: () => void;
    onStop: (force?: boolean) => void;
    onRescan: () => void;
    onRetryAll: () => void;
    onOpenFolder: () => void;
    onToggleMobileNav?: () => void;
    authRequired?: boolean;
    onLogout?: () => void;
}

export function TopAppBar({
    snapshot,
    streamHealth,
    mode,
    onToggleTheme,
    onOpenSettings,
    onOpenGroupPicker,
    onStart,
    onPause,
    onStop,
    onRescan,
    onRetryAll,
    onOpenFolder,
    onToggleMobileNav,
    authRequired = false,
    onLogout,
}: TopAppBarProps) {
    const state = snapshot?.runtime.state ?? 'Idle';
    const progressPhase = snapshot?.runtime.progress?.phase ?? 'idle';
    const failedCount = snapshot?.retryQueue.length ?? 0;
    const isRetrying = snapshot?.runtime.isRetrying ?? false;
    const enabledGroupCount = (snapshot?.settings.groups || []).filter((g) => g.enabled).length;
    const needsGroupConfig = Boolean(snapshot && enabledGroupCount === 0 && !snapshot.settings.groupName?.trim());

    const isSelectingGroups = state === 'Selecting Groups';
    const isRunning = state === 'Running' || state === 'Starting' || state === 'Waiting for QR';
    const isPaused = state === 'Paused';
    const isBusyStopping = state === 'Stopping' || state === 'Pausing';
    const canRescan =
        state === 'Running' && progressPhase !== 'scanning' && progressPhase !== 'downloading';

    const [allowForceStop, setAllowForceStop] = useState(false);
    useEffect(() => {
        if (state !== 'Stopping') {
            setAllowForceStop(false);
            return;
        }
        const timer = window.setTimeout(() => setAllowForceStop(true), 5000);
        return () => window.clearTimeout(timer);
    }, [state]);

    const streamChip =
        streamHealth === 'live'
            ? { label: 'Live (SSE)', color: 'success' as const }
            : streamHealth === 'polling'
              ? { label: 'Polling', color: 'warning' as const }
              : streamHealth === 'offline'
                ? { label: 'Offline', color: 'error' as const }
                : { label: 'Connecting…', color: 'default' as const };

    return (
        <AppBar
            position="sticky"
            color="default"
            elevation={0}
            sx={{
                bgcolor: 'background.paper',
                borderBottom: 1,
                borderColor: 'divider',
                borderTop: 0,
                borderLeft: 0,
                borderRight: 0,
                borderRadius: 0,
            }}
        >
            <Toolbar
                sx={{
                    gap: 1.5,
                    flexWrap: 'wrap',
                    py: 1,
                    maxWidth: 1560,
                    width: '100%',
                    mx: 'auto',
                }}
            >
                <Stack direction="row" alignItems="center" spacing={1.25} sx={{ mr: 'auto' }}>
                    {onToggleMobileNav && (
                        <IconButton
                            color="inherit"
                            size="small"
                            onClick={onToggleMobileNav}
                            aria-label="Open navigation menu"
                            sx={{ display: { xs: 'inline-flex', md: 'none' } }}
                        >
                            <MenuIcon />
                        </IconButton>
                    )}
                    <Box
                        sx={{
                            width: 38,
                            height: 38,
                            borderRadius: 2,
                            bgcolor: 'primary.main',
                            color: 'primary.contrastText',
                            display: 'grid',
                            placeItems: 'center',
                            flexShrink: 0,
                        }}
                    >
                        <PhotoLibraryIcon fontSize="small" />
                    </Box>
                    <Box>
                        <Stack direction="row" alignItems="center" spacing={1}>
                            <Typography variant="h6" fontWeight={700} lineHeight={1.2}>
                                WA Drive Batcher
                            </Typography>
                            <Chip
                                size="small"
                                label={streamChip.label}
                                color={streamChip.color}
                                variant="outlined"
                                sx={{ height: 22, fontSize: '0.7rem', fontWeight: 600 }}
                            />
                            {snapshot?.runtime.inDocker && (
                                <Chip
                                    size="small"
                                    label="Docker"
                                    color="info"
                                    variant="outlined"
                                    sx={{ height: 22, fontSize: '0.7rem', fontWeight: 600 }}
                                />
                            )}
                        </Stack>
                        <Typography variant="caption" color="text.secondary">
                            {snapshot?.runtime.inDocker ? 'Container' : 'Localhost'}{' '}
                            {snapshot?.runtime.host ?? '127.0.0.1'}:{snapshot?.runtime.port ?? 3000} &middot; Safe Paced Collection
                        </Typography>
                    </Box>
                </Stack>

                <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                    <Button
                        variant="contained"
                        size="small"
                        startIcon={isSelectingGroups ? <GroupsIcon /> : <PlayArrowIcon />}
                        disabled={isRunning || isBusyStopping}
                        onClick={isSelectingGroups ? onOpenGroupPicker : onStart}
                    >
                        {isSelectingGroups
                            ? 'Choose Groups'
                            : isPaused
                              ? 'Resume'
                              : needsGroupConfig
                                ? 'Start & Scan Groups'
                                : 'Start Watcher'}
                    </Button>

                    <Tooltip title="Scan WhatsApp Groups or custom Lists/Categories to pick groups">
                        <span>
                            <Button
                                variant="outlined"
                                size="small"
                                startIcon={<GroupsIcon />}
                                disabled={isBusyStopping}
                                onClick={onOpenGroupPicker}
                            >
                                Pick Groups
                            </Button>
                        </span>
                    </Tooltip>

                    <Button
                        variant="outlined"
                        size="small"
                        startIcon={<PauseIcon />}
                        disabled={!isRunning}
                        onClick={onPause}
                    >
                        Pause
                    </Button>

                    <Button
                        variant={allowForceStop ? 'contained' : 'outlined'}
                        color="error"
                        size="small"
                        startIcon={<StopIcon />}
                        disabled={state === 'Idle' || (state === 'Stopping' && !allowForceStop)}
                        onClick={() => onStop(allowForceStop)}
                    >
                        {allowForceStop ? 'Force Stop' : 'Stop'}
                    </Button>

                    <Tooltip title="Scan full group history again (oldest → latest)">
                        <span>
                            <Button
                                variant="outlined"
                                size="small"
                                startIcon={<RefreshIcon />}
                                disabled={!canRescan}
                                onClick={onRescan}
                            >
                                Rescan
                            </Button>
                        </span>
                    </Tooltip>

                    <Badge badgeContent={failedCount} color="error" max={99}>
                        <Button
                            variant="outlined"
                            color="warning"
                            size="small"
                            startIcon={<ReplayIcon />}
                            disabled={failedCount === 0 || isRetrying}
                            onClick={onRetryAll}
                        >
                            Retry Failed
                        </Button>
                    </Badge>

                    <Tooltip title="Open Google Drive Sync Output Folder">
                        <IconButton color="primary" size="small" onClick={onOpenFolder}>
                            <FolderOpenIcon />
                        </IconButton>
                    </Tooltip>

                    <Tooltip title={needsGroupConfig ? 'Settings (Configure WhatsApp Group)' : 'Settings'}>
                        <IconButton color="primary" size="small" onClick={onOpenSettings}>
                            <Badge color="warning" variant="dot" invisible={!needsGroupConfig}>
                                <SettingsIcon />
                            </Badge>
                        </IconButton>
                    </Tooltip>

                    <Tooltip title={`Switch to ${mode === 'light' ? 'dark' : 'light'} mode`}>
                        <IconButton size="small" onClick={onToggleTheme}>
                            {mode === 'light' ? <Brightness4Icon /> : <Brightness7Icon />}
                        </IconButton>
                    </Tooltip>

                    {authRequired && onLogout && (
                        <Tooltip title="Sign out">
                            <IconButton size="small" color="inherit" onClick={onLogout}>
                                <LogoutIcon fontSize="small" />
                            </IconButton>
                        </Tooltip>
                    )}
                </Stack>
            </Toolbar>
        </AppBar>
    );
}
