import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
    Alert,
    Badge,
    Box,
    Container,
    CssBaseline,
    Paper,
    Snackbar,
    Stack,
    Tab,
    Tabs,
    ThemeProvider,
    type PaletteMode,
} from '@mui/material';
import {
    clearActivityLogs,
    deleteBatch,
    dismissRetryItem,
    fetchAuthStatus,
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
import { BatchesTable } from './components/BatchesTable';
import { GroupPickerDialog } from './components/GroupPickerDialog';
import { LoginGate } from './components/LoginGate';
import { LogsAndRetryPanel } from './components/LogsAndRetryPanel';
import { SettingsDrawer } from './components/SettingsDrawer';
import { SheetsExportDialog } from './components/SheetsExportDialog';
import { StatusProgressCard } from './components/StatusProgressCard';
import { TopAppBar } from './components/TopAppBar';
import { ValidatedFoldersPanel } from './components/ValidatedFoldersPanel';
import { useWatcherStream } from './hooks/useWatcherStream';
import { buildAppTheme } from './theme';
import type { BatchSummary, Settings } from './types';

const THEME_STORAGE_KEY = 'wa-drive-batcher-theme-mode';

function getInitialThemeMode(): PaletteMode {
    try {
        const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
        if (stored === 'dark' || stored === 'light') return stored;
    } catch {
        // Ignore storage errors
    }
    return 'light';
}

export function App() {
    const [mode, setMode] = useState<PaletteMode>(getInitialThemeMode);
    const [authState, setAuthState] = useState<{
        checked: boolean;
        authRequired: boolean;
        authenticated: boolean;
    }>({ checked: false, authRequired: false, authenticated: false });
    const [settingsOpen, setSettingsOpen] = useState(false);
    const [groupPickerOpen, setGroupPickerOpen] = useState(false);
    const [folderViewTab, setFolderViewTab] = useState<'batches' | 'validated'>('batches');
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

    const { snapshot, logs, streamHealth } = useWatcherStream(authState.checked && authState.authenticated);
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
                setSettingsOpen(false);
            } catch (err: unknown) {
                showToast(err instanceof Error ? err.message : 'Failed to save settings', 'error');
                throw err;
            }
        },
        [showToast]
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
            setFolderViewTab('validated');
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
            const done = (b.validatedCount || 0) + (b.needsReviewCount || 0);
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

    return (
        <ThemeProvider theme={theme}>
            <CssBaseline />
            {authState.checked && authState.authRequired && !authState.authenticated ? (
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
                    onToggleTheme={handleToggleTheme}
                    onOpenSettings={() => setSettingsOpen(true)}
                    onOpenGroupPicker={() => setGroupPickerOpen(true)}
                    onStart={handleStart}
                    onPause={() => void runAction(pauseWatcher, 'Pause requested.')}
                    onStop={() => void runAction(stopWatcher, 'Watcher stopped.')}
                    onRescan={() => void runAction(rescanHistory, 'Full history rescan started.')}
                    onRetryAll={() => void runAction(() => retryFailed(), 'Retry started.')}
                    onOpenFolder={() => void runAction(() => openOutputFolder(), 'Opened output folder.')}
                    authRequired={authState.authRequired}
                    onLogout={handleLogout}
                />

                <Container maxWidth={false} sx={{ maxWidth: 1560, py: 2.5, flex: 1 }}>
                    <Stack spacing={2.5}>
                        <StatusProgressCard
                            snapshot={snapshot}
                            onOpenGroupPicker={() => setGroupPickerOpen(true)}
                        />

                        <Box>
                            <Paper
                                variant="outlined"
                                sx={{
                                    px: 2,
                                    mb: 1.5,
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'space-between',
                                }}
                            >
                                <Tabs
                                    value={folderViewTab}
                                    onChange={(_e, v: 'batches' | 'validated') => setFolderViewTab(v)}
                                >
                                    <Tab
                                        value="batches"
                                        label={`Downloaded Batches (${snapshot?.batches.length ?? 0})`}
                                    />
                                    <Tab
                                        value="validated"
                                        label={
                                            <Badge
                                                badgeContent={needsReviewTotal}
                                                color="warning"
                                                max={99}
                                                sx={{ pr: needsReviewTotal > 0 ? 1.5 : 0 }}
                                            >
                                                <span>Validated Folders ({validatedFolders.length})</span>
                                            </Badge>
                                        }
                                    />
                                </Tabs>
                            </Paper>

                            {folderViewTab === 'batches' ? (
                                <BatchesTable
                                    batches={snapshot?.batches ?? []}
                                    onOpenBatchFolder={handleOpenBatchFolder}
                                    onSyncDisk={handleSyncDisk}
                                    onDeleteBatch={handleDeleteBatch}
                                    onOpenSheetsExport={handleOpenSheetsExport}
                                    onValidateBatch={(batch) =>
                                        handleValidatePhotos({ batchIds: [batch.batchId] })
                                    }
                                    validating={Boolean(snapshot?.runtime.validation?.running)}
                                    syncingDisk={syncingDisk}
                                />
                            ) : (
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
                                    onNotify={showToast}
                                />
                            )}
                        </Box>

                        <LogsAndRetryPanel
                            logs={logs}
                            retryQueue={snapshot?.retryQueue ?? []}
                            isRetrying={snapshot?.runtime.isRetrying ?? false}
                            onRetryOne={handleRetryOne}
                            onDismissOne={handleDismissOne}
                            onClearLogs={handleClearLogs}
                            onOpenLogFile={handleOpenLogFile}
                        />
                    </Stack>
                </Container>

                <SheetsExportDialog
                    open={sheetsExportDialog.open}
                    targetBatch={sheetsExportDialog.batch}
                    filteredBatchIds={sheetsExportDialog.filteredBatchIds}
                    allBatches={snapshot?.batches ?? []}
                    sheetsSettings={snapshot?.settings.googleSheets ?? null}
                    onClose={() => setSheetsExportDialog((prev) => ({ ...prev, open: false }))}
                    onOpenSettings={() => setSettingsOpen(true)}
                    onNotify={showToast}
                />

                <GroupPickerDialog
                    open={groupPickerOpen}
                    watcherState={snapshot?.runtime.state ?? 'Idle'}
                    statusDetail={snapshot?.runtime.statusDetail ?? ''}
                    discoveredChats={snapshot?.runtime.discoveredChats}
                    existingGroups={snapshot?.settings.groups ?? []}
                    onClose={() => setGroupPickerOpen(false)}
                    onNotify={showToast}
                />

                <SettingsDrawer
                    open={settingsOpen}
                    settings={snapshot?.settings ?? null}
                    onClose={() => setSettingsOpen(false)}
                    onSave={handleSaveSettings}
                    onOpenGroupPicker={() => setGroupPickerOpen(true)}
                    onNotify={showToast}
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
