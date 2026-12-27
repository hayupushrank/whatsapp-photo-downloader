import { useEffect, useState } from 'react';
import {
    AppBar,
    Box,
    Button,
    Chip,
    IconButton,
    ListItemIcon,
    ListItemText,
    Menu,
    MenuItem,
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
import MoreVertIcon from '@mui/icons-material/MoreVert';
import PauseIcon from '@mui/icons-material/Pause';
import PhotoLibraryIcon from '@mui/icons-material/PhotoLibrary';
import PlayArrowIcon from '@mui/icons-material/PlayArrow';
import RefreshIcon from '@mui/icons-material/Refresh';
import StopIcon from '@mui/icons-material/Stop';
import type { StreamHealth } from '../hooks/useWatcherStream';
import type { WatcherSnapshot } from '../types';
import { getWatcherStateChip } from '../utils/statusBadges';

interface TopAppBarProps {
    snapshot: WatcherSnapshot | null;
    streamHealth: StreamHealth;
    mode: PaletteMode;
    onToggleTheme: () => void;
    onOpenGroupPicker: () => void;
    onStart: () => void;
    onPause: () => void;
    onStop: (force?: boolean) => void;
    onRescan: () => void;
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
    onOpenGroupPicker,
    onStart,
    onPause,
    onStop,
    onRescan,
    onOpenFolder,
    onToggleMobileNav,
    authRequired = false,
    onLogout,
}: TopAppBarProps) {
    const state = snapshot?.runtime.state ?? 'Idle';
    const progressPhase = snapshot?.runtime.progress?.phase ?? 'idle';
    const enabledGroupCount = (snapshot?.settings.groups || []).filter((g) => g.enabled).length;
    const needsGroupConfig = Boolean(snapshot && enabledGroupCount === 0 && !snapshot.settings.groupName?.trim());

    const isSelectingGroups = state === 'Selecting Groups';
    const isRunning = state === 'Running' || state === 'Starting' || state === 'Waiting for QR';
    const isPaused = state === 'Paused';
    const isBusyStopping = state === 'Stopping' || state === 'Pausing';
    const canRescan =
        state === 'Running' && progressPhase !== 'scanning' && progressPhase !== 'downloading';

    const [allowForceStop, setAllowForceStop] = useState(false);
    const [menuAnchor, setMenuAnchor] = useState<null | HTMLElement>(null);

    useEffect(() => {
        if (state !== 'Stopping') {
            setAllowForceStop(false);
            return;
        }
        const timer = window.setTimeout(() => setAllowForceStop(true), 5000);
        return () => window.clearTimeout(timer);
    }, [state]);

    const stateChip = getWatcherStateChip(state);
    const streamDotColor =
        streamHealth === 'live'
            ? 'success.main'
            : streamHealth === 'polling'
              ? 'warning.main'
              : streamHealth === 'offline'
                ? 'error.main'
                : 'text.disabled';
    const streamTitle =
        streamHealth === 'live'
            ? 'Live SSE connected'
            : streamHealth === 'polling'
              ? 'Polling fallback active'
              : streamHealth === 'offline'
                ? 'Server offline'
                : 'Connecting…';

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
                    gap: 1.25,
                    minHeight: 64,
                    maxWidth: 1640,
                    width: '100%',
                    mx: 'auto',
                }}
            >
                {/* Brand + Connection & State Pill */}
                <Stack direction="row" alignItems="center" spacing={1.25} sx={{ mr: 'auto', minWidth: 0 }}>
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
                            width: 34,
                            height: 34,
                            borderRadius: 1.75,
                            bgcolor: 'primary.main',
                            color: 'primary.contrastText',
                            display: 'grid',
                            placeItems: 'center',
                            flexShrink: 0,
                        }}
                    >
                        <PhotoLibraryIcon fontSize="small" />
                    </Box>
                    <Box sx={{ minWidth: 0 }}>
                        <Stack direction="row" alignItems="center" spacing={1}>
                            <Typography variant="subtitle1" fontWeight={700} lineHeight={1.15} noWrap>
                                WA Drive Batcher
                            </Typography>
                            <Tooltip title={streamTitle}>
                                <Box
                                    sx={{
                                        width: 8,
                                        height: 8,
                                        borderRadius: '50%',
                                        bgcolor: streamDotColor,
                                        flexShrink: 0,
                                    }}
                                />
                            </Tooltip>
                            <Chip
                                size="small"
                                label={stateChip.label}
                                color={stateChip.color}
                                variant={state === 'Idle' ? 'outlined' : 'filled'}
                                sx={{ height: 22, fontSize: '0.7rem', fontWeight: 700 }}
                            />
                            {snapshot?.runtime.inDocker && (
                                <Chip
                                    size="small"
                                    label="Docker"
                                    color="info"
                                    variant="outlined"
                                    sx={{ height: 22, fontSize: '0.68rem', fontWeight: 600, display: { xs: 'none', sm: 'inline-flex' } }}
                                />
                            )}
                        </Stack>
                        <Typography
                            variant="caption"
                            color="text.secondary"
                            noWrap
                            sx={{ display: { xs: 'none', sm: 'block' } }}
                        >
                            {enabledGroupCount > 0
                                ? `${enabledGroupCount} active WhatsApp group(s)`
                                : 'No group selected yet'}
                        </Typography>
                    </Box>
                </Stack>

                {/* Context-Aware Primary Watcher Controls */}
                <Stack direction="row" spacing={1} alignItems="center">
                    {isSelectingGroups ? (
                        <Button
                            variant="contained"
                            size="small"
                            startIcon={<GroupsIcon />}
                            onClick={onOpenGroupPicker}
                        >
                            Choose Groups
                        </Button>
                    ) : isRunning ? (
                        <>
                            <Button
                                variant="outlined"
                                size="small"
                                startIcon={<PauseIcon />}
                                onClick={onPause}
                            >
                                Pause
                            </Button>
                            <Button
                                variant="outlined"
                                color="error"
                                size="small"
                                startIcon={<StopIcon />}
                                onClick={() => onStop(false)}
                            >
                                Stop
                            </Button>
                        </>
                    ) : isPaused ? (
                        <>
                            <Button
                                variant="contained"
                                size="small"
                                startIcon={<PlayArrowIcon />}
                                onClick={onStart}
                            >
                                Resume
                            </Button>
                            <Button
                                variant="outlined"
                                color="error"
                                size="small"
                                startIcon={<StopIcon />}
                                onClick={() => onStop(false)}
                            >
                                Stop
                            </Button>
                        </>
                    ) : isBusyStopping ? (
                        <Button
                            variant={allowForceStop ? 'contained' : 'outlined'}
                            color="error"
                            size="small"
                            startIcon={<StopIcon />}
                            disabled={!allowForceStop}
                            onClick={() => onStop(true)}
                        >
                            {allowForceStop ? 'Force Stop' : state}
                        </Button>
                    ) : (
                        <Button
                            variant="contained"
                            size="small"
                            startIcon={<PlayArrowIcon />}
                            onClick={onStart}
                        >
                            {needsGroupConfig ? 'Start & Scan Groups' : 'Start Watcher'}
                        </Button>
                    )}

                    {/* Overflow Menu for Secondary Actions */}
                    <Tooltip title="More watcher actions">
                        <IconButton
                            size="small"
                            aria-label="More actions"
                            onClick={(e) => setMenuAnchor(e.currentTarget)}
                        >
                            <MoreVertIcon fontSize="small" />
                        </IconButton>
                    </Tooltip>
                    <Menu
                        anchorEl={menuAnchor}
                        open={Boolean(menuAnchor)}
                        onClose={() => setMenuAnchor(null)}
                        anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
                        transformOrigin={{ vertical: 'top', horizontal: 'right' }}
                    >
                        <MenuItem
                            disabled={isBusyStopping}
                            onClick={() => {
                                setMenuAnchor(null);
                                onOpenGroupPicker();
                            }}
                        >
                            <ListItemIcon>
                                <GroupsIcon fontSize="small" />
                            </ListItemIcon>
                            <ListItemText>Pick WhatsApp Groups</ListItemText>
                        </MenuItem>
                        <MenuItem
                            disabled={!canRescan}
                            onClick={() => {
                                setMenuAnchor(null);
                                onRescan();
                            }}
                        >
                            <ListItemIcon>
                                <RefreshIcon fontSize="small" />
                            </ListItemIcon>
                            <ListItemText>Rescan Full History</ListItemText>
                        </MenuItem>
                        <MenuItem
                            onClick={() => {
                                setMenuAnchor(null);
                                onOpenFolder();
                            }}
                        >
                            <ListItemIcon>
                                <FolderOpenIcon fontSize="small" />
                            </ListItemIcon>
                            <ListItemText>Open Output Folder</ListItemText>
                        </MenuItem>
                    </Menu>

                    <Tooltip title={mode === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode'}>
                        <IconButton size="small" onClick={onToggleTheme} aria-label="Toggle theme">
                            {mode === 'dark' ? <Brightness7Icon fontSize="small" /> : <Brightness4Icon fontSize="small" />}
                        </IconButton>
                    </Tooltip>

                    {authRequired && onLogout && (
                        <Tooltip title="Sign out">
                            <IconButton size="small" color="inherit" onClick={onLogout} aria-label="Sign out">
                                <LogoutIcon fontSize="small" />
                            </IconButton>
                        </Tooltip>
                    )}
                </Stack>
            </Toolbar>
        </AppBar>
    );
}
