import { useEffect, useState } from 'react';
import {
    Alert,
    Button,
    CircularProgress,
    Dialog,
    DialogActions,
    DialogContent,
    DialogTitle,
    FormControl,
    Grid,
    IconButton,
    InputLabel,
    MenuItem,
    Select,
    Stack,
    TextField,
    Typography,
} from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';
import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import SaveIcon from '@mui/icons-material/Save';
import { updateKdmpSite } from '../../api';
import { useI18n } from '../../i18n/I18nContext';
import { MONO_FONT } from '../../theme';
import type { KdmpSite, KdmpStatus } from '../../types';

interface KdmpEditDialogProps {
    site: KdmpSite | null;
    onClose: () => void;
    onSaved: (updated: KdmpSite, previousNik: string) => void;
    onNotify: (message: string, severity?: 'success' | 'error' | 'info') => void;
}

export function KdmpEditDialog({ site, onClose, onSaved, onNotify }: KdmpEditDialogProps) {
    const { lang } = useI18n();
    const isId = lang === 'id';

    const [nikKdmp, setNikKdmp] = useState('');
    const [namaKdmp, setNamaKdmp] = useState('');
    const [desa, setDesa] = useState('');
    const [kecamatan, setKecamatan] = useState('');
    const [kabupaten, setKabupaten] = useState('');
    const [provinsi, setProvinsi] = useState('');
    const [driveFolderUrl, setDriveFolderUrl] = useState('');
    const [status, setStatus] = useState<KdmpStatus>('Waiting');
    const [reason, setReason] = useState('');
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        if (!site) return;
        setNikKdmp(site.nikKdmp);
        setNamaKdmp(site.namaKdmp || '');
        setDesa(site.desa || '');
        setKecamatan(site.kecamatan || '');
        setKabupaten(site.kabupaten || '');
        setProvinsi(site.provinsi || '');
        setDriveFolderUrl(site.driveFolderUrl || '');
        setStatus(site.status);
        setReason(site.reason || '');
        setError(null);
    }, [site]);

    if (!site) return null;

    const nikChanged = nikKdmp.trim().toLowerCase() !== site.nikKdmp.trim().toLowerCase();

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!nikKdmp.trim()) {
            setError(isId ? 'NIK KDMP tidak boleh kosong.' : 'NIK KDMP cannot be empty.');
            return;
        }
        setSaving(true);
        setError(null);
        try {
            const res = await updateKdmpSite(site.nikKdmp, {
                nikKdmp: nikKdmp.trim(),
                namaKdmp: namaKdmp.trim(),
                desa: desa.trim(),
                kecamatan: kecamatan.trim(),
                kabupaten: kabupaten.trim(),
                provinsi: provinsi.trim(),
                driveFolderUrl: driveFolderUrl.trim(),
                status,
                reason: reason.trim(),
            });
            onNotify(res.message, 'success');
            onSaved(res.site, res.previousNik);
            onClose();
        } catch (err: unknown) {
            setError(err instanceof Error ? err.message : 'Failed to update KDMP');
        } finally {
            setSaving(false);
        }
    };

    return (
        <Dialog open={Boolean(site)} onClose={saving ? undefined : onClose} maxWidth="sm" fullWidth>
            <form onSubmit={(e) => void handleSubmit(e)}>
                <DialogTitle sx={{ pb: 1 }}>
                    <Stack direction="row" alignItems="center" justifyContent="space-between">
                        <Stack direction="row" spacing={1} alignItems="center">
                            <EditOutlinedIcon color="primary" />
                            <Typography variant="h6" fontWeight={700}>
                                {isId ? 'Edit Data KDMP' : 'Edit KDMP Record'}
                            </Typography>
                        </Stack>
                        <IconButton size="small" onClick={onClose} disabled={saving}>
                            <CloseIcon fontSize="small" />
                        </IconButton>
                    </Stack>
                </DialogTitle>

                <DialogContent dividers>
                    <Stack spacing={2}>
                        {error && <Alert severity="error">{error}</Alert>}

                        <TextField
                            size="small"
                            fullWidth
                            required
                            label="NIK KDMP"
                            value={nikKdmp}
                            onChange={(e) => setNikKdmp(e.target.value)}
                            slotProps={{ htmlInput: { style: { fontFamily: MONO_FONT } } }}
                            helperText={
                                nikChanged
                                    ? isId
                                        ? 'Semua foto & riwayat validasi akan dipindahkan otomatis ke NIK baru.'
                                        : 'All linked photos & validation logs will move automatically to the new NIK.'
                                    : undefined
                            }
                        />

                        <TextField
                            size="small"
                            fullWidth
                            label={isId ? 'Nama KDMP' : 'KDMP Name'}
                            value={namaKdmp}
                            onChange={(e) => setNamaKdmp(e.target.value)}
                        />

                        <Grid container spacing={1.5}>
                            <Grid size={{ xs: 12, sm: 6 }}>
                                <TextField
                                    size="small"
                                    fullWidth
                                    label={isId ? 'Desa / Kelurahan' : 'Village'}
                                    value={desa}
                                    onChange={(e) => setDesa(e.target.value)}
                                />
                            </Grid>
                            <Grid size={{ xs: 12, sm: 6 }}>
                                <TextField
                                    size="small"
                                    fullWidth
                                    label={isId ? 'Kecamatan' : 'District'}
                                    value={kecamatan}
                                    onChange={(e) => setKecamatan(e.target.value)}
                                />
                            </Grid>
                            <Grid size={{ xs: 12, sm: 6 }}>
                                <TextField
                                    size="small"
                                    fullWidth
                                    label={isId ? 'Kabupaten / Kota' : 'Regency / City'}
                                    value={kabupaten}
                                    onChange={(e) => setKabupaten(e.target.value)}
                                />
                            </Grid>
                            <Grid size={{ xs: 12, sm: 6 }}>
                                <TextField
                                    size="small"
                                    fullWidth
                                    label={isId ? 'Provinsi' : 'Province'}
                                    value={provinsi}
                                    onChange={(e) => setProvinsi(e.target.value)}
                                />
                            </Grid>
                        </Grid>

                        <TextField
                            size="small"
                            fullWidth
                            label={isId ? 'Link Folder Google Drive (Opsional)' : 'Google Drive Folder URL (Optional)'}
                            placeholder="https://drive.google.com/drive/folders/…"
                            value={driveFolderUrl}
                            onChange={(e) => setDriveFolderUrl(e.target.value)}
                        />

                        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
                            <FormControl size="small" sx={{ minWidth: 160 }}>
                                <InputLabel>Status</InputLabel>
                                <Select
                                    label="Status"
                                    value={status}
                                    onChange={(e) => setStatus(e.target.value as KdmpStatus)}
                                >
                                    <MenuItem value="Waiting">Waiting</MenuItem>
                                    <MenuItem value="Pending">Pending</MenuItem>
                                    <MenuItem value="Done">Done</MenuItem>
                                </Select>
                            </FormControl>
                            <TextField
                                size="small"
                                fullWidth
                                label={isId ? 'Alasan / Catatan' : 'Reason / Remark'}
                                value={reason}
                                onChange={(e) => setReason(e.target.value)}
                            />
                        </Stack>
                    </Stack>
                </DialogContent>

                <DialogActions sx={{ px: 2.5, py: 1.5 }}>
                    <Button onClick={onClose} color="inherit" disabled={saving}>
                        {isId ? 'Batal' : 'Cancel'}
                    </Button>
                    <Button
                        type="submit"
                        variant="contained"
                        disabled={saving}
                        startIcon={saving ? <CircularProgress size={15} color="inherit" /> : <SaveIcon />}
                    >
                        {saving ? (isId ? 'Menyimpan…' : 'Saving…') : isId ? 'Simpan' : 'Save Changes'}
                    </Button>
                </DialogActions>
            </form>
        </Dialog>
    );
}
