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
import TableRowsOutlinedIcon from '@mui/icons-material/TableRowsOutlined';
import VerifiedOutlinedIcon from '@mui/icons-material/VerifiedOutlined';
import { useUiMode } from '../context/UiModeContext';
import { useI18n } from '../i18n/I18nContext';

export type NavSection = 'dashboard' | 'kdmp' | 'batches' | 'inspector' | 'validated' | 'logs' | 'settings';

export const SIDEBAR_WIDTH_EXPANDED = 244;
export const SIDEBAR_WIDTH_COLLAPSED = 68;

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
    appVersion?: string;
    hasUpdate?: boolean;
    onOpenUpdates?: () => void;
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
    appVersion = '',
    hasUpdate = false,
    onOpenUpdates,
    onSelectSection,
    onToggleCollapse,
    onCloseMobile,
}: SidebarNavProps) {
    const theme = useTheme();
    const { t } = useI18n();
    const { isSimple } = useUiMode();
    const isDesktop = useMediaQuery(theme.breakpoints.up('md'));
    const effectiveCollapsed = isDesktop && collapsed;
    const width = effectiveCollapsed ? SIDEBAR_WIDTH_COLLAPSED : SIDEBAR_WIDTH_EXPANDED;

    const groups: Array<{ heading: string; items: NavItemDef[] }> = isSimple
        ? [
              {
                  heading: '',
                  items: [
                      {
                          id: 'dashboard',
                          label: t('simple.nav.home'),
                          helper: '',
                          icon: <DashboardOutlinedIcon />,
                      },
                      {
                          id: 'kdmp',
                          label: 'KDMP List',
                          helper: '',
                          icon: <TableRowsOutlinedIcon />,
                          badgeContent: needsReviewCount,
                          badgeColor: 'warning',
                      },
                      {
                          id: 'inspector',
                          label: 'WhatsApp Photos',
                          helper: '',
                          icon: <CloudDownloadOutlinedIcon />,
                          countLabel: batchesCount > 0 ? `${batchesCount}` : undefined,
                      },
                      {
                          id: 'settings',
                          label: t('simple.nav.settings'),
                          helper: '',
                          icon: <SettingsOutlinedIcon />,
                          badgeDot: needsGroupConfig,
                          badgeColor: 'warning',
                      },
                  ],
              },
          ]
        : [
        {
            heading: t('nav.group.overview'),
            items: [
                {
                    id: 'dashboard',
                    label: t('nav.dashboard'),
                    helper: t('nav.dashboard.helper'),
                    icon: <DashboardOutlinedIcon />,
                },
                {
                    id: 'kdmp',
                    label: 'KDMP List',
                    helper: 'Search 7,500+ KDMP rows, Drive link sync & Sheets export',
                    icon: <TableRowsOutlinedIcon />,
                },
            ],
        },
        {
            heading: t('nav.group.workflow'),
            items: [
                {
                    id: 'batches',
                    label: t('nav.batches'),
                    helper: t('nav.batches.helper'),
                    icon: <CloudDownloadOutlinedIcon />,
                    countLabel: batchesCount > 0 ? `${batchesCount}` : undefined,
                },
                {
                    id: 'inspector',
                    label: t('nav.inspector'),
                    helper: t('nav.inspector.helper'),
                    icon: <FactCheckOutlinedIcon />,
                    badgeContent: inspectorBadgeCount,
                    badgeColor: 'warning',
                },
                {
                    id: 'validated',
                    label: t('nav.validated'),
                    helper: t('nav.validated.helper'),
                    icon: <VerifiedOutlinedIcon />,
                    badgeContent: needsReviewCount,
                    badgeColor: 'warning',
                    countLabel: validatedFoldersCount > 0 ? `${validatedFoldersCount}` : undefined,
                },
            ],
        },
        {
            heading: t('nav.group.system'),
            items: [
                {
                    id: 'logs',
                    label: t('nav.logs'),
                    helper: t('nav.logs.helper'),
                    icon: <ReceiptLongOutlinedIcon />,
                    badgeContent: retryCount,
                    badgeColor: 'error',
                },
                {
                    id: 'settings',
                    label: t('nav.settings'),
                    helper: t('nav.settings.helper'),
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
                        {t('nav.workspace')}
                    </Typography>
                )}
                {isDesktop && (
                    <Tooltip title={collapsed ? t('nav.expandSidebar') : t('nav.collapseSidebar')} placement="right">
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
                                        data-tour={`nav-${item.id}`}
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

            {/* Quiet Version & Update Link Footer */}
            {appVersion && (
                <Box
                    sx={{
                        borderTop: 1,
                        borderColor: 'divider',
                        px: effectiveCollapsed ? 0.5 : 1.5,
                        py: 0.75,
                    }}
                >
                    <Tooltip
                        title={
                            hasUpdate
                                ? `v${appVersion} — Update available (click to open Settings)`
                                : `v${appVersion} — Click to check updates in Settings`
                        }
                        placement="right"
                    >
                        <ListItemButton
                            onClick={() => {
                                onOpenUpdates?.();
                                if (!isDesktop) onCloseMobile();
                            }}
                            sx={{
                                borderRadius: 1.5,
                                py: 0.45,
                                px: effectiveCollapsed ? 0.5 : 1,
                                justifyContent: effectiveCollapsed ? 'center' : 'space-between',
                                minHeight: 28,
                            }}
                        >
                            <Typography
                                variant="caption"
                                color="text.disabled"
                                sx={{ fontFamily: 'monospace', fontSize: '0.67rem', fontWeight: 600 }}
                                noWrap
                            >
                                {effectiveCollapsed ? `v${appVersion.split('.')[0]}` : `v${appVersion}`}
                            </Typography>
                            {hasUpdate && (
                                <Box
                                    sx={{
                                        width: 7,
                                        height: 7,
                                        borderRadius: '50%',
                                        bgcolor: 'warning.main',
                                        flexShrink: 0,
                                    }}
                                />
                            )}
                        </ListItemButton>
                    </Tooltip>
                </Box>
            )}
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
