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
import { formatShortTime } from '../utils/formatters';

interface QrCodeCardProps {
    qrDataUrl: string;
    qrUpdatedAt?: string | null;
}

export function QrCodeCard({ qrDataUrl, qrUpdatedAt }: QrCodeCardProps) {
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
                            Scan WhatsApp Web QR Code
                        </Typography>
                        <Typography variant="body2">
                            Open <strong>WhatsApp</strong> on your phone → <strong>Settings</strong> →{' '}
                            <strong>Linked Devices</strong> → <strong>Link a Device</strong> and scan this code.
                        </Typography>
                        <Typography variant="caption" color="text.secondary">
                            Auto-refreshes every ~5 seconds
                            {qrUpdatedAt ? ` · Updated ${formatShortTime(qrUpdatedAt)}` : ''}. This panel closes
                            automatically once connected.
                        </Typography>
                        <Box sx={{ pt: 0.5 }}>
                            <Button
                                size="small"
                                variant="outlined"
                                color="inherit"
                                startIcon={<ZoomInIcon fontSize="small" />}
                                onClick={() => setEnlarged(true)}
                            >
                                Enlarge QR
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
                            alt="WhatsApp Web QR Code"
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
                    <span>Scan WhatsApp Web QR</span>
                    <IconButton size="small" onClick={() => setEnlarged(false)}>
                        <CloseIcon fontSize="small" />
                    </IconButton>
                </DialogTitle>
                <DialogContent sx={{ display: 'flex', flexDirection: 'column', alignItems: 'center', pb: 3 }}>
                    <Paper elevation={1} sx={{ p: 2, bgcolor: '#ffffff', borderRadius: 2, mb: 1.5 }}>
                        <Box
                            component="img"
                            src={qrDataUrl}
                            alt="WhatsApp Web QR Code Enlarged"
                            sx={{ display: 'block', width: 280, height: 280, objectFit: 'contain' }}
                        />
                    </Paper>
                    <Typography variant="caption" color="text.secondary" align="center">
                        WhatsApp → Settings → Linked Devices → Link a Device
                    </Typography>
                </DialogContent>
            </Dialog>
        </>
    );
}
