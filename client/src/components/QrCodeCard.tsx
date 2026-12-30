import { useState } from 'react';
import {
    Alert,
    Box,
    Button,
    Dialog,
    DialogContent,
    DialogTitle,
    IconButton,
    Paper,
    Stack,
    Typography,
} from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';
import QrCodeScannerIcon from '@mui/icons-material/QrCodeScanner';
import ZoomInIcon from '@mui/icons-material/ZoomIn';
import { useI18n } from '../i18n/I18nContext';
import { formatShortTime } from '../utils/formatters';

interface QrCodeCardProps {
    qrDataUrl: string;
    qrUpdatedAt?: string | null;
}

export function QrCodeCard({ qrDataUrl, qrUpdatedAt }: QrCodeCardProps) {
    const { t } = useI18n();
    const [enlarged, setEnlarged] = useState(false);

    return (
        <>
            <Alert
                severity="warning"
                icon={<QrCodeScannerIcon />}
                sx={{
                    mt: 1.5,
                    alignItems: 'center',
                    '& .MuiAlert-message': { width: '100%' },
                }}
            >
                <Stack
                    direction={{ xs: 'column', sm: 'row' }}
                    spacing={2}
                    alignItems={{ xs: 'flex-start', sm: 'center' }}
                    justifyContent="space-between"
                >
                    <Stack spacing={0.5}>
                        <Typography variant="subtitle2" fontWeight={700}>
                            {t('qr.title')}
                        </Typography>
                        <Typography variant="body2">{t('qr.instructions')}</Typography>
                        <Typography variant="caption" color="text.secondary">
                            {t('qr.autoRefresh')}
                            {qrUpdatedAt ? ` · ${formatShortTime(qrUpdatedAt)}` : ''}
                        </Typography>
                        <Box sx={{ pt: 0.5 }}>
                            <Button
                                size="small"
                                variant="outlined"
                                color="inherit"
                                startIcon={<ZoomInIcon fontSize="small" />}
                                onClick={() => setEnlarged(true)}
                            >
                                {t('qr.enlarge')}
                            </Button>
                        </Box>
                    </Stack>

                    <Paper
                        elevation={2}
                        onClick={() => setEnlarged(true)}
                        sx={{
                            p: 1.25,
                            bgcolor: '#ffffff',
                            borderRadius: 2,
                            cursor: 'pointer',
                            flexShrink: 0,
                        }}
                    >
                        <Box
                            component="img"
                            src={qrDataUrl}
                            alt={t('qr.title')}
                            sx={{
                                display: 'block',
                                width: 176,
                                height: 176,
                                objectFit: 'contain',
                            }}
                        />
                    </Paper>
                </Stack>
            </Alert>

            <Dialog open={enlarged} onClose={() => setEnlarged(false)} maxWidth="xs" fullWidth>
                <DialogTitle sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <span>{t('qr.title')}</span>
                    <IconButton size="small" onClick={() => setEnlarged(false)} aria-label={t('common.close')}>
                        <CloseIcon fontSize="small" />
                    </IconButton>
                </DialogTitle>
                <DialogContent sx={{ textAlign: 'center', pb: 3 }}>
                    <Paper
                        variant="outlined"
                        sx={{ display: 'inline-block', p: 2, bgcolor: '#ffffff', borderRadius: 2 }}
                    >
                        <Box
                            component="img"
                            src={qrDataUrl}
                            alt={t('qr.title')}
                            sx={{ display: 'block', width: 280, height: 280, objectFit: 'contain' }}
                        />
                    </Paper>
                    <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 1.5 }}>
                        {t('qr.instructions')}
                    </Typography>
                </DialogContent>
            </Dialog>
        </>
    );
}
