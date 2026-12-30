import { useCallback, useEffect, useState } from 'react';
import {
    Alert,
    alpha,
    Box,
    Button,
    Chip,
    CircularProgress,
    Divider,
    FormControlLabel,
    Paper,
    Stack,
    Switch,
    Typography,
} from '@mui/material';
import DescriptionOutlinedIcon from '@mui/icons-material/DescriptionOutlined';
import FolderOpenOutlinedIcon from '@mui/icons-material/FolderOpenOutlined';
import GridOnOutlinedIcon from '@mui/icons-material/GridOnOutlined';
import PictureAsPdfOutlinedIcon from '@mui/icons-material/PictureAsPdfOutlined';
import RefreshIcon from '@mui/icons-material/Refresh';
import TableRowsOutlinedIcon from '@mui/icons-material/TableRowsOutlined';
import TableViewOutlinedIcon from '@mui/icons-material/TableViewOutlined';
import { buildKdmpExportUrl, exportKdmpToSheets, fetchKdmpList } from '../api';
import { useI18n } from '../i18n/I18nContext';
import type { KdmpListCounts } from '../types';

interface ReportPageProps {
    sheetsConfigured: boolean;
    kdmpRevision: number;
    onOpenValidatedFolder: () => void;
    onOpenKdmpList: () => void;
    onOpenSettings: () => void;
    onNotify: (message: string, severity?: 'success' | 'error' | 'info') => void;
}

const EMPTY_COUNTS: KdmpListCounts = {
    all: 0,
    Waiting: 0,
    Pending: 0,
    Done: 0,
    withPhotos: 0,
};

export default function ReportPage({
    sheetsConfigured,
    kdmpRevision,
    onOpenValidatedFolder,
    onOpenKdmpList,
    onOpenSettings,
    onNotify,
}: ReportPageProps) {
    const { t, lang } = useI18n();
    const isId = lang === 'id';
    const [counts, setCounts] = useState<KdmpListCounts>(EMPTY_COUNTS);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [doneOnly, setDoneOnly] = useState(true);
    const [exportingSheets, setExportingSheets] = useState(false);
    const [downloadingFormat, setDownloadingFormat] = useState<'xlsx' | 'csv' | 'pdf' | null>(null);

    const loadCounts = useCallback(async () => {
        setLoadError(null);
        try {
            const res = await fetchKdmpList({ limit: 1, offset: 0 });
            if (res.counts) setCounts(res.counts);
        } catch (err: unknown) {
            setLoadError(
                err instanceof Error
                    ? err.message
                    : isId
                      ? 'Gagal memuat ringkasan data KDMP.'
                      : 'Failed to load KDMP summary counts.'
            );
        }
    }, [isId]);

    useEffect(() => {
        void loadCounts();
    }, [loadCounts, kdmpRevision]);

    const exportCount = doneOnly ? counts.Done : counts.all;

    const handleDownload = async (format: 'xlsx' | 'csv' | 'pdf') => {
        setDownloadingFormat(format);
        try {
            const url = buildKdmpExportUrl(format, doneOnly ? { status: 'Done' } : {});
            const res = await fetch(url);
            if (!res.ok) {
                throw new Error(
                    isId
                        ? `Gagal mengunduh laporan ${format.toUpperCase()} (HTTP ${res.status}).`
                        : `Failed to download ${format.toUpperCase()} report (HTTP ${res.status}).`
                );
            }
            const blob = await res.blob();
            const blobUrl = URL.createObjectURL(blob);
            const filename = `kdmp-verification${doneOnly ? '-done' : ''}.${format}`;
            const a = document.createElement('a');
            a.href = blobUrl;
            a.download = filename;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            window.setTimeout(() => URL.revokeObjectURL(blobUrl), 1500);
            onNotify(
                isId ? `Laporan ${filename} berhasil diunduh.` : `Downloaded ${filename}.`,
                'success'
            );
        } catch (err: unknown) {
            onNotify(
                err instanceof Error
                    ? err.message
                    : isId
                      ? `Ekspor ${format.toUpperCase()} gagal.`
                      : `${format.toUpperCase()} export failed.`,
                'error'
            );
        } finally {
            setDownloadingFormat(null);
        }
    };

    const handleExportSheets = async () => {
        if (!sheetsConfigured) {
            onNotify(t('report.sheetsNotConfigured'), 'info');
            onOpenSettings();
            return;
        }
        setExportingSheets(true);
        try {
            const res = await exportKdmpToSheets({
                filters: doneOnly ? { status: 'Done' } : undefined,
                onlyValidated: doneOnly,
            });
            onNotify(res.message, 'success');
        } catch (err: unknown) {
            onNotify(err instanceof Error ? err.message : t('report.sheetsExportFailed'), 'error');
        } finally {
            setExportingSheets(false);
        }
    };

    const busy = exportingSheets || downloadingFormat !== null;

    return (
        <Box sx={{ width: '100%', display: 'flex', justifyContent: 'center' }}>
            <Box sx={{ width: '100%', maxWidth: 880, py: { xs: 1, md: 2 } }}>
                <Stack spacing={2.5}>
                    <Box>
                        <Typography variant="h5" fontWeight={800}>
                            {t('report.title')}
                        </Typography>
                        <Typography variant="body2" color="text.secondary" sx={{ mt: 0.4 }}>
                            {t('report.subtitle')}
                        </Typography>
                    </Box>

                    {loadError && (
                        <Alert
                            severity="error"
                            action={
                                <Button
                                    color="inherit"
                                    size="small"
                                    startIcon={<RefreshIcon fontSize="small" />}
                                    onClick={() => void loadCounts()}
                                >
                                    {isId ? 'Coba Lagi' : 'Retry'}
                                </Button>
                            }
                        >
                            {loadError}
                        </Alert>
                    )}

                    {/* Live Summary Strip */}
                    <Stack direction="row" spacing={1.5} flexWrap="wrap" useFlexGap>
                        {[
                            { label: t('report.totalKdmp'), value: counts.all, color: 'text.primary' },
                            { label: t('status.done'), value: counts.Done, color: 'success.main' },
                            { label: t('status.pending'), value: counts.Pending, color: 'warning.main' },
                            { label: t('status.waiting'), value: counts.Waiting, color: 'text.secondary' },
                        ].map((item) => (
                            <Paper
                                key={item.label}
                                variant="outlined"
                                sx={{ flex: '1 1 130px', p: 1.75, borderRadius: 2.5, textAlign: 'center' }}
                            >
                                <Typography variant="h5" fontWeight={800} sx={{ color: item.color }}>
                                    {item.value.toLocaleString()}
                                </Typography>
                                <Typography variant="caption" color="text.secondary" fontWeight={600}>
                                    {item.label}
                                </Typography>
                            </Paper>
                        ))}
                    </Stack>

                    {/* Export Controls Card */}
                    <Paper variant="outlined" sx={{ p: { xs: 2, sm: 2.75 }, borderRadius: 3 }}>
                        <Stack spacing={2}>
                            <Stack
                                direction={{ xs: 'column', sm: 'row' }}
                                justifyContent="space-between"
                                alignItems={{ xs: 'flex-start', sm: 'center' }}
                                spacing={1}
                            >
                                <FormControlLabel
                                    control={
                                        <Switch
                                            color="success"
                                            checked={doneOnly}
                                            onChange={(e) => setDoneOnly(e.target.checked)}
                                        />
                                    }
                                    label={
                                        <Box>
                                            <Typography variant="body2" fontWeight={700}>
                                                {t('report.doneOnly')}
                                            </Typography>
                                            <Typography variant="caption" color="text.secondary">
                                                {t('report.doneOnlyDesc')}
                                            </Typography>
                                        </Box>
                                    }
                                    sx={{ m: 0 }}
                                />
                                <Chip
                                    color={exportCount > 0 ? 'success' : 'default'}
                                    label={t('report.rowsReady', { count: exportCount.toLocaleString() })}
                                    sx={{ fontWeight: 700 }}
                                />
                            </Stack>

                            <Divider />

                            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.25} flexWrap="wrap" useFlexGap>
                                <Button
                                    variant="contained"
                                    color="success"
                                    size="large"
                                    disabled={busy || exportCount === 0}
                                    startIcon={
                                        exportingSheets ? (
                                            <CircularProgress size={16} color="inherit" />
                                        ) : (
                                            <TableViewOutlinedIcon />
                                        )
                                    }
                                    onClick={() => void handleExportSheets()}
                                    sx={{ borderRadius: 2, flex: '1 1 200px' }}
                                >
                                    Google Sheets
                                </Button>
                                <Button
                                    variant="outlined"
                                    size="large"
                                    disabled={busy || exportCount === 0}
                                    startIcon={
                                        downloadingFormat === 'xlsx' ? (
                                            <CircularProgress size={16} color="inherit" />
                                        ) : (
                                            <GridOnOutlinedIcon />
                                        )
                                    }
                                    onClick={() => void handleDownload('xlsx')}
                                    sx={{ borderRadius: 2, flex: '1 1 150px' }}
                                >
                                    Excel (.xlsx)
                                </Button>
                                <Button
                                    variant="outlined"
                                    size="large"
                                    disabled={busy || exportCount === 0}
                                    startIcon={
                                        downloadingFormat === 'csv' ? (
                                            <CircularProgress size={16} color="inherit" />
                                        ) : (
                                            <DescriptionOutlinedIcon />
                                        )
                                    }
                                    onClick={() => void handleDownload('csv')}
                                    sx={{ borderRadius: 2, flex: '1 1 130px' }}
                                >
                                    CSV
                                </Button>
                                <Button
                                    variant="outlined"
                                    color="error"
                                    size="large"
                                    disabled={busy || exportCount === 0}
                                    startIcon={
                                        downloadingFormat === 'pdf' ? (
                                            <CircularProgress size={16} color="inherit" />
                                        ) : (
                                            <PictureAsPdfOutlinedIcon />
                                        )
                                    }
                                    onClick={() => void handleDownload('pdf')}
                                    sx={{ borderRadius: 2, flex: '1 1 150px' }}
                                >
                                    {t('report.pdfReport')}
                                </Button>
                            </Stack>

                            <Divider />

                            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.25} justifyContent="space-between">
                                <Button
                                    variant="text"
                                    startIcon={<TableRowsOutlinedIcon fontSize="small" />}
                                    onClick={onOpenKdmpList}
                                    sx={{ borderRadius: 2 }}
                                >
                                    {t('report.backToKdmp')}
                                </Button>
                                <Button
                                    variant="outlined"
                                    startIcon={<FolderOpenOutlinedIcon fontSize="small" />}
                                    onClick={onOpenValidatedFolder}
                                    sx={(theme) => ({
                                        borderRadius: 2,
                                        bgcolor: alpha(theme.palette.primary.main, 0.04),
                                    })}
                                >
                                    {t('report.openValidated')}
                                </Button>
                            </Stack>
                        </Stack>
                    </Paper>
                </Stack>
            </Box>
        </Box>
    );
}
