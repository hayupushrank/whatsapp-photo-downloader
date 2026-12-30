import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
    Alert,
    Box,
    CircularProgress,
    Container,
    CssBaseline,
    Paper,
    Snackbar,
    Stack,
    ThemeProvider,
    Typography,
    type PaletteMode,
} from '@mui/material';
import {
    checkForAppUpdate,
    clearActivityLogs,
    clearRetryQueue,
    deleteBatch,
    dismissRetryItem,
    fetchAppVersion,
    fetchAuthStatus,
    installAppUpdate,
    logoutSession,
    openActivityLogFile,
    openOutputFolder,
    openValidatedFolder,
    pauseWatcher,
    rescanHistory,
    retryFailed,
    runPhotoValidation,
    startWatcher,
    stopPhotoValidation,
    stopWatcher,
    syncBatchesWithDisk,
    updateSettings,
} from './api';
import HomeOutlinedIcon from '@mui/icons-material/HomeOutlined';
import { BatchesTable } from './components/BatchesTable';
import { CLOUD_SETUP_DONE_STORAGE_KEY, CloudSetupDialog } from './components/CloudSetupDialog';
import { DownloadByCaptionDialog } from './components/DownloadByCaptionDialog';
import { FloatingNoticeDock } from './components/FloatingNoticeDock';
import { GroupPickerDialog } from './components/GroupPickerDialog';
import { HelpDialog, type HelpDialogTab } from './components/HelpDialog';
import { ScanPreviewDialog } from './components/ScanPreviewDialog';
import { SimpleHomePage } from './components/home/SimpleHomePage';
import { LoginGate } from './components/LoginGate';
import { LogsAndRetryPanel } from './components/LogsAndRetryPanel';
import { SheetsExportDialog } from './components/SheetsExportDialog';
import { SidebarNav, type NavSection } from './components/SidebarNav';
import { SpotlightTour, TOUR_DONE_STORAGE_KEY } from './components/SpotlightTour';
import type { SettingsTabId } from './components/settings/SettingsPage';
import { TopAppBar, type BreadcrumbItem } from './components/TopAppBar';
import { ValidatedFoldersPanel } from './components/ValidatedFoldersPanel';
import { DEFAULT_GOOGLE_SHEETS } from './constants/defaults';
import { useWatcherStream } from './hooks/useWatcherStream';
import { useUiMode } from './context/UiModeContext';
import { useI18n } from './i18n/I18nContext';
import { buildAppTheme } from './theme';
import type { BatchSummary, InspectorStatusFilter, InspectorTarget, Settings, UpdateCheckInfo } from './types';
import { lazyWithRetry } from './utils/lazyWithRetry';

const DashboardPage = lazyWithRetry(() => import('./components/dashboard/DashboardPage'));
const KdmpListPage = lazyWithRetry(() => import('./components/kdmp/KdmpListPage'));
const InspectorPage = lazyWithRetry(() => import('./components/inspector/InspectorPage'));
const ValidationWorkspace = lazyWithRetry(() => import('./components/validation/ValidationWorkspace'));
const ReportPage = lazyWithRetry(() => import('./components/ReportPage'));
const SettingsPage = lazyWithRetry(() => import('./components/settings/SettingsPage'));
const DevConfigPage = lazyWithRetry(() => import('./components/dev/DevConfigPage'));

const DEV_HASH = '#/__dev';

const THEME_STORAGE_KEY = 'wa-drive-batcher-theme-mode';
const SIDEBAR_COLLAPSED_KEY = 'wa-drive-batcher-sidebar-collapsed';
const ACTIVE_SECTION_KEY = 'wa-drive-batcher-active-section';
const VALID_SECTIONS: NavSection[] = [
    'dashboard',
    'batches',
    'validation',
    'inspect',
    'inspector',
    'kdmp',
    'report',
    'validated',
    'logs',
    'settings',
];

function getInitialActiveSection(): NavSection {
    try {
        const stored = window.sessionStorage.getItem(ACTIVE_SECTION_KEY) as NavSection | null;
        if (stored && VALID_SECTIONS.includes(stored)) return stored;
    } catch {
        // Ignore storage errors
    }
    return 'dashboard';
}

function getInitialThemeMode(): PaletteMode {
    try {
        const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
        if (stored === 'dark' || stored === 'light') return stored;
    } catch {
        // Ignore storage errors
    }
    return 'light';
}

function getInitialSidebarCollapsed(): boolean {
    try {
        return window.localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === 'true';
    } catch {
        return false;
    }
}

export function App() {
    const { t } = useI18n();
    const { isSimple } = useUiMode();
    const [mode, setMode] = useState<PaletteMode>(getInitialThemeMode);
    const [activeSection, setActiveSection] = useState<NavSection>(getInitialActiveSection);
    const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(getInitialSidebarCollapsed);
    const [mobileNavOpen, setMobileNavOpen] = useState(false);
    const [validationIntent, setValidationIntent] = useState<{
        view: 'workspace' | 'table';
        exceptionsOnly: boolean;
        nonce: number;
    }>({ view: 'table', exceptionsOnly: false, nonce: 0 });
    const [tourOpen, setTourOpen] = useState(false);
    const [cloudSetupOpen, setCloudSetupOpen] = useState(false);
    const [cloudSetupChecked, setCloudSetupChecked] = useState(false);
    const [helpDialog, setHelpDialog] = useState<{ open: boolean; tab: HelpDialogTab }>({
        open: false,
        tab: 'workflow',
    });

    useEffect(() => {
        try {
            window.sessionStorage.setItem(ACTIVE_SECTION_KEY, activeSection);
        } catch {
            // Ignore storage errors
        }
    }, [activeSection]);

    // When switching from Advanced -> Simple while on an Advanced-only route, return to Home cleanly
    useEffect(() => {
        if (isSimple && (activeSection === 'validated' || activeSection === 'logs')) {
            setActiveSection('dashboard');
        }
    }, [isSimple, activeSection]);

    const [batchDrill, setBatchDrill] = useState<{ group: string; search: string; nonce: number }>({
        group: '',
        search: '',
        nonce: 0,
    });
    const [validatedDrill, setValidatedDrill] = useState<{ search: string; nonce: number }>({
        search: '',
        nonce: 0,
    });
    const [inspectorTarget, setInspectorTarget] = useState<InspectorTarget>({
        nonce: 0,
    });
    const [inspectorBreadcrumb, setInspectorBreadcrumb] = useState<{ label: string; mono?: boolean } | null>(null);
    const [activeSettingsTab, setActiveSettingsTab] = useState<SettingsTabId>('groups');
    const [settingsNav, setSettingsNav] = useState<{ tab: SettingsTabId; nonce: number }>({
        tab: 'groups',
        nonce: 0,
    });

    const [authState, setAuthState] = useState<{
        checked: boolean;
        authRequired: boolean;
        authenticated: boolean;
    }>({ checked: false, authRequired: false, authenticated: false });

    const maybeStartFirstTimeTour = useCallback(() => {
        let alreadyDone = false;
        try {
            alreadyDone = window.localStorage.getItem(TOUR_DONE_STORAGE_KEY) === '1';
        } catch {
            alreadyDone = true;
        }
        if (!alreadyDone) {
            window.setTimeout(() => setTourOpen(true), 350);
        }
    }, []);

    // First-time onboarding check runs below once `snapshot` is initialized.

    const handleCompleteCloudSetup = useCallback(
        (shouldStartTour: boolean) => {
            try {
                window.localStorage.setItem(CLOUD_SETUP_DONE_STORAGE_KEY, '1');
            } catch {
                // Ignore storage errors
            }
            setCloudSetupOpen(false);
            if (shouldStartTour) {
                maybeStartFirstTimeTour();
            }
        },
        [maybeStartFirstTimeTour]
    );
    const [groupPickerOpen, setGroupPickerOpen] = useState(false);
    const [captionDialogOpen, setCaptionDialogOpen] = useState(false);
    const [syncingDisk, setSyncingDisk] = useState(false);
    const prevStateRef = useRef<string | null>(null);
    const [sheetsExportDialog, setSheetsExportDialog] = useState<{
        open: boolean;
        batch: BatchSummary | null;
        filteredBatchIds: string[];
    }>({ open: false, batch: null, filteredBatchIds: [] });
    const [toast, setToast] = useState<{ open: boolean; message: string; severity: 'success' | 'error' | 'info' }>({
        open: false,
        message: '',
        severity: 'info',
    });
    const [updateInfo, setUpdateInfo] = useState<UpdateCheckInfo | null>(null);
    const [updateDismissed, setUpdateDismissed] = useState(false);
    const [installingUpdate, setInstallingUpdate] = useState(false);
    const [appVersion, setAppVersion] = useState('');
    const [isDevRoute, setIsDevRoute] = useState<boolean>(() => window.location.hash === DEV_HASH);

    useEffect(() => {
        const onHashChange = () => setIsDevRoute(window.location.hash === DEV_HASH);
        window.addEventListener('hashchange', onHashChange);
        return () => window.removeEventListener('hashchange', onHashChange);
    }, []);

    // Silent background version fetch + release check 4 seconds after startup
    useEffect(() => {
        if (!authState.checked || (authState.authRequired && !authState.authenticated)) return;
        fetchAppVersion()
            .then((r) => setAppVersion(r.version))
            .catch(() => {});
        const timer = window.setTimeout(() => {
            checkForAppUpdate(false)
                .then((res) => {
                    if (res && res.updateAvailable) setUpdateInfo(res);
                })
                .catch(() => {});
        }, 4000);
        return () => window.clearTimeout(timer);
    }, [authState.checked, authState.authRequired, authState.authenticated]);

    useEffect(() => {
        let cancelled = false;
        fetchAuthStatus()
            .then((res) => {
                if (!cancelled) {
                    setAuthState({
                        checked: true,
                        authRequired: Boolean(res.authRequired),
                        authenticated: Boolean(res.authenticated),
                    });
                }
            })
            .catch(() => {
                if (!cancelled) {
                    setAuthState({ checked: true, authRequired: false, authenticated: true });
                }
            });
        return () => {
            cancelled = true;
        };
    }, []);

    useEffect(() => {
        const handleExpired = () => {
            setAuthState((prev) =>
                prev.authRequired ? { ...prev, authenticated: false } : prev
            );
        };
        window.addEventListener('wa:auth-expired', handleExpired);
        return () => window.removeEventListener('wa:auth-expired', handleExpired);
    }, []);

    const { snapshot, logs, streamHealth, kdmpRevision } = useWatcherStream(authState.checked && authState.authenticated);
    const theme = useMemo(() => buildAppTheme(mode), [mode]);

    const handleLogout = useCallback(() => {
        void (async () => {
            await logoutSession().catch(() => {});
            setAuthState((prev) => ({ ...prev, authenticated: false }));
        })();
    }, []);

    // Auto-open the Group Picker modal whenever the watcher enters 'Selecting Groups'
    useEffect(() => {
        const nextState = snapshot?.runtime.state ?? null;
        if (nextState === 'Selecting Groups' && prevStateRef.current !== 'Selecting Groups') {
            setGroupPickerOpen(true);
        }
        prevStateRef.current = nextState;
    }, [snapshot?.runtime.state]);

    const showToast = useCallback((message: string, severity: 'success' | 'error' | 'info' = 'success') => {
        setToast({ open: true, message, severity });
    }, []);

    const handleInstallUpdate = useCallback(() => {
        void (async () => {
            setInstallingUpdate(true);
            try {
                const res = await installAppUpdate();
                showToast(res.message || 'Downloading update and restarting safely…', 'info');
            } catch (err: unknown) {
                setInstallingUpdate(false);
                showToast(err instanceof Error ? err.message : 'Update install failed', 'error');
            }
        })();
    }, [showToast]);

    const handleToggleTheme = useCallback(() => {
        setMode((prev) => {
            const next = prev === 'light' ? 'dark' : 'light';
            try {
                window.localStorage.setItem(THEME_STORAGE_KEY, next);
            } catch {
                // Ignore
            }
            return next;
        });
    }, []);

    const handleToggleSidebar = useCallback(() => {
        setSidebarCollapsed((prev) => {
            const next = !prev;
            try {
                window.localStorage.setItem(SIDEBAR_COLLAPSED_KEY, String(next));
            } catch {
                // Ignore
            }
            return next;
        });
    }, []);

    const handleDrillToBatches = useCallback((options?: { group?: string; search?: string }) => {
        setBatchDrill((prev) => ({
            group: options?.group || '',
            search: options?.search || '',
            nonce: prev.nonce + 1,
        }));
        setActiveSection('batches');
    }, []);

    const handleDrillToValidated = useCallback((search?: string) => {
        setValidatedDrill((prev) => ({
            search: search || '',
            nonce: prev.nonce + 1,
        }));
        setActiveSection('validated');
    }, []);

    const handleInspectPhoto = useCallback(
        (options: { batchId?: string; filename?: string; statusFilter?: InspectorStatusFilter }) => {
            setInspectorTarget((prev) => ({
                batchId: options.batchId,
                filename: options.filename,
                statusFilter: options.statusFilter,
                nonce: prev.nonce + 1,
            }));
            setActiveSection('inspector');
        },
        []
    );

    const handleOpenSettings = useCallback((tab: SettingsTabId = 'groups') => {
        setSettingsNav((prev) => ({ tab, nonce: prev.nonce + 1 }));
        setActiveSection('settings');
    }, []);

    const runAction = useCallback(
        async (
            fn: () => Promise<{ ok?: boolean; message?: string; path?: string; retried?: number; succeeded?: number }>,
            fallbackMsg: string
        ) => {
            try {
                const res = await fn();
                showToast(res.message || (res.path ? `Opened ${res.path}` : fallbackMsg), 'success');
            } catch (err: unknown) {
                showToast(err instanceof Error ? err.message : 'Action failed', 'error');
            }
        },
        [showToast]
    );

    const handleSaveSettings = useCallback(
        async (patch: Partial<Settings>) => {
            try {
                await updateSettings(patch);
                showToast('Settings saved cleanly.', 'success');
            } catch (err: unknown) {
                showToast(err instanceof Error ? err.message : 'Failed to save settings', 'error');
                throw err;
            }
        },
        [showToast]
    );

    // First-time onboarding: prompt optional Google Drive & Sheets setup BEFORE Spotlight Tour
    useEffect(() => {
        if (!authState.checked) return;
        if (authState.authRequired && !authState.authenticated) return;
        if (!snapshot || cloudSetupChecked) return;

        let setupDone = false;
        try {
            setupDone = window.localStorage.getItem(CLOUD_SETUP_DONE_STORAGE_KEY) === '1';
        } catch {
            setupDone = true;
        }
        const sheets = snapshot.settings.googleSheets;
        const alreadyConfigured = Boolean(
            sheets?.webAppUrl?.trim() ||
                sheets?.driveSourceUrl?.trim() ||
                sheets?.driveParentFolderId?.trim()
        );
        setCloudSetupChecked(true);

        if (!setupDone && !alreadyConfigured) {
            const timer = window.setTimeout(() => setCloudSetupOpen(true), 500);
            return () => window.clearTimeout(timer);
        }
        const tourTimer = window.setTimeout(maybeStartFirstTimeTour, 300);
        return () => window.clearTimeout(tourTimer);
    }, [authState.checked, authState.authRequired, authState.authenticated, snapshot, cloudSetupChecked, maybeStartFirstTimeTour]);

    const handleSaveCloudSetup = useCallback(
        async (
            patch: Partial<NonNullable<Settings['googleSheets']>>,
            nextDriveSyncFolder?: string
        ) => {
            const currentSheets = snapshot?.settings.googleSheets ?? {};
            await handleSaveSettings({
                ...(nextDriveSyncFolder ? { driveSyncFolder: nextDriveSyncFolder } : {}),
                googleSheets: {
                    ...DEFAULT_GOOGLE_SHEETS,
                    ...currentSheets,
                    ...patch,
                },
            });
            handleCompleteCloudSetup(true);
        },
        [snapshot?.settings.googleSheets, handleSaveSettings, handleCompleteCloudSetup]
    );

    const handleOpenBatchFolder = useCallback(
        (batch: BatchSummary) => {
            void runAction(
                () => openOutputFolder({ batchId: batch.batchId, folderName: batch.folderName }),
                `Opened ${batch.folderName}`
            );
        },
        [runAction]
    );

    const handleSyncDisk = useCallback(async () => {
        setSyncingDisk(true);
        try {
            const res = await syncBatchesWithDisk();
            showToast(res.message || 'Disk sync completed.', res.changed ? 'success' : 'info');
        } catch (err: unknown) {
            showToast(err instanceof Error ? err.message : 'Disk sync failed', 'error');
        } finally {
            setSyncingDisk(false);
        }
    }, [showToast]);

    const handleDeleteBatch = useCallback(
        async (batch: BatchSummary, deleteFiles: boolean) => {
            try {
                const res = await deleteBatch(batch.batchId, deleteFiles);
                showToast(
                    res.message ||
                        (deleteFiles
                            ? `Deleted ${batch.folderName} from disk and list.`
                            : `Removed ${batch.folderName} from list.`),
                    'success'
                );
            } catch (err: unknown) {
                showToast(err instanceof Error ? err.message : 'Failed to delete batch', 'error');
                throw err;
            }
        },
        [showToast]
    );

    const handleRetryOne = useCallback(
        (id: string) => {
            void (async () => {
                try {
                    const res = await retryFailed(id);
                    showToast(
                        res.succeeded ? 'Item recovered!' : 'Retry still failed — check logs.',
                        res.succeeded ? 'success' : 'error'
                    );
                } catch (err: unknown) {
                    showToast(err instanceof Error ? err.message : 'Retry failed', 'error');
                }
            })();
        },
        [showToast]
    );

    const handleDismissOne = useCallback(
        (id: string) => {
            void runAction(() => dismissRetryItem(id), 'Removed item from Retry Queue.');
        },
        [runAction]
    );

    const handleClearRetryQueue = useCallback(
        (mode: 'all' | 'permanent') => {
            void runAction(
                () => clearRetryQueue(mode),
                mode === 'permanent' ? 'Cleared permanent failures.' : 'Cleared Retry Queue.'
            );
        },
        [runAction]
    );

    const handleClearLogs = useCallback(() => {
        void runAction(clearActivityLogs, 'Cleared Activity Log panel (saved in data/txt.log).');
    }, [runAction]);

    const handleOpenLogFile = useCallback(() => {
        void runAction(openActivityLogFile, 'Opened data/txt.log.');
    }, [runAction]);

    const handleOpenSheetsExport = useCallback(
        (options: { batch: BatchSummary | null; filteredBatchIds: string[] }) => {
            setSheetsExportDialog({
                open: true,
                batch: options.batch,
                filteredBatchIds: options.filteredBatchIds,
            });
        },
        []
    );

    const handleStart = useCallback(() => {
        void (async () => {
            try {
                const res = await startWatcher();
                showToast(res.message || 'Watcher started.', 'success');
                if (res.selectingGroups) {
                    setGroupPickerOpen(true);
                }
            } catch (err: unknown) {
                showToast(err instanceof Error ? err.message : 'Start failed', 'error');
            }
        })();
    }, [showToast]);

    const handleValidatePhotos = useCallback(
        (options?: { batchIds?: string[]; onlyNeedsReview?: boolean }) => {
            void runAction(() => runPhotoValidation(options), 'Photo validation complete.');
        },
        [runAction]
    );

    const handleStopValidation = useCallback(() => {
        void runAction(stopPhotoValidation, 'Stopping validation...');
    }, [runAction]);

    const handleOpenValidatedFolder = useCallback(
        (folderName?: string) => {
            void runAction(() => openValidatedFolder(folderName), 'Opened validated folder.');
        },
        [runAction]
    );

    const pendingValidationCount = useMemo(() => {
        const list = snapshot?.batches ?? [];
        return list.reduce((sum, b) => {
            const done = (b.validatedCount || 0) + (b.needsReviewCount || 0) + (b.rejectedCount || 0);
            return sum + Math.max(0, (b.photoCount || 0) - done);
        }, 0);
    }, [snapshot?.batches]);

    const validatedFolders = snapshot?.validatedFolders ?? [];
    const needsReviewTotal = useMemo(
        () =>
            validatedFolders
                .filter((f) => f.status === 'needs_review')
                .reduce((sum, f) => sum + f.photoCount, 0),
        [validatedFolders]
    );
    const rejectedTotal = useMemo(
        () =>
            validatedFolders
                .filter((f) => f.status === 'rejected')
                .reduce((sum, f) => sum + f.photoCount, 0),
        [validatedFolders]
    );
    const inspectorBadgeCount = needsReviewTotal + rejectedTotal;

    const enabledGroupCount = (snapshot?.settings.groups || []).filter((g) => g.enabled).length;
    const needsGroupConfig = Boolean(snapshot && enabledGroupCount === 0 && !snapshot.settings.groupName?.trim());

    const isBackendStale = useMemo(() => {
        if (!snapshot) return false;
        const caps = snapshot.runtime.apiCapabilities;
        if (!Array.isArray(caps) || !caps.includes('factoryReset') || !caps.includes('inspector')) {
            return true;
        }
        const serverBootMs = snapshot.runtime.startedAt ? Date.parse(snapshot.runtime.startedAt) : NaN;
        const clientBuildMs = typeof __CLIENT_BUILD_TIME__ === 'string' ? Date.parse(__CLIENT_BUILD_TIME__) : NaN;
        if (Number.isFinite(serverBootMs) && Number.isFinite(clientBuildMs)) {
            // Allow 10s grace for dev builds/clock skew
            return serverBootMs + 10000 < clientBuildMs;
        }
        return false;
    }, [snapshot]);

    const breadcrumbs = useMemo<BreadcrumbItem[]>(() => {
        const homeCrumb: BreadcrumbItem = {
            id: 'home',
            label: isSimple ? t('simple.nav.home') : t('nav.dashboard'),
            icon: <HomeOutlinedIcon sx={{ fontSize: '0.98rem' }} />,
            onClick: activeSection !== 'dashboard' ? () => setActiveSection('dashboard') : undefined,
        };
        if (activeSection === 'dashboard') {
            return [homeCrumb];
        }

        const sectionLabels: Record<Exclude<NavSection, 'dashboard'>, string> = {
            batches: 'Download',
            validation: 'Validation',
            inspect: 'Validation',
            inspector: 'Validation',
            kdmp: 'Validation',
            report: 'Report',
            validated: isSimple ? t('simple.nav.folders') : t('nav.validated'),
            logs: t('nav.logs'),
            settings: isSimple ? t('simple.nav.settings') : t('nav.settings'),
        };

        const items: BreadcrumbItem[] = [homeCrumb];

        if (activeSection === 'validation') {
            items.push({ id: 'validation', label: sectionLabels.validation });
        } else if (activeSection === 'kdmp') {
            items.push({ id: 'kdmp', label: sectionLabels.kdmp });
        } else if (activeSection === 'inspect') {
            items.push({ id: 'inspect', label: sectionLabels.inspect });
        } else if (activeSection === 'report') {
            items.push({ id: 'report', label: sectionLabels.report });
        } else if (activeSection === 'batches') {
            const sub = batchDrill.group || batchDrill.search;
            items.push({
                id: 'batches',
                label: sectionLabels.batches,
                onClick: sub
                    ? () => setBatchDrill((prev) => ({ group: '', search: '', nonce: prev.nonce + 1 }))
                    : undefined,
            });
            if (sub) items.push({ id: 'batches-sub', label: sub });
        } else if (activeSection === 'inspector') {
            items.push({
                id: 'inspector',
                label: sectionLabels.inspector,
                onClick: inspectorBreadcrumb
                    ? () => setInspectorTarget((prev) => ({ statusFilter: 'all', nonce: prev.nonce + 1 }))
                    : undefined,
            });
            if (inspectorBreadcrumb) {
                items.push({
                    id: 'inspector-sub',
                    label: inspectorBreadcrumb.label,
                    mono: inspectorBreadcrumb.mono,
                });
            }
        } else if (activeSection === 'validated') {
            const sub = validatedDrill.search;
            items.push({
                id: 'validated',
                label: sectionLabels.validated,
                onClick: sub
                    ? () => setValidatedDrill((prev) => ({ search: '', nonce: prev.nonce + 1 }))
                    : undefined,
            });
            if (sub) items.push({ id: 'validated-sub', label: sub, mono: true });
        } else if (activeSection === 'logs') {
            items.push({ id: 'logs', label: sectionLabels.logs });
        } else if (activeSection === 'settings') {
            if (isSimple) {
                items.push({ id: 'settings', label: sectionLabels.settings });
            } else {
                const tabLabels: Record<SettingsTabId, string> = {
                    groups: t('settings.tab.groups'),
                    naming: t('settings.tab.naming'),
                    sop: t('settings.tab.sop'),
                    validation: t('settings.tab.validation'),
                    system: t('settings.tab.system'),
                };
                items.push({
                    id: 'settings',
                    label: sectionLabels.settings,
                    onClick:
                        activeSettingsTab !== 'groups'
                            ? () => handleOpenSettings('groups')
                            : undefined,
                });
                items.push({
                    id: `settings-${activeSettingsTab}`,
                    label: tabLabels[activeSettingsTab] || activeSettingsTab,
                });
            }
        }
        return items;
    }, [
        activeSection,
        activeSettingsTab,
        batchDrill.group,
        batchDrill.search,
        handleOpenSettings,
        inspectorBreadcrumb,
        isSimple,
        t,
        validatedDrill.search,
    ]);

    const sheetsConfigured = Boolean(snapshot?.settings.googleSheets?.webAppUrl?.trim());
    const kdmpMasterSheetName = snapshot?.settings.googleSheets?.kdmpMasterSheetName || '';
    const kdmpDriveSourceUrl = snapshot?.settings.googleSheets?.driveSourceUrl || '';
    const handleOpenKdmpSettings = useCallback(() => handleOpenSettings('system'), [handleOpenSettings]);

    return (
        <ThemeProvider theme={theme}>
            <CssBaseline />
            {isDevRoute ? (
                <Suspense
                    fallback={
                        <Box sx={{ p: 6, textAlign: 'center' }}>
                            <CircularProgress size={28} />
                        </Box>
                    }
                >
                    <DevConfigPage
                        onExit={() => {
                            window.location.hash = '';
                            setIsDevRoute(false);
                        }}
                    />
                </Suspense>
            ) : authState.checked && authState.authRequired && !authState.authenticated ? (
                <LoginGate
                    onAuthenticated={() =>
                        setAuthState((prev) => ({ ...prev, authenticated: true }))
                    }
                />
            ) : (
                <Box sx={{ minHeight: '100vh', bgcolor: 'background.default', display: 'flex', flexDirection: 'column' }}>
                    <TopAppBar
                        snapshot={snapshot}
                        streamHealth={streamHealth}
                        mode={mode}
                        sidebarCollapsed={sidebarCollapsed}
                        breadcrumbs={breadcrumbs}
                        onNavigateHome={() => setActiveSection('dashboard')}
                        onToggleTheme={handleToggleTheme}
                        onToggleMobileNav={() => setMobileNavOpen((prev) => !prev)}
                        onOpenGroupPicker={() => setGroupPickerOpen(true)}
                        onStart={handleStart}
                        onPause={() => void runAction(pauseWatcher, 'Pause requested.')}
                        onStop={(force) =>
                            void runAction(
                                () => stopWatcher(Boolean(force)),
                                force ? 'Watcher force-stopped cleanly.' : 'Watcher stopped.'
                            )
                        }
                        onRescan={() => void runAction(rescanHistory, 'Full history rescan started.')}
                        onOpenFolder={() => void runAction(() => openOutputFolder(), 'Opened output folder.')}
                        onStartTour={() => setTourOpen(true)}
                        onOpenCloudSetup={() => setCloudSetupOpen(true)}
                        onOpenHelp={(tab) => setHelpDialog({ open: true, tab })}
                        authRequired={authState.authRequired}
                        onLogout={handleLogout}
                    />

                    <Box sx={{ display: 'flex', flex: 1, minWidth: 0 }}>
                        <SidebarNav
                            activeSection={activeSection}
                            collapsed={sidebarCollapsed}
                            mobileOpen={mobileNavOpen}
                            batchesCount={snapshot?.batches.length ?? 0}
                            validatedFoldersCount={validatedFolders.length}
                            needsReviewCount={needsReviewTotal}
                            inspectorBadgeCount={inspectorBadgeCount}
                            retryCount={snapshot?.retryQueue.length ?? 0}
                            needsGroupConfig={needsGroupConfig}
                            appVersion={appVersion || updateInfo?.currentVersion || ''}
                            hasUpdate={Boolean(updateInfo?.updateAvailable)}
                            onOpenUpdates={() => handleOpenSettings('system')}
                            onSelectSection={setActiveSection}
                            onToggleCollapse={handleToggleSidebar}
                            onCloseMobile={() => setMobileNavOpen(false)}
                        />

                        {(() => {
                        const isViewportLocked =
                            activeSection === 'validation' ||
                            activeSection === 'inspect' ||
                            activeSection === 'inspector' ||
                            activeSection === 'logs';
                        return (
                        <Box
                            component="main"
                            sx={{
                                flex: 1,
                                minWidth: 0,
                                ...(isViewportLocked
                                    ? {
                                          height: { md: 'calc(100vh - 64px)' },
                                          overflow: { md: 'hidden' },
                                          display: 'flex',
                                          flexDirection: 'column',
                                      }
                                    : {}),
                            }}
                        >
                            <Container
                                maxWidth={false}
                                sx={{
                                    maxWidth: '100%',
                                    mx: 'auto',
                                    px: isViewportLocked
                                        ? { xs: 1, sm: 1.25 }
                                        : { xs: 1.5, sm: 2.5, lg: 3.5 },
                                    py: isViewportLocked ? 1 : 2.5,
                                    ...(isViewportLocked
                                        ? {
                                              flex: 1,
                                              minHeight: 0,
                                              display: 'flex',
                                              flexDirection: 'column',
                                              overflow: { md: 'hidden' },
                                          }
                                        : {}),
                                }}
                            >
                                <Stack
                                    spacing={isViewportLocked ? 1 : 2.25}
                                    sx={
                                        isViewportLocked
                                            ? { flex: 1, minHeight: 0, overflow: { md: 'hidden' } }
                                            : undefined
                                    }
                                >
                                    {activeSection === 'dashboard' &&
                                        (isSimple ? (
                                            <SimpleHomePage
                                                snapshot={snapshot}
                                                pendingValidationCount={pendingValidationCount}
                                                needCheckCount={needsReviewTotal}
                                                villageFolderCount={
                                                    validatedFolders.filter((f) => f.status === 'validated').length
                                                }
                                                validating={Boolean(snapshot?.runtime.validation?.running)}
                                                onStartWatcher={handleStart}
                                                onOpenGroupPicker={() => setGroupPickerOpen(true)}
                                                onOpenCaptionDownload={() => setCaptionDialogOpen(true)}
                                                onValidatePending={() => handleValidatePhotos()}
                                                onGoToInspect={() => {
                                                    setValidationIntent((prev) => ({
                                                        view: 'workspace',
                                                        exceptionsOnly: false,
                                                        nonce: prev.nonce + 1,
                                                    }));
                                                    setActiveSection('validation');
                                                }}
                                                onGoToValidateExceptions={() => {
                                                    setValidationIntent((prev) => ({
                                                        view: 'workspace',
                                                        exceptionsOnly: true,
                                                        nonce: prev.nonce + 1,
                                                    }));
                                                    setActiveSection('validation');
                                                }}
                                                onGoToKdmp={() => {
                                                    setValidationIntent((prev) => ({
                                                        view: 'table',
                                                        exceptionsOnly: false,
                                                        nonce: prev.nonce + 1,
                                                    }));
                                                    setActiveSection('validation');
                                                }}
                                                onOpenValidatedFolder={() => handleOpenValidatedFolder()}
                                                onGoToReport={() => setActiveSection('report')}
                                                onOpenSettings={() => {
                                                    handleOpenSettings('groups');
                                                    window.setTimeout(() => {
                                                        document
                                                            .getElementById('advanced-mode-card')
                                                            ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                                                    }, 180);
                                                }}
                                                onNotify={showToast}
                                            />
                                        ) : (
                                            <Suspense
                                                fallback={
                                                    <Paper sx={{ p: 6, textAlign: 'center' }}>
                                                        <CircularProgress size={28} />
                                                        <Typography variant="body2" color="text.secondary" sx={{ mt: 1.5 }}>
                                                            Loading analytics overview…
                                                        </Typography>
                                                    </Paper>
                                                }
                                            >
                                                <DashboardPage
                                                    snapshot={snapshot}
                                                    onOpenGroupPicker={() => setGroupPickerOpen(true)}
                                                    onStartWatcher={handleStart}
                                                    onDrillToBatches={handleDrillToBatches}
                                                    onDrillToInspector={() => setActiveSection('inspector')}
                                                    onDrillToValidated={handleDrillToValidated}
                                                    onDrillToKdmp={() => setActiveSection('kdmp')}
                                                    onValidatePending={() => handleValidatePhotos()}
                                                    validating={Boolean(snapshot?.runtime.validation?.running)}
                                                    onOpenSheetsExport={() => setActiveSection('report')}
                                                />
                                            </Suspense>
                                        ))}

                                    {activeSection === 'validation' && (
                                        <Suspense
                                            fallback={
                                                <Paper sx={{ p: 6, textAlign: 'center' }}>
                                                    <CircularProgress size={28} />
                                                    <Typography variant="body2" color="text.secondary" sx={{ mt: 1.5 }}>
                                                        Loading Validation workspace…
                                                    </Typography>
                                                </Paper>
                                            }
                                        >
                                            <ValidationWorkspace
                                                sheetsConfigured={sheetsConfigured}
                                                defaultMasterSheetName={kdmpMasterSheetName}
                                                defaultDriveSourceUrl={kdmpDriveSourceUrl}
                                                kdmpRevision={kdmpRevision}
                                                pendingValidationCount={pendingValidationCount}
                                                validating={Boolean(snapshot?.runtime.validation?.running)}
                                                initialView={validationIntent.view}
                                                initialExceptionsOnly={validationIntent.exceptionsOnly}
                                                intentNonce={validationIntent.nonce}
                                                onValidatePending={() => handleValidatePhotos()}
                                                onOpenSettings={handleOpenKdmpSettings}
                                                onNotify={showToast}
                                            />
                                        </Suspense>
                                    )}

                                    {activeSection === 'kdmp' && (
                                        <Suspense
                                            fallback={
                                                <Paper sx={{ p: 6, textAlign: 'center' }}>
                                                    <CircularProgress size={28} />
                                                    <Typography variant="body2" color="text.secondary" sx={{ mt: 1.5 }}>
                                                        Loading KDMP list…
                                                    </Typography>
                                                </Paper>
                                            }
                                        >
                                            <KdmpListPage
                                                sheetsConfigured={sheetsConfigured}
                                                defaultMasterSheetName={kdmpMasterSheetName}
                                                defaultDriveSourceUrl={kdmpDriveSourceUrl}
                                                kdmpRevision={kdmpRevision}
                                                onOpenSettings={handleOpenKdmpSettings}
                                                onNotify={showToast}
                                            />
                                        </Suspense>
                                    )}

                                    {activeSection === 'batches' && (
                                        <BatchesTable
                                            batches={snapshot?.batches ?? []}
                                            onOpenBatchFolder={handleOpenBatchFolder}
                                            onSyncDisk={handleSyncDisk}
                                            onDeleteBatch={handleDeleteBatch}
                                            onOpenSheetsExport={handleOpenSheetsExport}
                                            onOpenCaptionDownload={() => setCaptionDialogOpen(true)}
                                            onValidateBatch={(batch) =>
                                                handleValidatePhotos({ batchIds: [batch.batchId] })
                                            }
                                            onInspectPhoto={(photo) => handleInspectPhoto(photo)}
                                            onStartWatcher={handleStart}
                                            onOpenSettings={() => handleOpenSettings('groups')}
                                            validating={Boolean(snapshot?.runtime.validation?.running)}
                                            syncingDisk={syncingDisk}
                                            initialGroupFilter={batchDrill.group}
                                            initialSearch={batchDrill.search}
                                            filterNonce={batchDrill.nonce}
                                        />
                                    )}

                                    {activeSection === 'validated' && (
                                        <ValidatedFoldersPanel
                                            folders={validatedFolders}
                                            validation={snapshot?.runtime.validation}
                                            pendingCount={pendingValidationCount}
                                            onValidatePending={() => handleValidatePhotos()}
                                            onRevalidateNeedsReview={() =>
                                                handleValidatePhotos({ onlyNeedsReview: true })
                                            }
                                            onStopValidation={handleStopValidation}
                                            onOpenValidatedFolder={handleOpenValidatedFolder}
                                            onInspectPhoto={(photo) => handleInspectPhoto(photo)}
                                            initialSearch={validatedDrill.search}
                                            filterNonce={validatedDrill.nonce}
                                        />
                                    )}

                                    {(activeSection === 'inspector' || activeSection === 'inspect') && (
                                        <Suspense
                                            fallback={
                                                <Paper sx={{ p: 6, textAlign: 'center' }}>
                                                    <CircularProgress size={28} />
                                                    <Typography variant="body2" color="text.secondary" sx={{ mt: 1.5 }}>
                                                        Loading Photo Inspector…
                                                    </Typography>
                                                </Paper>
                                            }
                                        >
                                            <InspectorPage
                                                key={activeSection}
                                                snapshot={snapshot}
                                                target={
                                                    activeSection === 'inspect'
                                                        ? { statusFilter: 'pending', nonce: 1 }
                                                        : inspectorTarget
                                                }
                                                onOpenCaptionDownload={() => setCaptionDialogOpen(true)}
                                                onNotify={showToast}
                                                onBreadcrumbContextChange={setInspectorBreadcrumb}
                                            />
                                        </Suspense>
                                    )}

                                    {activeSection === 'report' && (
                                        <Suspense
                                            fallback={
                                                <Paper sx={{ p: 6, textAlign: 'center' }}>
                                                    <CircularProgress size={28} />
                                                    <Typography variant="body2" color="text.secondary" sx={{ mt: 1.5 }}>
                                                        Loading Report…
                                                    </Typography>
                                                </Paper>
                                            }
                                        >
                                            <ReportPage
                                                sheetsConfigured={sheetsConfigured}
                                                kdmpRevision={kdmpRevision}
                                                onOpenValidatedFolder={() => handleOpenValidatedFolder()}
                                                onOpenKdmpList={() => setActiveSection('kdmp')}
                                                onOpenSettings={handleOpenKdmpSettings}
                                                onNotify={showToast}
                                            />
                                        </Suspense>
                                    )}

                                    {activeSection === 'logs' && (
                                        <LogsAndRetryPanel
                                            logs={logs}
                                            retryQueue={snapshot?.retryQueue ?? []}
                                            isRetrying={snapshot?.runtime.isRetrying ?? false}
                                            streamHealth={streamHealth}
                                            onRetryOne={handleRetryOne}
                                            onDismissOne={handleDismissOne}
                                            onClearRetryQueue={handleClearRetryQueue}
                                            onClearLogs={handleClearLogs}
                                            onOpenLogFile={handleOpenLogFile}
                                        />
                                    )}

                                    {activeSection === 'settings' && (
                                        <Suspense
                                            fallback={
                                                <Paper sx={{ p: 6, textAlign: 'center' }}>
                                                    <CircularProgress size={28} />
                                                    <Typography variant="body2" color="text.secondary" sx={{ mt: 1.5 }}>
                                                        Loading Settings…
                                                    </Typography>
                                                </Paper>
                                            }
                                        >
                                            <SettingsPage
                                                settings={snapshot?.settings ?? null}
                                                initialTab={settingsNav.tab}
                                                tabNonce={settingsNav.nonce}
                                                onTabChange={setActiveSettingsTab}
                                                onSave={handleSaveSettings}
                                                onOpenGroupPicker={() => setGroupPickerOpen(true)}
                                                onOpenCloudSetup={() => setCloudSetupOpen(true)}
                                                onNotify={showToast}
                                                updateInfo={updateInfo}
                                                installingUpdate={installingUpdate}
                                                onInstallUpdate={handleInstallUpdate}
                                                onUpdateInfo={(info) => {
                                                    setUpdateInfo(info);
                                                    setUpdateDismissed(false);
                                                    if (info.currentVersion) setAppVersion(info.currentVersion);
                                                }}
                                            />
                                        </Suspense>
                                    )}
                                </Stack>
                            </Container>
                        </Box>
                        );
                        })()}
                    </Box>

                    <SheetsExportDialog
                        open={sheetsExportDialog.open}
                        targetBatch={sheetsExportDialog.batch}
                        filteredBatchIds={sheetsExportDialog.filteredBatchIds}
                        allBatches={snapshot?.batches ?? []}
                        sheetsSettings={snapshot?.settings.googleSheets ?? null}
                        onClose={() => setSheetsExportDialog((prev) => ({ ...prev, open: false }))}
                        onOpenSettings={() => handleOpenSettings('system')}
                        onNotify={showToast}
                    />

                    <DownloadByCaptionDialog
                        open={captionDialogOpen}
                        groups={snapshot?.settings.groups ?? []}
                        fallbackGroupName={snapshot?.settings.groupName ?? ''}
                        onClose={() => setCaptionDialogOpen(false)}
                        onStarted={(msg) => showToast(msg, 'info')}
                    />

                    <ScanPreviewDialog
                        review={snapshot?.runtime.pendingScanReview ?? null}
                        onNotify={showToast}
                    />

                    <GroupPickerDialog
                        open={groupPickerOpen}
                        watcherState={snapshot?.runtime.state ?? 'Idle'}
                        statusDetail={snapshot?.runtime.statusDetail ?? ''}
                        discoveredChats={snapshot?.runtime.discoveredChats}
                        existingGroups={snapshot?.settings.groups ?? []}
                        defaultDateFrom={snapshot?.settings.downloadDateFrom ?? ''}
                        defaultDateTo={snapshot?.settings.downloadDateTo ?? ''}
                        onClose={() => setGroupPickerOpen(false)}
                        onNotify={showToast}
                    />

                    <HelpDialog
                        open={helpDialog.open}
                        initialTab={helpDialog.tab}
                        onClose={() => setHelpDialog((prev) => ({ ...prev, open: false }))}
                        onStartTour={() => setTourOpen(true)}
                        onOpenCloudSetup={() => setCloudSetupOpen(true)}
                    />

                    <CloudSetupDialog
                        open={cloudSetupOpen}
                        sheetsSettings={snapshot?.settings.googleSheets ?? null}
                        driveSyncFolder={snapshot?.settings.driveSyncFolder ?? ''}
                        onSave={handleSaveCloudSetup}
                        onSkip={() => handleCompleteCloudSetup(true)}
                        onClose={() => handleCompleteCloudSetup(true)}
                        onNotify={showToast}
                    />

                    <SpotlightTour
                        open={tourOpen}
                        onClose={() => setTourOpen(false)}
                        onNavigateSection={setActiveSection}
                    />

                    <FloatingNoticeDock
                        snapshot={snapshot}
                        isBackendStale={isBackendStale}
                        activeSection={activeSection}
                        updateInfo={updateDismissed ? null : updateInfo}
                        installingUpdate={installingUpdate}
                        onInstallUpdate={handleInstallUpdate}
                        onDismissUpdate={() => setUpdateDismissed(true)}
                        onStopValidation={handleStopValidation}
                        onGoToDashboard={() => setActiveSection('dashboard')}
                        onOpenGroupPicker={() => setGroupPickerOpen(true)}
                    />

                    <Snackbar
                        open={toast.open}
                        autoHideDuration={3800}
                        onClose={() => setToast((prev) => ({ ...prev, open: false }))}
                        anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
                    >
                        <Alert
                            onClose={() => setToast((prev) => ({ ...prev, open: false }))}
                            severity={toast.severity}
                            variant="filled"
                            sx={{ width: '100%' }}
                        >
                            {toast.message}
                        </Alert>
                    </Snackbar>
                </Box>
            )}
        </ThemeProvider>
    );
}
