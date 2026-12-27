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
import { useI18n } from '../i18n/I18nContext';
import type { WatcherSnapshot } from '../types';
import { deriveWatcherProgressDisplay } from '../utils/statusBadges';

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
    const { t } = useI18n();
    if (!snapshot) return null;

    const { state, qrDataUrl } = snapshot.runtime;
    const progressDisplay = deriveWatcherProgressDisplay(snapshot);

    // Only appear when Watcher or Validation is actively running, waiting for QR, or in Error
    if (!progressDisplay.active && !qrDataUrl) {
        return null;
    }

    if (qrDataUrl) {
        return (
            <Alert
                severity="warning"
                icon={<QrCodeScannerIcon />}
                action={
                    <Button size="small" color="inherit" variant="outlined" onClick={onGoToDashboard}>
                        {t('banner.viewDashboard')}
                    </Button>
                }
            >
                <strong>{t('banner.qrReady')}</strong>
            </Alert>
        );
    }

    return (
        <Paper
            variant="outlined"
            sx={{
                px: 2,
                py: 1.15,
                borderRadius: 2,
                borderColor: state === 'Error' ? 'error.main' : 'divider',
            }}
        >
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
                            label={progressDisplay.chipLabel}
                            color={progressDisplay.color}
                            sx={{ fontWeight: 700, fontSize: '0.72rem' }}
                        />
                        <Typography variant="body2" noWrap>
                            {progressDisplay.label}
                        </Typography>
                    </Stack>

                    <Stack direction="row" spacing={1} flexShrink={0}>
                        {state === 'Selecting Groups' && (
                            <Button size="small" variant="contained" onClick={onOpenGroupPicker}>
                                {t('banner.pickGroupsNow')}
                            </Button>
                        )}
                        <Button size="small" variant="text" onClick={onGoToDashboard}>
                            {t('banner.viewDashboard')}
                        </Button>
                    </Stack>
                </Stack>

                {progressDisplay.showBar && (
                    <Box>
                        <LinearProgress
                            variant={progressDisplay.indeterminate ? 'indeterminate' : 'determinate'}
                            value={Math.max(0, Math.min(100, progressDisplay.percent))}
                            sx={{ height: 5, borderRadius: 999 }}
                        />
                    </Box>
                )}
            </Stack>
        </Paper>
    );
}
