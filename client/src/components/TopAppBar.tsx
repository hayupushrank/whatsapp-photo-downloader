import { useEffect, useState } from 'react';
import {
    alpha,
    AppBar,
    Box,
    Breadcrumbs,
    Button,
    Chip,
    Divider,
    IconButton,
    Link,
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
import CloudQueueOutlinedIcon from '@mui/icons-material/CloudQueueOutlined';
import FactCheckOutlinedIcon from '@mui/icons-material/FactCheckOutlined';
import FolderOpenIcon from '@mui/icons-material/FolderOpen';
import GroupsIcon from '@mui/icons-material/Groups';
import HelpOutlineIcon from '@mui/icons-material/HelpOutline';
import KeyboardOutlinedIcon from '@mui/icons-material/KeyboardOutlined';
import LogoutIcon from '@mui/icons-material/Logout';
import MenuIcon from '@mui/icons-material/Menu';
import MoreVertIcon from '@mui/icons-material/MoreVert';
import NavigateNextIcon from '@mui/icons-material/NavigateNext';
import PauseIcon from '@mui/icons-material/Pause';
import PhotoLibraryIcon from '@mui/icons-material/PhotoLibrary';
import PlayArrowIcon from '@mui/icons-material/PlayArrow';
import PlayCircleOutlineIcon from '@mui/icons-material/PlayCircleOutline';
import RefreshIcon from '@mui/icons-material/Refresh';
import RouteOutlinedIcon from '@mui/icons-material/RouteOutlined';
import StopIcon from '@mui/icons-material/Stop';
import { useUiMode } from '../context/UiModeContext';
import type { StreamHealth } from '../hooks/useWatcherStream';
import { useI18n } from '../i18n/I18nContext';
import type { AppLang, TranslationKey } from '../i18n/translations';
import { MONO_FONT } from '../theme';
import type { WatcherSnapshot } from '../types';
import { deriveWatcherProgressDisplay, getWatcherStateChip } from '../utils/statusBadges';
import type { HelpDialogTab } from './HelpDialog';
import { SIDEBAR_WIDTH_COLLAPSED, SIDEBAR_WIDTH_EXPANDED } from './SidebarNav';

export interface BreadcrumbItem {
    id: string;
    label: string;
    icon?: React.ReactNode;
    mono?: boolean;
    onClick?: () => void;
}

interface TopAppBarProps {
    snapshot: WatcherSnapshot | null;
    streamHealth: StreamHealth;
    mode: PaletteMode;
    sidebarCollapsed?: boolean;
    breadcrumbs?: BreadcrumbItem[];
    onNavigateHome?: () => void;
    onToggleTheme: () => void;
    onOpenGroupPicker: () => void;
    onStart: () => void;
    onPause: () => void;
    onStop: (force?: boolean) => void;
    onRescan: () => void;
    onOpenFolder: () => void;
    onStartTour: () => void;
    onOpenCloudSetup?: () => void;
    onOpenHelp: (tab: HelpDialogTab) => void;
    onToggleMobileNav?: () => void;
    authRequired?: boolean;
    onLogout?: () => void;
}

export function TopAppBar({
    snapshot,
    streamHealth,
    mode,
    sidebarCollapsed = false,
    breadcrumbs = [],
    onNavigateHome,
    onToggleTheme,
    onOpenGroupPicker,
    onStart,
    onPause,
    onStop,
    onRescan,
    onOpenFolder,
    onStartTour,
    onOpenCloudSetup,
    onOpenHelp,
    onToggleMobileNav,
    authRequired = false,
    onLogout,
}: TopAppBarProps) {
    const { lang, setLang, t } = useI18n();
    const { isSimple } = useUiMode();
    const state = snapshot?.runtime.state ?? 'Idle';
    const progressPhase = snapshot?.runtime.progress?.phase ?? 'idle';
    const enabledGroupCount = (snapshot?.settings.groups || []).filter((g) => g.enabled).length;
    const needsGroupConfig = Boolean(snapshot && enabledGroupCount === 0 && !snapshot.settings.groupName?.trim());

    const isSelectingGroups = state === 'Selecting Groups';
    const isRunning =
        state === 'Running' ||
        state === 'Starting' ||
        state === 'Waiting for QR' ||
        state === 'Confirming Download';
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
    const progressSummary = snapshot ? deriveWatcherProgressDisplay(snapshot) : null;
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

    const groupSubtitle =
        enabledGroupCount > 0
            ? t('topbar.activeGroups', { count: enabledGroupCount })
            : t('topbar.noGroupSelected');

    const statusDotColor =
        stateChip.color === 'success'
            ? 'success.main'
            : stateChip.color === 'warning'
              ? 'warning.main'
              : stateChip.color === 'error'
                ? 'error.main'
                : stateChip.color === 'info'
                  ? 'info.main'
                  : 'text.disabled';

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
                zIndex: (theme) => theme.zIndex.drawer + 1,
            }}
        >
            <Toolbar
                disableGutters
                sx={{
                    minHeight: '64px !important',
                    height: 64,
                    width: '100%',
                    display: 'flex',
                    alignItems: 'center',
                }}
            >
                {/* ZONE 1: Left Brand Column — Pixel-aligned with SidebarNav (244px expanded / 68px collapsed) */}
                <Box
                    sx={{
                        width: {
                            xs: 'auto',
                            md: sidebarCollapsed ? SIDEBAR_WIDTH_COLLAPSED : SIDEBAR_WIDTH_EXPANDED,
                        },
                        flexShrink: 0,
                        height: '100%',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: {
                            xs: 'flex-start',
                            md: sidebarCollapsed ? 'center' : 'flex-start',
                        },
                        px: { xs: 1.5, md: sidebarCollapsed ? 0 : 2 },
                        borderRight: { xs: 0, md: 1 },
                        borderColor: 'divider',
                        transition: 'width 200ms ease, padding 200ms ease',
                        boxSizing: 'border-box',
                    }}
                >
                    {onToggleMobileNav && (
                        <IconButton
                            color="inherit"
                            size="small"
                            onClick={onToggleMobileNav}
                            aria-label="Open navigation menu"
                            sx={{ display: { xs: 'inline-flex', md: 'none' }, mr: 1 }}
                        >
                            <MenuIcon />
                        </IconButton>
                    )}

                    <Tooltip title={sidebarCollapsed ? `WA Drive Batcher · ${groupSubtitle}` : ''} placement="right">
                        <Stack
                            direction="row"
                            alignItems="center"
                            spacing={1.25}
                            onClick={onNavigateHome}
                            role={onNavigateHome ? 'button' : undefined}
                            tabIndex={onNavigateHome ? 0 : undefined}
                            onKeyDown={(e) => {
                                if (onNavigateHome && (e.key === 'Enter' || e.key === ' ')) {
                                    e.preventDefault();
                                    onNavigateHome();
                                }
                            }}
                            sx={{
                                minWidth: 0,
                                cursor: onNavigateHome ? 'pointer' : 'default',
                                borderRadius: 1.5,
                                py: 0.5,
                                px: sidebarCollapsed ? 0 : 0.5,
                                mx: sidebarCollapsed ? 0 : -0.5,
                                '&:hover': onNavigateHome
                                    ? { bgcolor: 'action.hover' }
                                    : undefined,
                            }}
                        >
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
                                    boxShadow: (theme) =>
                                        `0 2px 6px ${alpha(theme.palette.primary.main, 0.3)}`,
                                }}
                            >
                                <PhotoLibraryIcon fontSize="small" />
                            </Box>

                            <Box
                                sx={{
                                    minWidth: 0,
                                    display: {
                                        xs: 'none',
                                        sm: sidebarCollapsed ? 'none' : 'block',
                                    },
                                }}
                            >
                                <Stack direction="row" alignItems="center" spacing={0.75}>
                                    <Typography
                                        variant="subtitle2"
                                        fontWeight={800}
                                        lineHeight={1.15}
                                        noWrap
                                        sx={{ fontSize: '0.92rem', letterSpacing: '-0.01em' }}
                                    >
                                        WA Drive Batcher
                                    </Typography>
                                    {snapshot?.runtime.inDocker && (
                                        <Chip
                                            size="small"
                                            label="Docker"
                                            color="info"
                                            variant="outlined"
                                            sx={{ height: 18, fontSize: '0.62rem', fontWeight: 700 }}
                                        />
                                    )}
                                </Stack>
                                <Stack direction="row" alignItems="center" spacing={0.6} sx={{ mt: 0.15 }}>
                                    <Tooltip title={streamTitle} arrow>
                                        <Box
                                            sx={{
                                                width: 7,
                                                height: 7,
                                                borderRadius: '50%',
                                                bgcolor: streamDotColor,
                                                flexShrink: 0,
                                            }}
                                        />
                                    </Tooltip>
                                    <Typography
                                        variant="caption"
                                        color="text.secondary"
                                        noWrap
                                        sx={{ fontSize: '0.7rem', lineHeight: 1.2 }}
                                    >
                                        {groupSubtitle}
                                    </Typography>
                                </Stack>
                            </Box>
                        </Stack>
                    </Tooltip>
                </Box>

                {/* ZONE 2: Center Workspace Area — Clickable Dynamic Breadcrumbs (aligned flush with page content) */}
                <Box
                    sx={{
                        flex: 1,
                        minWidth: 0,
                        display: 'flex',
                        alignItems: 'center',
                        px: { xs: 1, sm: 2, md: 2.5 },
                        overflow: 'hidden',
                    }}
                >
                    {breadcrumbs.length > 0 && (
                        <Breadcrumbs
                            aria-label="workspace navigation"
                            separator={<NavigateNextIcon sx={{ fontSize: '1rem', color: 'text.disabled' }} />}
                            sx={{
                                minWidth: 0,
                                '& .MuiBreadcrumbs-ol': {
                                    flexWrap: 'nowrap',
                                    alignItems: 'center',
                                },
                                '& .MuiBreadcrumbs-li': {
                                    minWidth: 0,
                                    display: 'flex',
                                    alignItems: 'center',
                                },
                                '& .MuiBreadcrumbs-separator': {
                                    mx: 0.5,
                                    flexShrink: 0,
                                },
                            }}
                        >
                            {breadcrumbs.map((crumb, idx) => {
                                const isLast = idx === breadcrumbs.length - 1;
                                const canClick = Boolean(crumb.onClick) && !isLast;
                                if (canClick) {
                                    return (
                                        <Link
                                            key={crumb.id}
                                            component="button"
                                            type="button"
                                            underline="hover"
                                            color="text.secondary"
                                            onClick={crumb.onClick}
                                            sx={{
                                                display: 'inline-flex',
                                                alignItems: 'center',
                                                gap: 0.5,
                                                fontSize: '0.82rem',
                                                fontWeight: 500,
                                                lineHeight: 1.4,
                                                maxWidth: 200,
                                                whiteSpace: 'nowrap',
                                                overflow: 'hidden',
                                                textOverflow: 'ellipsis',
                                                cursor: 'pointer',
                                                '&:hover': { color: 'primary.main' },
                                            }}
                                        >
                                            {crumb.icon}
                                            <Box component="span" sx={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                                {crumb.label}
                                            </Box>
                                        </Link>
                                    );
                                }
                                return (
                                    <Tooltip key={crumb.id} title={crumb.label} enterDelay={500}>
                                        <Typography
                                            variant="body2"
                                            color="text.primary"
                                            noWrap
                                            sx={{
                                                display: 'inline-flex',
                                                alignItems: 'center',
                                                gap: 0.5,
                                                fontSize: crumb.mono ? '0.78rem' : '0.84rem',
                                                fontFamily: crumb.mono ? MONO_FONT : undefined,
                                                fontWeight: 700,
                                                maxWidth: { xs: 150, sm: 240, lg: 360 },
                                            }}
                                        >
                                            {crumb.icon}
                                            <Box component="span" sx={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                                {crumb.label}
                                            </Box>
                                        </Typography>
                                    </Tooltip>
                                );
                            })}
                        </Breadcrumbs>
                    )}
                </Box>

                {/* ZONE 3: Flush-Right Grouped Watcher Controls & App Utilities */}
                <Stack
                    direction="row"
                    spacing={1}
                    alignItems="center"
                    flexShrink={0}
                    sx={{ pr: { xs: 1.5, md: 2.5 }, pl: 1 }}
                >
                    {/* Watcher Control Cluster (Single Canonical Status Pill + Action Buttons + More) */}
                    <Stack direction="row" spacing={0.75} alignItems="center" data-tour="watcher-controls">
                        <Tooltip
                            title={
                                progressSummary?.label
                                    ? `${localizedStateLabel}: ${progressSummary.label}`
                                    : localizedStateLabel
                            }
                            arrow
                        >
                            <Box
                                sx={(theme) => ({
                                    display: { xs: 'none', sm: 'inline-flex' },
                                    alignItems: 'center',
                                    gap: 0.65,
                                    height: 28,
                                    px: 1.1,
                                    borderRadius: 10,
                                    border: 1,
                                    borderColor:
                                        state === 'Idle'
                                            ? theme.palette.divider
                                            : alpha(
                                                  theme.palette[
                                                      stateChip.color === 'default' ? 'primary' : stateChip.color
                                                  ].main,
                                                  0.35
                                              ),
                                    bgcolor:
                                        state === 'Idle'
                                            ? theme.palette.action.hover
                                            : alpha(
                                                  theme.palette[
                                                      stateChip.color === 'default' ? 'primary' : stateChip.color
                                                  ].main,
                                                  theme.palette.mode === 'dark' ? 0.16 : 0.1
                                              ),
                                })}
                            >
                                <Box
                                    sx={{
                                        width: 7,
                                        height: 7,
                                        borderRadius: '50%',
                                        bgcolor: statusDotColor,
                                        flexShrink: 0,
                                    }}
                                />
                                <Typography
                                    variant="caption"
                                    fontWeight={700}
                                    sx={{
                                        fontSize: '0.72rem',
                                        lineHeight: 1,
                                        color:
                                            state === 'Idle'
                                                ? 'text.secondary'
                                                : `${stateChip.color === 'default' ? 'text.primary' : `${stateChip.color}.main`}`,
                                    }}
                                >
                                    {localizedStateLabel}
                                </Typography>
                            </Box>
                        </Tooltip>

                        {isSelectingGroups ? (
                            <Button
                                variant="contained"
                                size="small"
                                startIcon={<GroupsIcon />}
                                onClick={onOpenGroupPicker}
                                sx={{ height: 32, borderRadius: 1.5 }}
                            >
                                {t('topbar.chooseGroups')}
                            </Button>
                        ) : isRunning ? (
                            isSimple ? (
                                <Button
                                    variant="outlined"
                                    color="error"
                                    size="small"
                                    startIcon={<StopIcon />}
                                    onClick={() => onStop(false)}
                                    sx={{ height: 32, borderRadius: 1.5 }}
                                >
                                    {t('topbar.stop')}
                                </Button>
                            ) : (
                                <>
                                    <Button
                                        variant="outlined"
                                        size="small"
                                        startIcon={<PauseIcon />}
                                        onClick={onPause}
                                        sx={{ height: 32, borderRadius: 1.5 }}
                                    >
                                        {t('topbar.pause')}
                                    </Button>
                                    <Button
                                        variant="outlined"
                                        color="error"
                                        size="small"
                                        startIcon={<StopIcon />}
                                        onClick={() => onStop(false)}
                                        sx={{ height: 32, borderRadius: 1.5 }}
                                    >
                                        {t('topbar.stop')}
                                    </Button>
                                </>
                            )
                        ) : isPaused ? (
                            <>
                                <Button
                                    variant="contained"
                                    size="small"
                                    startIcon={<PlayArrowIcon />}
                                    onClick={onStart}
                                    sx={{ height: 32, borderRadius: 1.5 }}
                                >
                                    {t('topbar.resume')}
                                </Button>
                                <Button
                                    variant="outlined"
                                    color="error"
                                    size="small"
                                    startIcon={<StopIcon />}
                                    onClick={() => onStop(false)}
                                    sx={{ height: 32, borderRadius: 1.5 }}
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
                                sx={{ height: 32, borderRadius: 1.5 }}
                            >
                                {allowForceStop ? t('topbar.forceStop') : localizedStateLabel}
                            </Button>
                        ) : (
                            <Button
                                variant="contained"
                                size="small"
                                startIcon={<PlayArrowIcon />}
                                onClick={onStart}
                                sx={{ height: 32, borderRadius: 1.5 }}
                            >
                                {needsGroupConfig ? t('topbar.startAndScan') : t('topbar.startWatcher')}
                            </Button>
                        )}

                        <Tooltip title={t('topbar.moreActions')}>
                            <IconButton
                                size="small"
                                aria-label={t('topbar.moreActions')}
                                onClick={(e) => setMenuAnchor(e.currentTarget)}
                                sx={{ borderRadius: 1.5 }}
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
                        {!isSimple && (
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
                        )}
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

                    <Divider orientation="vertical" flexItem sx={{ my: 1.25 }} />

                    {/* App Utility Cluster: ID | EN + Help (?) + Theme + Optional Logout */}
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
                                sx={{ borderRadius: 1.5 }}
                            >
                                <HelpOutlineIcon fontSize="small" />
                            </IconButton>
                        </Tooltip>

                        <Tooltip title={mode === 'dark' ? t('topbar.switchToLight') : t('topbar.switchToDark')}>
                            <IconButton
                                size="small"
                                onClick={onToggleTheme}
                                aria-label="Toggle theme"
                                sx={{ borderRadius: 1.5 }}
                            >
                                {mode === 'dark' ? (
                                    <Brightness7Icon fontSize="small" />
                                ) : (
                                    <Brightness4Icon fontSize="small" />
                                )}
                            </IconButton>
                        </Tooltip>

                        {authRequired && onLogout && (
                            <Tooltip title={t('topbar.signOut')}>
                                <IconButton
                                    size="small"
                                    color="inherit"
                                    onClick={onLogout}
                                    aria-label={t('topbar.signOut')}
                                    sx={{ borderRadius: 1.5 }}
                                >
                                    <LogoutIcon fontSize="small" />
                                </IconButton>
                            </Tooltip>
                        )}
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
                        {onOpenCloudSetup && (
                            <MenuItem
                                onClick={() => {
                                    setHelpAnchor(null);
                                    onOpenCloudSetup();
                                }}
                            >
                                <ListItemIcon>
                                    <CloudQueueOutlinedIcon fontSize="small" color="info" />
                                </ListItemIcon>
                                <ListItemText
                                    primary={t('cloud.menuTitle')}
                                    secondary={t('cloud.menuDesc')}
                                    primaryTypographyProps={{ fontWeight: 600, fontSize: '0.84rem' }}
                                    secondaryTypographyProps={{ fontSize: '0.72rem' }}
                                />
                            </MenuItem>
                        )}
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
                </Stack>
            </Toolbar>
        </AppBar>
    );
}
