import {
    Alert,
    Box,
    Button,
    Chip,
    LinearProgress,
    Paper,
    Stack,
    Typography,
} from '@mui/material';
import QrCodeScannerIcon from '@mui/icons-material/QrCodeScanner';
import type { WatcherSnapshot } from '../types';

interface CompactLiveBannerProps {
    snapshot: WatcherSnapshot | null;
    onGoToDashboard: () => void;
    onOpenGroupPicker: () => void;
}

export function CompactLiveBanner({
    snapshot,
    onGoToDashboard,
    onOpenGroupPicker,
}: CompactLiveBannerProps) {
    if (!snapshot) return null;

    const { state, statusDetail, progress, validation, qrDataUrl } = snapshot.runtime;
    const isWatcherActive = state !== 'Idle';
    const isValidating = Boolean(validation?.running);

    if (!isWatcherActive && !isValidating && !qrDataUrl) {
        return null;
    }

    if (qrDataUrl) {
        return (
            <Alert
                severity="warning"
                icon={<QrCodeScannerIcon />}
                action={
                    <Button size="small" color="inherit" variant="outlined" onClick={onGoToDashboard}>
                        Scan QR on Dashboard
                    </Button>
                }
            >
                <strong>WhatsApp QR Code Ready:</strong> Open Dashboard to scan and link WhatsApp Web.
            </Alert>
        );
    }

    const activeProgress = isValidating && validation
        ? {
              label: validation.currentLabel || `Validating ${validation.completed}/${validation.total} photos…`,
              percent: validation.percent,
              indeterminate: false,
              chipLabel: `Validating ${validation.completed}/${validation.total}`,
              color: 'info' as const,
          }
        : {
              label: progress.currentLabel || statusDetail,
              percent: progress.percent,
              indeterminate: progress.phase === 'scanning' || state === 'Starting',
              chipLabel: state,
              color: state === 'Error' ? ('error' as const) : state === 'Paused' ? ('warning' as const) : ('success' as const),
          };

    return (
        <Paper variant="outlined" sx={{ px: 2, py: 1.25 }}>
            <Stack spacing={0.75}>
                <Stack
                    direction={{ xs: 'column', sm: 'row' }}
                    justifyContent="space-between"
                    alignItems={{ xs: 'flex-start', sm: 'center' }}
                    spacing={1}
                >
                    <Stack direction="row" spacing={1} alignItems="center" sx={{ minWidth: 0 }}>
                        <Chip
                            size="small"
                            label={activeProgress.chipLabel}
                            color={activeProgress.color}
                            sx={{ fontWeight: 700, fontSize: '0.72rem' }}
                        />
                        <Typography variant="body2" noWrap>
                            {activeProgress.label}
                        </Typography>
                    </Stack>

                    <Stack direction="row" spacing={1} flexShrink={0}>
                        {state === 'Selecting Groups' && (
                            <Button size="small" variant="contained" onClick={onOpenGroupPicker}>
                                Choose Groups
                            </Button>
                        )}
                        <Button size="small" variant="text" onClick={onGoToDashboard}>
                            View on Dashboard
                        </Button>
                    </Stack>
                </Stack>

                {(isValidating || progress.phase === 'scanning' || progress.phase === 'downloading') && (
                    <Box>
                        <LinearProgress
                            variant={activeProgress.indeterminate ? 'indeterminate' : 'determinate'}
                            value={Math.max(0, Math.min(100, activeProgress.percent || 0))}
                            sx={{ height: 5, borderRadius: 999 }}
                        />
                    </Box>
                )}
            </Stack>
        </Paper>
    );
}
