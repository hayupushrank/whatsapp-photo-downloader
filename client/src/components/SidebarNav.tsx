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
import CloudDownloadOutlinedIcon from '@mui/icons-material/CloudDownloadOutlined';
import DashboardOutlinedIcon from '@mui/icons-material/DashboardOutlined';
import FactCheckOutlinedIcon from '@mui/icons-material/FactCheckOutlined';
import ReceiptLongOutlinedIcon from '@mui/icons-material/ReceiptLongOutlined';
import SettingsOutlinedIcon from '@mui/icons-material/SettingsOutlined';
import VerifiedOutlinedIcon from '@mui/icons-material/VerifiedOutlined';

export type NavSection = 'dashboard' | 'batches' | 'inspector' | 'validated' | 'logs' | 'settings';

const SIDEBAR_WIDTH_EXPANDED = 244;
const SIDEBAR_WIDTH_COLLAPSED = 68;

interface SidebarNavProps {
    activeSection: NavSection;
    collapsed: boolean;
    mobileOpen: boolean;
    batchesCount: number;
    validatedFoldersCount: number;
    needsReviewCount: number;
    inspectorBadgeCount?: number;
    retryCount: number;
    needsGroupConfig: boolean;
    onSelectSection: (section: NavSection) => void;
    onToggleCollapse: () => void;
    onCloseMobile: () => void;
}

interface NavItemDef {
    id: NavSection;
    label: string;
    helper: string;
    icon: React.ReactNode;
    badgeContent?: number;
    badgeDot?: boolean;
    badgeColor?: 'default' | 'primary' | 'warning' | 'error';
    countLabel?: string;
}

export function SidebarNav({
    activeSection,
    collapsed,
    mobileOpen,
    batchesCount,
    validatedFoldersCount,
    needsReviewCount,
    inspectorBadgeCount = 0,
    retryCount,
    needsGroupConfig,
    onSelectSection,
    onToggleCollapse,
    onCloseMobile,
}: SidebarNavProps) {
    const theme = useTheme();
    const isDesktop = useMediaQuery(theme.breakpoints.up('md'));
    const effectiveCollapsed = isDesktop && collapsed;
    const width = effectiveCollapsed ? SIDEBAR_WIDTH_COLLAPSED : SIDEBAR_WIDTH_EXPANDED;

    const groups: Array<{ heading: string; items: NavItemDef[] }> = [
        {
            heading: 'OVERVIEW',
            items: [
                {
                    id: 'dashboard',
                    label: 'Overview',
                    helper: 'Pipeline, KPIs & village coverage map',
                    icon: <DashboardOutlinedIcon />,
                },
            ],
        },
        {
            heading: 'WORKFLOW',
            items: [
                {
                    id: 'batches',
                    label: '1. Downloads',
                    helper: 'Raw WhatsApp batch folders',
                    icon: <CloudDownloadOutlinedIcon />,
                    countLabel: batchesCount > 0 ? `${batchesCount}` : undefined,
                },
                {
                    id: 'inspector',
                    label: '2. Inspect & Validate',
                    helper: 'Review photos, GPS, SOP & Doc-1 rules',
                    icon: <FactCheckOutlinedIcon />,
                    badgeContent: inspectorBadgeCount,
                    badgeColor: 'warning',
                },
                {
                    id: 'validated',
                    label: '3. Validated Villages',
                    helper: 'Organized KDKMP village folders & manifests',
                    icon: <VerifiedOutlinedIcon />,
                    badgeContent: needsReviewCount,
                    badgeColor: 'warning',
                    countLabel: validatedFoldersCount > 0 ? `${validatedFoldersCount}` : undefined,
                },
            ],
        },
        {
            heading: 'SYSTEM',
            items: [
                {
                    id: 'logs',
                    label: 'Activity & Retries',
                    helper: 'Live logs and failed download queue',
                    icon: <ReceiptLongOutlinedIcon />,
                    badgeContent: retryCount,
                    badgeColor: 'error',
                },
                {
                    id: 'settings',
                    label: 'Settings',
                    helper: 'Groups, SOP AI, maps, Sheets & reset',
                    icon: <SettingsOutlinedIcon />,
                    badgeDot: needsGroupConfig,
                    badgeColor: 'warning',
                },
            ],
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
                    minHeight: 52,
                    borderBottom: 1,
                    borderColor: 'divider',
                }}
            >
                {!effectiveCollapsed && (
                    <Typography
                        variant="caption"
                        fontWeight={800}
                        color="text.secondary"
                        sx={{ letterSpacing: '0.08em' }}
                        noWrap
                    >
                        WORKSPACE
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

            {/* Pipeline-Grouped Navigation */}
            <Box sx={{ flex: 1, overflowY: 'auto', px: 1, py: 1 }}>
                {groups.map((group, groupIdx) => (
                    <Box key={group.heading} sx={{ mb: 1.25 }}>
                        {groupIdx > 0 && effectiveCollapsed && <Divider sx={{ my: 1 }} />}
                        {!effectiveCollapsed && (
                            <Typography
                                variant="caption"
                                color="text.disabled"
                                fontWeight={700}
                                sx={{
                                    display: 'block',
                                    px: 1.25,
                                    pt: groupIdx === 0 ? 0.25 : 1,
                                    pb: 0.5,
                                    fontSize: '0.66rem',
                                    letterSpacing: '0.08em',
                                }}
                            >
                                {group.heading}
                            </Typography>
                        )}
                        <List disablePadding>
                            {group.items.map((item) => {
                                const selected = activeSection === item.id;
                                const iconNode =
                                    item.badgeDot ? (
                                        <Badge color={item.badgeColor || 'warning'} variant="dot">
                                            {item.icon}
                                        </Badge>
                                    ) : item.badgeContent && item.badgeContent > 0 ? (
                                        <Badge
                                            badgeContent={item.badgeContent}
                                            color={item.badgeColor || 'error'}
                                            max={99}
                                        >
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
                                            py: 0.9,
                                            px: effectiveCollapsed ? 1.25 : 1.35,
                                            justifyContent: effectiveCollapsed ? 'center' : 'flex-start',
                                            '&.Mui-selected': {
                                                bgcolor: 'primary.main',
                                                color: 'primary.contrastText',
                                                '&:hover': { bgcolor: 'primary.dark' },
                                                '& .MuiListItemIcon-root': { color: 'primary.contrastText' },
                                                '& .MuiTypography-caption': {
                                                    color: 'primary.contrastText',
                                                    opacity: 0.88,
                                                },
                                            },
                                        }}
                                    >
                                        <ListItemIcon
                                            sx={{
                                                minWidth: effectiveCollapsed ? 0 : 36,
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
                                        {!effectiveCollapsed && item.countLabel && (
                                            <Typography
                                                variant="caption"
                                                color="text.secondary"
                                                sx={{ fontWeight: 700, fontVariantNumeric: 'tabular-nums', ml: 1 }}
                                            >
                                                {item.countLabel}
                                            </Typography>
                                        )}
                                    </ListItemButton>
                                );

                                return (
                                    <Tooltip
                                        key={item.id}
                                        title={effectiveCollapsed ? `${item.label} — ${item.helper}` : item.helper}
                                        placement="right"
                                        enterDelay={effectiveCollapsed ? 100 : 650}
                                    >
                                        {button}
                                    </Tooltip>
                                );
                            })}
                        </List>
                    </Box>
                ))}
            </Box>
        </Box>
    );

    if (isDesktop) {
        return (
            <Drawer
                variant="permanent"
                sx={{
                    width,
                    flexShrink: 0,
                    transition: theme.transitions.create('width', {
                        easing: theme.transitions.easing.sharp,
                        duration: theme.transitions.duration.shorter,
                    }),
                    '& .MuiDrawer-paper': {
                        width,
                        boxSizing: 'border-box',
                        top: 64,
                        height: 'calc(100vh - 64px)',
                        borderRight: 1,
                        borderColor: 'divider',
                        borderRadius: 0,
                        overflowX: 'hidden',
                        transition: theme.transitions.create('width', {
                            easing: theme.transitions.easing.sharp,
                            duration: theme.transitions.duration.shorter,
                        }),
                    },
                }}
            >
                {drawerContent}
            </Drawer>
        );
    }

    return (
        <Drawer
            variant="temporary"
            open={mobileOpen}
            onClose={onCloseMobile}
            ModalProps={{ keepMounted: true }}
            sx={{
                '& .MuiDrawer-paper': {
                    width: SIDEBAR_WIDTH_EXPANDED,
                    boxSizing: 'border-box',
                    borderRadius: 0,
                },
            }}
        >
            {drawerContent}
        </Drawer>
    );
}
