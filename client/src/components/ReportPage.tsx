import { useCallback, useEffect, useState } from 'react';
import {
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
    const { lang } = useI18n();
    const isId = lang === 'id';
    const [counts, setCounts] = useState<KdmpListCounts>(EMPTY_COUNTS);
    const [doneOnly, setDoneOnly] = useState(true);
    const [exportingSheets, setExportingSheets] = useState(false);

    const loadCounts = useCallback(async () => {
        try {
            const res = await fetchKdmpList({ limit: 1, offset: 0 });
            if (res.counts) setCounts(res.counts);
        } catch {
            // Non-fatal
        }
    }, []);

    useEffect(() => {
        void loadCounts();
    }, [loadCounts, kdmpRevision]);

    const exportCount = doneOnly ? counts.Done : counts.all;

    const handleDownload = (format: 'xlsx' | 'csv' | 'pdf') => {
        const url = buildKdmpExportUrl(format, doneOnly ? { status: 'Done' } : {});
        const a = document.createElement('a');
        a.href = url;
        a.download = `kdmp-verification${doneOnly ? '-done' : ''}.${format}`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
    };

    const handleExportSheets = async () => {
        if (!sheetsConfigured) {
            onNotify(
                isId
                    ? 'Atur URL Web App Google Sheets di Pengaturan terlebih dahulu.'
                    : 'Configure Google Sheets Web App URL in Settings first.',
                'info'
            );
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
            onNotify(err instanceof Error ? err.message : 'Google Sheets export failed.', 'error');
        } finally {
            setExportingSheets(false);
        }
    };

    return (
        <Box sx={{ width: '100%', display: 'flex', justifyContent: 'center' }}>
            <Box sx={{ width: '100%', maxWidth: 880, py: { xs: 1, md: 2 } }}>
                <Stack spacing={2.5}>
                    <Box>
                        <Typography variant="h5" fontWeight={800}>
                            {isId ? 'Laporan & Ekspor' : 'Report & Export'}
                        </Typography>
                        <Typography variant="body2" color="text.secondary" sx={{ mt: 0.4 }}>
                            {isId
                                ? 'Ekspor hasil verifikasi KDMP lengkap dengan gambar gabungan (kolase) dan riwayat validasi.'
                                : 'Export verified KDMP records with combined collage images and validation history.'}
                        </Typography>
                    </Box>

                    {/* Live Summary Strip */}
                    <Stack direction="row" spacing={1.5} flexWrap="wrap" useFlexGap>
                        {[
                            { label: isId ? 'Total KDMP' : 'Total KDMP', value: counts.all, color: 'text.primary' },
                            { label: 'Done', value: counts.Done, color: 'success.main' },
                            { label: 'Pending', value: counts.Pending, color: 'warning.main' },
                            { label: 'Waiting', value: counts.Waiting, color: 'text.secondary' },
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
                                                {isId ? 'Ekspor status Done saja' : 'Export Done Only'}
                                            </Typography>
                                            <Typography variant="caption" color="text.secondary">
                                                {isId
                                                    ? 'Mencegah baris Pending / Waiting ikut masuk ke laporan akhir.'
                                                    : 'Prevents unverified Pending / Waiting rows from entering final reports.'}
                                            </Typography>
                                        </Box>
                                    }
                                    sx={{ m: 0 }}
                                />
                                <Chip
                                    color={exportCount > 0 ? 'success' : 'default'}
                                    label={
                                        isId
                                            ? `${exportCount.toLocaleString()} baris siap ekspor`
                                            : `${exportCount.toLocaleString()} row(s) ready`
                                    }
                                    sx={{ fontWeight: 700 }}
                                />
                            </Stack>

                            <Divider />

                            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.25} flexWrap="wrap" useFlexGap>
                                <Button
                                    variant="contained"
                                    color="success"
                                    size="large"
                                    disabled={exportingSheets || exportCount === 0}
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
                                    disabled={exportCount === 0}
                                    startIcon={<GridOnOutlinedIcon />}
                                    onClick={() => handleDownload('xlsx')}
                                    sx={{ borderRadius: 2, flex: '1 1 150px' }}
                                >
                                    Excel (.xlsx)
                                </Button>
                                <Button
                                    variant="outlined"
                                    size="large"
                                    disabled={exportCount === 0}
                                    startIcon={<DescriptionOutlinedIcon />}
                                    onClick={() => handleDownload('csv')}
                                    sx={{ borderRadius: 2, flex: '1 1 130px' }}
                                >
                                    CSV
                                </Button>
                                <Button
                                    variant="outlined"
                                    color="error"
                                    size="large"
                                    disabled={exportCount === 0}
                                    startIcon={<PictureAsPdfOutlinedIcon />}
                                    onClick={() => handleDownload('pdf')}
                                    sx={{ borderRadius: 2, flex: '1 1 150px' }}
                                >
                                    PDF Report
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
                                    {isId ? 'Kembali ke Daftar KDMP' : 'Back to Review (KDMP List)'}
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
                                    {isId ? 'Buka Folder Tervalidasi' : 'Open Validated Folder'}
                                </Button>
                            </Stack>
                        </Stack>
                    </Paper>
                </Stack>
            </Box>
        </Box>
    );
}
