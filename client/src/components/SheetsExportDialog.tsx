import { useEffect, useMemo, useState } from 'react';
import {
    Alert,
    Box,
    Button,
    Chip,
    CircularProgress,
    Dialog,
    DialogActions,
    DialogContent,
    DialogTitle,
    FormControl,
    InputLabel,
    MenuItem,
    Paper,
    Select,
    Stack,
    Typography,
} from '@mui/material';
import CloudSyncIcon from '@mui/icons-material/CloudSync';
import SettingsIcon from '@mui/icons-material/Settings';
import TableViewIcon from '@mui/icons-material/TableView';
import { exportToGoogleSheets, type SheetsExportResponse } from '../api';
import { MONO_FONT } from '../theme';
import type { BatchSummary, GoogleSheetsSettings, SheetLinkMode } from '../types';

interface SheetsExportDialogProps {
    open: boolean;
    targetBatch: BatchSummary | null;
    filteredBatchIds: string[];
    allBatches: BatchSummary[];
    sheetsSettings: GoogleSheetsSettings | null;
    onClose: () => void;
    onOpenSettings: () => void;
    onNotify: (message: string, severity?: 'success' | 'error' | 'info') => void;
}

type ExportScope =
    | 'unexported_all'
    | 'unexported_filtered'
    | 'missing_drive'
    | 'single_unexported'
    | 'single_missing_drive'
    | 'single_all';

export function SheetsExportDialog({
    open,
    targetBatch,
    filteredBatchIds,
    allBatches,
    sheetsSettings,
    onClose,
    onOpenSettings,
    onNotify,
}: SheetsExportDialogProps) {
    const [scope, setScope] = useState<ExportScope>('unexported_all');
    const [linkMode, setLinkMode] = useState<SheetLinkMode>('both');
    const [exporting, setExporting] = useState(false);
    const [result, setResult] = useState<SheetsExportResponse | null>(null);
    const [error, setError] = useState<string | null>(null);

    const isConfigured = Boolean(sheetsSettings?.webAppUrl?.trim());
    const hasFilteredSubset =
        !targetBatch && filteredBatchIds.length > 0 && filteredBatchIds.length < allBatches.length;

    useEffect(() => {
        if (open) {
            setResult(null);
            setError(null);
            setLinkMode(sheetsSettings?.linkMode || 'both');
            if (targetBatch) {
                const unexportedInBatch = Math.max(
                    0,
                    targetBatch.photoCount - (targetBatch.exportedCount || 0)
                );
                setScope(unexportedInBatch > 0 ? 'single_unexported' : 'single_missing_drive');
            } else {
                setScope('unexported_all');
            }
        }
    }, [open, targetBatch, sheetsSettings?.linkMode]);

    const summaryStats = useMemo(() => {
        const list = targetBatch ? [targetBatch] : allBatches;
        const totalPhotos = list.reduce((sum, b) => sum + (b.photoCount || 0), 0);
        const exported = list.reduce((sum, b) => sum + (b.exportedCount || 0), 0);
        const withDriveUrl = list.reduce((sum, b) => sum + (b.driveUrlCount || 0), 0);
        return {
            totalPhotos,
            unexported: Math.max(0, totalPhotos - exported),
            missingDriveUrl: Math.max(0, totalPhotos - withDriveUrl),
        };
    }, [targetBatch, allBatches]);

    const handleRunExport = async () => {
        if (!isConfigured || exporting) return;
        setExporting(true);
        setError(null);
        setResult(null);

        try {
            let batchIds: string[] | undefined;
            let includeAlreadyExported = false;
            let onlyMissingDriveUrl = false;

            switch (scope) {
                case 'unexported_all':
                    break;
                case 'unexported_filtered':
                    batchIds = filteredBatchIds;
                    break;
                case 'missing_drive':
                    onlyMissingDriveUrl = true;
                    break;
                case 'single_unexported':
                    batchIds = targetBatch ? [targetBatch.batchId] : undefined;
                    break;
                case 'single_missing_drive':
                    batchIds = targetBatch ? [targetBatch.batchId] : undefined;
                    onlyMissingDriveUrl = true;
                    break;
                case 'single_all':
                    batchIds = targetBatch ? [targetBatch.batchId] : undefined;
                    includeAlreadyExported = true;
                    break;
            }

            const res = await exportToGoogleSheets({
                batchIds,
                linkMode,
                includeAlreadyExported,
                onlyMissingDriveUrl,
            });
            setResult(res);
            onNotify(
                res.message || 'Google Sheets export completed.',
                res.pendingDriveSync > 0 ? 'info' : 'success'
            );
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : 'Google Sheets export failed';
            setError(msg);
            onNotify(msg, 'error');
        } finally {
            setExporting(false);
        }
    };

    return (
        <Dialog
            open={open}
            onClose={() => {
                if (!exporting) onClose();
            }}
            maxWidth="sm"
            fullWidth
        >
            <DialogTitle sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                <TableViewIcon color="success" />
                <span>
                    {targetBatch
                        ? `Export Batch to Google Sheets`
                        : 'Export Photos to Google Sheets'}
                </span>
            </DialogTitle>

            <DialogContent dividers>
                <Stack spacing={2}>
                    {targetBatch && (
                        <Paper variant="outlined" sx={{ p: 1.25, bgcolor: 'action.hover' }}>
                            <Typography variant="caption" color="text.secondary" display="block">
                                Selected Batch Folder
                            </Typography>
                            <Typography
                                variant="body2"
                                fontWeight={700}
                                sx={{ fontFamily: MONO_FONT, wordBreak: 'break-word' }}
                            >
                                {targetBatch.folderName}
                            </Typography>
                        </Paper>
                    )}

                    <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
                        <Chip
                            size="small"
                            variant="outlined"
                            label={`Total photos: ${summaryStats.totalPhotos}`}
                        />
                        <Chip
                            size="small"
                            color={summaryStats.unexported > 0 ? 'primary' : 'default'}
                            variant="outlined"
                            label={`Unexported: ${summaryStats.unexported}`}
                        />
                        <Chip
                            size="small"
                            color={summaryStats.missingDriveUrl > 0 ? 'warning' : 'success'}
                            variant="outlined"
                            label={`Missing Drive URL: ${summaryStats.missingDriveUrl}`}
                        />
                    </Stack>

                    {!isConfigured ? (
                        <Alert
                            severity="warning"
                            action={
                                <Button
                                    color="inherit"
                                    size="small"
                                    startIcon={<SettingsIcon fontSize="small" />}
                                    onClick={() => {
                                        onClose();
                                        onOpenSettings();
                                    }}
                                >
                                    Configure
                                </Button>
                            }
                        >
                            Google Sheets Web App URL is not set yet. Open{' '}
                            <strong>Settings → System</strong> (or <strong>Settings</strong> in Simple Mode)
                            to copy the ready-made script and paste your Web App URL.
                        </Alert>
                    ) : (
                        <>
                            <Paper variant="outlined" sx={{ p: 1.25, bgcolor: 'background.default' }}>
                                <Typography variant="caption" color="text.secondary" display="block">
                                    Target Sheet Tab:{' '}
                                    <strong>{sheetsSettings?.sheetName || 'WA Photos'}</strong>
                                    {sheetsSettings?.driveParentFolderId ? (
                                        <>
                                            {' '}
                                            &middot; Drive Folder ID:{' '}
                                            <code style={{ fontFamily: MONO_FONT }}>
                                                {sheetsSettings.driveParentFolderId.slice(0, 14)}…
                                            </code>
                                        </>
                                    ) : (
                                        <> &middot; Drive Parent Folder ID not set (Drive URLs will be blank)</>
                                    )}
                                </Typography>
                            </Paper>

                            <FormControl fullWidth size="small">
                                <InputLabel id="sheets-export-scope-label">What to Export</InputLabel>
                                <Select
                                    labelId="sheets-export-scope-label"
                                    label="What to Export"
                                    value={scope}
                                    onChange={(e) => setScope(e.target.value as ExportScope)}
                                >
                                    {targetBatch ? (
                                        [
                                            <MenuItem key="single_unexported" value="single_unexported">
                                                Unexported photos in this batch ({summaryStats.unexported})
                                            </MenuItem>,
                                            <MenuItem key="single_missing_drive" value="single_missing_drive">
                                                Re-sync missing Google Drive URLs in this batch ({summaryStats.missingDriveUrl})
                                            </MenuItem>,
                                            <MenuItem key="single_all" value="single_all">
                                                Export / update all photos in this batch ({summaryStats.totalPhotos})
                                            </MenuItem>,
                                        ]
                                    ) : (
                                        [
                                            <MenuItem key="unexported_all" value="unexported_all">
                                                Unexported photos — All batches ({summaryStats.unexported})
                                            </MenuItem>,
                                            hasFilteredSubset ? (
                                                <MenuItem key="unexported_filtered" value="unexported_filtered">
                                                    Unexported photos — Current filtered batches ({filteredBatchIds.length}{' '}
                                                    batches)
                                                </MenuItem>
                                            ) : null,
                                            <MenuItem key="missing_drive" value="missing_drive">
                                                Re-sync missing Google Drive URLs ({summaryStats.missingDriveUrl} photos)
                                            </MenuItem>,
                                        ]
                                    )}
                                </Select>
                            </FormControl>

                            <FormControl fullWidth size="small">
                                <InputLabel id="sheets-link-mode-label">Photo Link Columns</InputLabel>
                                <Select
                                    labelId="sheets-link-mode-label"
                                    label="Photo Link Columns"
                                    value={linkMode}
                                    onChange={(e) => setLinkMode(e.target.value as SheetLinkMode)}
                                >
                                    <MenuItem value="both">Both (Local Photo Path + Google Drive URL)</MenuItem>
                                    <MenuItem value="drive">Google Drive URL only</MenuItem>
                                    <MenuItem value="local">Local Photo Path only</MenuItem>
                                </Select>
                            </FormControl>

                            <Typography variant="caption" color="text.secondary">
                                Already-exported rows are tracked in SQLite to prevent duplicate rows. If a
                                photo is still uploading via Google Drive for Desktop, its row is exported now
                                and you can run <strong>Re-sync missing Google Drive URLs</strong> later to
                                update the same row in place.
                            </Typography>
                        </>
                    )}

                    {error && <Alert severity="error">{error}</Alert>}

                    {result && (
                        <Alert severity={result.pendingDriveSync > 0 ? 'warning' : 'success'}>
                            <Typography variant="body2" fontWeight={600}>
                                {result.message}
                            </Typography>
                            <Box sx={{ mt: 0.5 }}>
                                <Typography variant="caption" display="block">
                                    Processed: {result.totalProcessed} &middot; New rows: {result.inserted}{' '}
                                    &middot; Updated rows: {result.updated} &middot; Drive URLs resolved:{' '}
                                    {result.resolvedDriveUrls}
                                    {result.pendingDriveSync > 0
                                        ? ` · Pending Drive sync: ${result.pendingDriveSync}`
                                        : ''}
                                </Typography>
                            </Box>
                        </Alert>
                    )}
                </Stack>
            </DialogContent>

            <DialogActions sx={{ px: 3, py: 2 }}>
                <Button onClick={onClose} disabled={exporting} color="inherit">
                    Close
                </Button>
                {isConfigured && (
                    <Button
                        variant="contained"
                        color="success"
                        disabled={exporting}
                        startIcon={
                            exporting ? (
                                <CircularProgress size={16} color="inherit" />
                            ) : scope === 'missing_drive' || scope === 'single_missing_drive' ? (
                                <CloudSyncIcon />
                            ) : (
                                <TableViewIcon />
                            )
                        }
                        onClick={() => void handleRunExport()}
                    >
                        {exporting
                            ? 'Exporting…'
                            : scope === 'missing_drive' || scope === 'single_missing_drive'
                              ? 'Re-sync Drive URLs'
                              : 'Export to Google Sheets'}
                    </Button>
                )}
            </DialogActions>
        </Dialog>
    );
}
