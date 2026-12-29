import { useEffect, useState } from 'react';
import {
    Alert,
    Box,
    Button,
    Chip,
    CircularProgress,
    Paper,
    Stack,
    Typography,
} from '@mui/material';
import SystemUpdateAltIcon from '@mui/icons-material/SystemUpdateAlt';
import { checkForAppUpdate, fetchAppVersion } from '../../api';
import { useI18n } from '../../i18n/I18nContext';
import { MONO_FONT } from '../../theme';
import type { UpdateCheckInfo } from '../../types';

interface AboutUpdatesCardProps {
    updateInfo?: UpdateCheckInfo | null;
    installingUpdate?: boolean;
    onInstallUpdate?: () => void;
    onUpdateInfo?: (info: UpdateCheckInfo) => void;
}

export function AboutUpdatesCard({
    updateInfo = null,
    installingUpdate = false,
    onInstallUpdate,
    onUpdateInfo,
}: AboutUpdatesCardProps) {
    const { lang } = useI18n();
    const isId = lang === 'id';

    const [appVersion, setAppVersion] = useState<string>(updateInfo?.currentVersion || '');
    const [checking, setChecking] = useState(false);
    const [localResult, setLocalResult] = useState<UpdateCheckInfo | null>(updateInfo);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        if (updateInfo) {
            setLocalResult(updateInfo);
            if (updateInfo.currentVersion) setAppVersion(updateInfo.currentVersion);
        }
    }, [updateInfo]);

    useEffect(() => {
        if (appVersion) return;
        fetchAppVersion()
            .then((r) => setAppVersion(r.version))
            .catch(() => {});
    }, [appVersion]);

    const handleCheck = async () => {
        setChecking(true);
        setError(null);
        try {
            const info = await checkForAppUpdate(true);
            setLocalResult(info);
            if (info.currentVersion) setAppVersion(info.currentVersion);
            onUpdateInfo?.(info);
        } catch (err: unknown) {
            setError(err instanceof Error ? err.message : 'Update check failed');
        } finally {
            setChecking(false);
        }
    };

    const result = localResult;
    const isOffline = Boolean(result && (result as UpdateCheckInfo & { offline?: boolean }).offline);

    return (
        <Paper variant="outlined" sx={{ p: 2, borderRadius: 2.5 }}>
            <Stack spacing={1.25}>
                <Stack
                    direction={{ xs: 'column', sm: 'row' }}
                    spacing={1.25}
                    alignItems={{ xs: 'flex-start', sm: 'center' }}
                    justifyContent="space-between"
                >
                    <Stack direction="row" spacing={1.25} alignItems="center">
                        <SystemUpdateAltIcon color="action" />
                        <Box>
                            <Stack direction="row" spacing={1} alignItems="center">
                                <Typography variant="subtitle2" fontWeight={700}>
                                    {isId ? 'Tentang & Pembaruan' : 'About & Updates'}
                                </Typography>
                                {appVersion && (
                                    <Chip
                                        size="small"
                                        variant="outlined"
                                        label={`v${appVersion}`}
                                        sx={{ fontFamily: MONO_FONT, fontSize: '0.7rem', height: 22 }}
                                    />
                                )}
                            </Stack>
                            <Typography variant="caption" color="text.secondary">
                                {isId
                                    ? 'Periksa rilis terbaru. Foto, database SQLite & sesi login tetap aman.'
                                    : 'Check for new releases. Photos, SQLite database & login session stay safe.'}
                            </Typography>
                        </Box>
                    </Stack>

                    <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                        <Button
                            size="small"
                            variant="outlined"
                            disabled={checking || installingUpdate}
                            startIcon={checking ? <CircularProgress size={14} /> : <SystemUpdateAltIcon fontSize="small" />}
                            onClick={() => void handleCheck()}
                            sx={{ borderRadius: 1.5 }}
                        >
                            {checking
                                ? isId
                                    ? 'Memeriksa…'
                                    : 'Checking…'
                                : isId
                                  ? 'Periksa Pembaruan'
                                  : 'Check Updates'}
                        </Button>

                        {result && !result.updateAvailable && !isOffline && (
                            <Chip
                                size="small"
                                color="success"
                                variant="outlined"
                                label={isId ? 'Sudah terbaru' : 'Up to date'}
                            />
                        )}

                        {result && isOffline && (
                            <Chip
                                size="small"
                                color="default"
                                variant="outlined"
                                label={isId ? 'Offline / coba lagi nanti' : 'Offline / try later'}
                            />
                        )}

                        {result?.updateAvailable && (
                            result.canAutoInstall && onInstallUpdate ? (
                                <Button
                                    size="small"
                                    color="warning"
                                    variant="contained"
                                    disabled={installingUpdate}
                                    onClick={onInstallUpdate}
                                >
                                    {installingUpdate
                                        ? isId
                                            ? 'Mengunduh…'
                                            : 'Downloading…'
                                        : isId
                                          ? `Update ke v${result.latestVersion}`
                                          : `Update to v${result.latestVersion}`}
                                </Button>
                            ) : (
                                <Button
                                    size="small"
                                    color="warning"
                                    variant="contained"
                                    component="a"
                                    href={result.releaseUrl}
                                    target="_blank"
                                    rel="noreferrer"
                                >
                                    {isId ? `Unduh v${result.latestVersion}` : `Download v${result.latestVersion}`}
                                </Button>
                            )
                        )}
                    </Stack>
                </Stack>

                {error && <Alert severity="error" sx={{ py: 0 }}>{error}</Alert>}
            </Stack>
        </Paper>
    );
}
