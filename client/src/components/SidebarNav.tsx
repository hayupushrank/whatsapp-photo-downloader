import {
    Badge,
    Box,
    Divider,
    Drawer,
    IconButton,
    List,
    ListItemButton,
    ListItemIcon,
    ListItemText,
    Stack,
    Tooltip,
    Typography,
    useMediaQuery,
    useTheme,
} from '@mui/material';
import ChevronLeftIcon from '@mui/icons-material/ChevronLeft';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import DashboardOutlinedIcon from '@mui/icons-material/DashboardOutlined';
import FolderCopyOutlinedIcon from '@mui/icons-material/FolderCopyOutlined';
import ReceiptLongOutlinedIcon from '@mui/icons-material/ReceiptLongOutlined';
import SettingsOutlinedIcon from '@mui/icons-material/SettingsOutlined';
import VerifiedOutlinedIcon from '@mui/icons-material/VerifiedOutlined';

export type NavSection = 'dashboard' | 'batches' | 'validated' | 'logs';

export const SIDEBAR_WIDTH_EXPANDED = 232;
export const SIDEBAR_WIDTH_COLLAPSED = 68;

interface SidebarNavProps {
    activeSection: NavSection;
    collapsed: boolean;
    mobileOpen: boolean;
    batchesCount: number;
    validatedFoldersCount: number;
    needsReviewCount: number;
    retryCount: number;
    needsGroupConfig: boolean;
    onSelectSection: (section: NavSection) => void;
    onToggleCollapse: () => void;
    onCloseMobile: () => void;
    onOpenSettings: () => void;
}

export function SidebarNav({
    activeSection,
    collapsed,
    mobileOpen,
    batchesCount,
    validatedFoldersCount,
    needsReviewCount,
    retryCount,
    needsGroupConfig,
    onSelectSection,
    onToggleCollapse,
    onCloseMobile,
    onOpenSettings,
}: SidebarNavProps) {
    const theme = useTheme();
    const isDesktop = useMediaQuery(theme.breakpoints.up('md'));
    const effectiveCollapsed = isDesktop && collapsed;
    const width = effectiveCollapsed ? SIDEBAR_WIDTH_COLLAPSED : SIDEBAR_WIDTH_EXPANDED;

    const navItems: Array<{
        id: NavSection;
        label: string;
        icon: React.ReactNode;
        badgeContent?: number;
        badgeColor?: 'default' | 'primary' | 'warning' | 'error';
        subtitle?: string;
    }> = [
        {
            id: 'dashboard',
            label: 'Dashboard',
            icon: <DashboardOutlinedIcon />,
        },
        {
            id: 'batches',
            label: 'Batches',
            icon: <FolderCopyOutlinedIcon />,
            subtitle: batchesCount > 0 ? `${batchesCount}` : undefined,
        },
        {
            id: 'validated',
            label: 'Validated Folders',
            icon: <VerifiedOutlinedIcon />,
            badgeContent: needsReviewCount,
            badgeColor: 'warning',
            subtitle: validatedFoldersCount > 0 ? `${validatedFoldersCount}` : undefined,
        },
        {
            id: 'logs',
            label: 'Activity & Retries',
            icon: <ReceiptLongOutlinedIcon />,
            badgeContent: retryCount,
            badgeColor: 'error',
        },
    ];

    const drawerContent = (
        <Box
            sx={{
                height: '100%',
                display: 'flex',
                flexDirection: 'column',
                bgcolor: 'background.paper',
            }}
        >
            {/* Header / Collapse Toggle */}
            <Stack
                direction="row"
                alignItems="center"
                justifyContent={effectiveCollapsed ? 'center' : 'space-between'}
                sx={{
                    px: effectiveCollapsed ? 1 : 2,
                    py: 1.25,
                    minHeight: 56,
                    borderBottom: 1,
                    borderColor: 'divider',
                }}
            >
                {!effectiveCollapsed && (
                    <Typography variant="subtitle2" fontWeight={700} color="text.secondary" noWrap>
                        NAVIGATION
                    </Typography>
                )}
                {isDesktop && (
                    <Tooltip title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} placement="right">
                        <IconButton size="small" onClick={onToggleCollapse} aria-label="Toggle sidebar">
                            {collapsed ? <ChevronRightIcon fontSize="small" /> : <ChevronLeftIcon fontSize="small" />}
                        </IconButton>
                    </Tooltip>
                )}
            </Stack>

            {/* Primary Navigation */}
            <List sx={{ px: 1, py: 1.5, flex: 1 }}>
                {navItems.map((item) => {
                    const selected = activeSection === item.id;
                    const iconNode = item.badgeContent && item.badgeContent > 0 ? (
                        <Badge badgeContent={item.badgeContent} color={item.badgeColor || 'error'} max={99}>
                            {item.icon}
                        </Badge>
                    ) : (
                        item.icon
                    );

                    const button = (
                        <ListItemButton
                            key={item.id}
                            selected={selected}
                            onClick={() => {
                                onSelectSection(item.id);
                                if (!isDesktop) onCloseMobile();
                            }}
                            sx={{
                                borderRadius: 2,
                                mb: 0.5,
                                px: effectiveCollapsed ? 1.25 : 1.5,
                                justifyContent: effectiveCollapsed ? 'center' : 'flex-start',
                                '&.Mui-selected': {
                                    bgcolor: 'primary.main',
                                    color: 'primary.contrastText',
                                    '&:hover': { bgcolor: 'primary.dark' },
                                    '& .MuiListItemIcon-root': { color: 'primary.contrastText' },
                                    '& .MuiTypography-caption': { color: 'primary.contrastText', opacity: 0.9 },
                                },
                            }}
                        >
                            <ListItemIcon
                                sx={{
                                    minWidth: effectiveCollapsed ? 0 : 38,
                                    justifyContent: 'center',
                                    color: selected ? 'inherit' : 'text.secondary',
                                }}
                            >
                                {iconNode}
                            </ListItemIcon>
                            {!effectiveCollapsed && (
                                <ListItemText
                                    primary={item.label}
                                    primaryTypographyProps={{
                                        variant: 'body2',
                                        fontWeight: selected ? 700 : 500,
                                        noWrap: true,
                                    }}
                                />
                            )}
                            {!effectiveCollapsed && item.subtitle && (
                                <Typography
                                    variant="caption"
                                    color="text.secondary"
                                    sx={{ fontWeight: 700, fontVariantNumeric: 'tabular-nums', ml: 1 }}
                                >
                                    {item.subtitle}
                                </Typography>
                            )}
                        </ListItemButton>
                    );

                    return effectiveCollapsed ? (
                        <Tooltip key={item.id} title={item.label} placement="right">
                            {button}
                        </Tooltip>
                    ) : (
                        button
                    );
                })}
            </List>

            <Divider />

            {/* Footer Settings Shortcut */}
            <List sx={{ px: 1, py: 1 }}>
                {(() => {
                    const settingsBtn = (
                        <ListItemButton
                            onClick={() => {
                                onOpenSettings();
                                if (!isDesktop) onCloseMobile();
                            }}
                            sx={{
                                borderRadius: 2,
                                px: effectiveCollapsed ? 1.25 : 1.5,
                                justifyContent: effectiveCollapsed ? 'center' : 'flex-start',
                            }}
                        >
                            <ListItemIcon
                                sx={{
                                    minWidth: effectiveCollapsed ? 0 : 38,
                                    justifyContent: 'center',
                                    color: 'text.secondary',
                                }}
                            >
                                <Badge color="warning" variant="dot" invisible={!needsGroupConfig}>
                                    <SettingsOutlinedIcon />
                                </Badge>
                            </ListItemIcon>
                            {!effectiveCollapsed && (
                                <ListItemText
                                    primary="Settings"
                                    primaryTypographyProps={{ variant: 'body2', fontWeight: 500 }}
                                />
                            )}
                        </ListItemButton>
                    );

                    return effectiveCollapsed ? (
                        <Tooltip title="Settings" placement="right">
                            {settingsBtn}
                        </Tooltip>
                    ) : (
                        settingsBtn
                    );
                })()}
            </List>
        </Box>
    );

    if (!isDesktop) {
        return (
            <Drawer
                variant="temporary"
                open={mobileOpen}
                onClose={onCloseMobile}
                ModalProps={{ keepMounted: true }}
                slotProps={{
                    paper: {
                        sx: { width: SIDEBAR_WIDTH_EXPANDED, borderRadius: 0 },
                    },
                }}
            >
                {drawerContent}
            </Drawer>
        );
    }

    return (
        <Box
            component="nav"
            sx={{
                width,
                flexShrink: 0,
                transition: theme.transitions.create('width', {
                    easing: theme.transitions.easing.sharp,
                    duration: theme.transitions.duration.shorter,
                }),
                borderRight: 1,
                borderColor: 'divider',
                bgcolor: 'background.paper',
                position: 'sticky',
                top: 64,
                height: 'calc(100vh - 64px)',
                alignSelf: 'flex-start',
            }}
        >
            {drawerContent}
        </Box>
    );
}
