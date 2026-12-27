import { useEffect, useState } from 'react';
import {
    AppBar,
    Box,
    Button,
    Chip,
    Divider,
    IconButton,
    ListItemIcon,
    ListItemText,
    Menu,
    MenuItem,
    Stack,
    ToggleButton,
    ToggleButtonGroup,
    Toolbar,
    Tooltip,
    Typography,
    type PaletteMode,
} from '@mui/material';
import Brightness4Icon from '@mui/icons-material/Brightness4';
import Brightness7Icon from '@mui/icons-material/Brightness7';
import FactCheckOutlinedIcon from '@mui/icons-material/FactCheckOutlined';
import FolderOpenIcon from '@mui/icons-material/FolderOpen';
import GroupsIcon from '@mui/icons-material/Groups';
import HelpOutlineIcon from '@mui/icons-material/HelpOutline';
import KeyboardOutlinedIcon from '@mui/icons-material/KeyboardOutlined';
import LogoutIcon from '@mui/icons-material/Logout';
import MenuIcon from '@mui/icons-material/Menu';
import MoreVertIcon from '@mui/icons-material/MoreVert';
import PauseIcon from '@mui/icons-material/Pause';
import PhotoLibraryIcon from '@mui/icons-material/PhotoLibrary';
import PlayArrowIcon from '@mui/icons-material/PlayArrow';
import PlayCircleOutlineIcon from '@mui/icons-material/PlayCircleOutline';
import RefreshIcon from '@mui/icons-material/Refresh';
import RouteOutlinedIcon from '@mui/icons-material/RouteOutlined';
import StopIcon from '@mui/icons-material/Stop';
import type { StreamHealth } from '../hooks/useWatcherStream';
import { useI18n } from '../i18n/I18nContext';
import type { AppLang, TranslationKey } from '../i18n/translations';
import type { WatcherSnapshot } from '../types';
import { getWatcherStateChip } from '../utils/statusBadges';
import type { HelpDialogTab } from './HelpDialog';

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
    onStartTour: () => void;
    onOpenHelp: (tab: HelpDialogTab) => void;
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
    onStartTour,
    onOpenHelp,
    onToggleMobileNav,
    authRequired = false,
    onLogout,
}: TopAppBarProps) {
    const { lang, setLang, t } = useI18n();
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
    const [helpAnchor, setHelpAnchor] = useState<null | HTMLElement>(null);

    useEffect(() => {
        if (state !== 'Stopping') {
            setAllowForceStop(false);
            return;
        }
        const timer = window.setTimeout(() => setAllowForceStop(true), 5000);
        return () => window.clearTimeout(timer);
    }, [state]);

    const stateChip = getWatcherStateChip(state);
    const stateKey = `state.${state}` as TranslationKey;
    const localizedStateLabel = t(stateKey) !== stateKey ? t(stateKey) : stateChip.label;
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
            ? t('topbar.streamLive')
            : streamHealth === 'polling'
              ? t('topbar.streamPolling')
              : streamHealth === 'offline'
                ? t('topbar.streamOffline')
                : t('topbar.streamConnecting');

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
                                label={localizedStateLabel}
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
                                ? t('topbar.activeGroups', { count: enabledGroupCount })
                                : t('topbar.noGroupSelected')}
                        </Typography>
                    </Box>
                </Stack>

                {/* Context-Aware Primary Watcher Controls */}
                <Stack direction="row" spacing={0.85} alignItems="center">
                    <Stack direction="row" spacing={0.85} alignItems="center" data-tour="watcher-controls">
                        {isSelectingGroups ? (
                            <Button
                                variant="contained"
                                size="small"
                                startIcon={<GroupsIcon />}
                                onClick={onOpenGroupPicker}
                            >
                                {t('topbar.chooseGroups')}
                            </Button>
                        ) : isRunning ? (
                            <>
                                <Button
                                    variant="outlined"
                                    size="small"
                                    startIcon={<PauseIcon />}
                                    onClick={onPause}
                                >
                                    {t('topbar.pause')}
                                </Button>
                                <Button
                                    variant="outlined"
                                    color="error"
                                    size="small"
                                    startIcon={<StopIcon />}
                                    onClick={() => onStop(false)}
                                >
                                    {t('topbar.stop')}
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
                                    {t('topbar.resume')}
                                </Button>
                                <Button
                                    variant="outlined"
                                    color="error"
                                    size="small"
                                    startIcon={<StopIcon />}
                                    onClick={() => onStop(false)}
                                >
                                    {t('topbar.stop')}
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
                                {allowForceStop ? t('topbar.forceStop') : localizedStateLabel}
                            </Button>
                        ) : (
                            <Button
                                variant="contained"
                                size="small"
                                startIcon={<PlayArrowIcon />}
                                onClick={onStart}
                            >
                                {needsGroupConfig ? t('topbar.startAndScan') : t('topbar.startWatcher')}
                            </Button>
                        )}

                        {/* Overflow Menu for Secondary Actions */}
                        <Tooltip title={t('topbar.moreActions')}>
                            <IconButton
                                size="small"
                                aria-label={t('topbar.moreActions')}
                                onClick={(e) => setMenuAnchor(e.currentTarget)}
                            >
                                <MoreVertIcon fontSize="small" />
                            </IconButton>
                        </Tooltip>
                    </Stack>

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
                            <ListItemText>{t('topbar.pickGroups')}</ListItemText>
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
                            <ListItemText>{t('topbar.rescanHistory')}</ListItemText>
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
                            <ListItemText>{t('topbar.openOutputFolder')}</ListItemText>
                        </MenuItem>
                    </Menu>

                    {/* Language Switcher (ID | EN) + Help Menu (?) */}
                    <Stack direction="row" spacing={0.5} alignItems="center" data-tour="help-and-lang">
                        <Tooltip title={t('topbar.switchLang')}>
                            <ToggleButtonGroup
                                size="small"
                                exclusive
                                value={lang}
                                onChange={(_e, next: AppLang | null) => {
                                    if (next) setLang(next);
                                }}
                                aria-label={t('topbar.switchLang')}
                                data-tour="lang-switcher"
                                sx={{
                                    '& .MuiToggleButton-root': {
                                        px: 0.9,
                                        py: 0.25,
                                        fontSize: '0.72rem',
                                        fontWeight: 700,
                                        lineHeight: 1.4,
                                    },
                                }}
                            >
                                <ToggleButton value="id">ID</ToggleButton>
                                <ToggleButton value="en">EN</ToggleButton>
                            </ToggleButtonGroup>
                        </Tooltip>

                        <Tooltip title={t('topbar.helpTooltip')}>
                            <IconButton
                                size="small"
                                color="primary"
                                onClick={(e) => setHelpAnchor(e.currentTarget)}
                                aria-label={t('topbar.helpTooltip')}
                                data-tour="help-menu"
                            >
                                <HelpOutlineIcon fontSize="small" />
                            </IconButton>
                        </Tooltip>
                    </Stack>

                    <Menu
                        anchorEl={helpAnchor}
                        open={Boolean(helpAnchor)}
                        onClose={() => setHelpAnchor(null)}
                        anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
                        transformOrigin={{ vertical: 'top', horizontal: 'right' }}
                    >
                        <MenuItem
                            onClick={() => {
                                setHelpAnchor(null);
                                onStartTour();
                            }}
                        >
                            <ListItemIcon>
                                <PlayCircleOutlineIcon fontSize="small" color="primary" />
                            </ListItemIcon>
                            <ListItemText
                                primary={t('topbar.helpReplayTour')}
                                secondary={t('topbar.helpReplayTourDesc')}
                                primaryTypographyProps={{ fontWeight: 700, fontSize: '0.86rem' }}
                                secondaryTypographyProps={{ fontSize: '0.72rem' }}
                            />
                        </MenuItem>
                        <Divider />
                        <MenuItem
                            onClick={() => {
                                setHelpAnchor(null);
                                onOpenHelp('workflow');
                            }}
                        >
                            <ListItemIcon>
                                <RouteOutlinedIcon fontSize="small" />
                            </ListItemIcon>
                            <ListItemText>{t('topbar.helpWorkflow')}</ListItemText>
                        </MenuItem>
                        <MenuItem
                            onClick={() => {
                                setHelpAnchor(null);
                                onOpenHelp('shortcuts');
                            }}
                        >
                            <ListItemIcon>
                                <KeyboardOutlinedIcon fontSize="small" />
                            </ListItemIcon>
                            <ListItemText>{t('topbar.helpShortcuts')}</ListItemText>
                        </MenuItem>
                        <MenuItem
                            onClick={() => {
                                setHelpAnchor(null);
                                onOpenHelp('sop');
                            }}
                        >
                            <ListItemIcon>
                                <FactCheckOutlinedIcon fontSize="small" />
                            </ListItemIcon>
                            <ListItemText>{t('topbar.helpSopRef')}</ListItemText>
                        </MenuItem>
                    </Menu>

                    <Tooltip title={mode === 'dark' ? t('topbar.switchToLight') : t('topbar.switchToDark')}>
                        <IconButton size="small" onClick={onToggleTheme} aria-label="Toggle theme">
                            {mode === 'dark' ? <Brightness7Icon fontSize="small" /> : <Brightness4Icon fontSize="small" />}
                        </IconButton>
                    </Tooltip>

                    {authRequired && onLogout && (
                        <Tooltip title={t('topbar.signOut')}>
                            <IconButton size="small" color="inherit" onClick={onLogout} aria-label={t('topbar.signOut')}>
                                <LogoutIcon fontSize="small" />
                            </IconButton>
                        </Tooltip>
                    )}
                </Stack>
            </Toolbar>
        </AppBar>
    );
}
