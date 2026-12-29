import { useState } from 'react';
import {
    Alert,
    Button,
    CircularProgress,
    Dialog,
    DialogActions,
    DialogContent,
    DialogTitle,
    IconButton,
    Stack,
    Tab,
    Tabs,
    TextField,
    Typography,
} from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';
import DownloadOutlinedIcon from '@mui/icons-material/DownloadOutlined';
import TableViewOutlinedIcon from '@mui/icons-material/TableViewOutlined';
import UploadFileOutlinedIcon from '@mui/icons-material/UploadFileOutlined';
import { importKdmpCsv, importKdmpFromSheet } from '../../api';
import { useI18n } from '../../i18n/I18nContext';

interface KdmpImportDialogProps {
    open: boolean;
    sheetsConfigured: boolean;
    defaultMasterSheetName?: string;
    onClose: () => void;
    onImported: () => void;
    onNotify: (message: string, severity?: 'success' | 'error' | 'info') => void;
}

const SAMPLE_CSV =
    'NIK KDMP,Nama KDMP,Desa,Kecamatan,Kabupaten,Provinsi\n' +
    '3209010100010001,KDMP Desa Gintungkidul,Gintungkidul,Ciwaringin,Cirebon,Jawa Barat\n' +
    '3209010100020002,KDMP Desa Babakan,Babakan,Ciwaringin,Cirebon,Jawa Barat\n';

export function KdmpImportDialog({
    open,
    sheetsConfigured,
    defaultMasterSheetName = '',
    onClose,
    onImported,
    onNotify,
}: KdmpImportDialogProps) {
    const { lang } = useI18n();
    const isId = lang === 'id';
    const [tab, setTab] = useState(0);
    const [csvText, setCsvText] = useState('');
    const [sheetName, setSheetName] = useState(defaultMasterSheetName);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const handleFilePick = async (file: File | null) => {
        if (!file) return;
        const text = await file.text();
        setCsvText(text);
        setError(null);
    };

    const handleDownloadTemplate = () => {
        const blob = new Blob([`\uFEFF${SAMPLE_CSV}`], { type: 'text/csv;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'template-kdmp.csv';
        a.click();
        URL.revokeObjectURL(url);
    };

    const handleSubmit = async () => {
        setBusy(true);
        setError(null);
        try {
            const res =
                tab === 0
                    ? await importKdmpCsv(csvText)
                    : await importKdmpFromSheet(sheetName);
            onNotify(res.message, 'success');
            onImported();
            onClose();
        } catch (err: unknown) {
            setError(err instanceof Error ? err.message : 'Import failed');
        } finally {
            setBusy(false);
        }
    };

    return (
        <Dialog open={open} onClose={() => !busy && onClose()} maxWidth="sm" fullWidth>
            <DialogTitle sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span>{isId ? 'Impor Data Master KDMP' : 'Import KDMP Master List'}</span>
                <IconButton size="small" onClick={onClose} disabled={busy}>
                    <CloseIcon fontSize="small" />
                </IconButton>
            </DialogTitle>

            <Tabs value={tab} onChange={(_e, v) => { setTab(Number(v)); setError(null); }} sx={{ px: 2, borderBottom: 1, borderColor: 'divider' }}>
                <Tab
                    icon={<UploadFileOutlinedIcon fontSize="small" />}
                    iconPosition="start"
                    label="CSV / TSV"
                    sx={{ textTransform: 'none', fontWeight: 600 }}
                />
                <Tab
                    icon={<TableViewOutlinedIcon fontSize="small" />}
                    iconPosition="start"
                    label="Google Sheet"
                    sx={{ textTransform: 'none', fontWeight: 600 }}
                />
            </Tabs>

            <DialogContent>
                <Stack spacing={2} sx={{ pt: 1 }}>
                    {error && <Alert severity="error">{error}</Alert>}

                    {tab === 0 ? (
                        <>
                            <Stack direction="row" spacing={1} alignItems="center" justifyContent="space-between" flexWrap="wrap" useFlexGap>
                                <Button
                                    component="label"
                                    variant="outlined"
                                    size="small"
                                    startIcon={<UploadFileOutlinedIcon />}
                                >
                                    {isId ? 'Pilih File CSV' : 'Choose CSV File'}
                                    <input
                                        type="file"
                                        accept=".csv,.tsv,.txt"
                                        hidden
                                        onChange={(e) => void handleFilePick(e.target.files?.[0] || null)}
                                    />
                                </Button>
                                <Button
                                    size="small"
                                    variant="text"
                                    startIcon={<DownloadOutlinedIcon />}
                                    onClick={handleDownloadTemplate}
                                >
                                    {isId ? 'Unduh Template' : 'Download Template'}
                                </Button>
                            </Stack>
                            <TextField
                                multiline
                                minRows={7}
                                maxRows={12}
                                fullWidth
                                placeholder={SAMPLE_CSV}
                                value={csvText}
                                onChange={(e) => setCsvText(e.target.value)}
                                helperText={
                                    isId
                                        ? 'Mendukung hingga 7.500+ baris. Kolom wajib: NIK KDMP. Kolom opsional: Nama KDMP, Desa, Kecamatan, Kabupaten, Provinsi.'
                                        : 'Supports 7,500+ rows. Required column: NIK KDMP. Optional: Nama KDMP, Desa, Kecamatan, Kabupaten, Provinsi.'
                                }
                            />
                        </>
                    ) : (
                        <>
                            {!sheetsConfigured && (
                                <Alert severity="warning">
                                    {isId
                                        ? 'URL Web App Google Sheets belum diatur. Buka Pengaturan terlebih dahulu.'
                                        : 'Google Sheets Web App URL is not configured yet. Set it in Settings first.'}
                                </Alert>
                            )}
                            <Typography variant="body2" color="text.secondary">
                                {isId
                                    ? 'Masukkan nama tab Sheet yang berisi daftar master KDMP (kosongkan untuk tab pertama).'
                                    : 'Enter the Sheet tab name containing your master KDMP list (leave blank for the first tab).'}
                            </Typography>
                            <TextField
                                size="small"
                                fullWidth
                                label={isId ? 'Nama Tab Master' : 'Master Sheet Tab Name'}
                                placeholder="Master KDMP"
                                value={sheetName}
                                onChange={(e) => setSheetName(e.target.value)}
                            />
                        </>
                    )}
                </Stack>
            </DialogContent>

            <DialogActions sx={{ px: 3, py: 1.75 }}>
                <Button onClick={onClose} disabled={busy} color="inherit">
                    {isId ? 'Batal' : 'Cancel'}
                </Button>
                <Button
                    variant="contained"
                    disabled={busy || (tab === 0 ? !csvText.trim() : !sheetsConfigured)}
                    startIcon={busy ? <CircularProgress size={16} color="inherit" /> : undefined}
                    onClick={() => void handleSubmit()}
                >
                    {busy ? (isId ? 'Mengimpor…' : 'Importing…') : isId ? 'Impor Data' : 'Import Now'}
                </Button>
            </DialogActions>
        </Dialog>
    );
}
