import { useCallback, useEffect, useMemo, useState } from 'react';
import {
    Alert,
    Box,
    Button,
    Chip,
    CircularProgress,
    Container,
    Divider,
    Paper,
    Stack,
    Switch,
    TextField,
    Typography,
} from '@mui/material';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import LockOutlinedIcon from '@mui/icons-material/LockOutlined';
import RestartAltIcon from '@mui/icons-material/RestartAlt';
import SaveIcon from '@mui/icons-material/Save';
import {
    fetchDevConfig,
    fetchDevStatus,
    resetDevConfig,
    setDevPassphrase,
    unlockDevConsole,
    updateDevConfig,
    type DevConfigField,
    type DevConfigPayload,
} from '../../api';
import { MONO_FONT } from '../../theme';

const DEV_TOKEN_KEY = 'wa-drive-batcher-dev-token';

const GROUP_LABELS: Record<DevConfigField['group'], string> = {
    updater: 'Auto-Updater & GitHub Releases',
    kdmp: 'KDMP Table & Collage Generator',
    thumbnails: 'Thumbnail Cache (sharp)',
    validation: 'OCR, Geocode, AI & Inspector',
    runtime: 'Google Sheets & Watcher Runtime',
};

export function DevConfigPage({ onExit }: { onExit: () => void }) {
    const [token, setToken] = useState<string>(() => {
        try {
            return window.sessionStorage.getItem(DEV_TOKEN_KEY) || '';
        } catch {
            return '';
        }
    });
    const [status, setStatus] = useState<{ checked: boolean; hasPassphrase: boolean; unlocked: boolean }>({
        checked: false,
        hasPassphrase: false,
        unlocked: false,
    });
    const [passInput, setPassInput] = useState('');
    const [newPass, setNewPass] = useState('');
    const [payload, setPayload] = useState<DevConfigPayload | null>(null);
    const [draft, setDraft] = useState<Record<string, string | number | boolean>>({});
    const [dirty, setDirty] = useState(false);
    const [saving, setSaving] = useState(false);
    const [msg, setMsg] = useState<{ text: string; severity: 'success' | 'error' | 'info' } | null>(null);
    const [showRawJson, setShowRawJson] = useState(false);

    const loadConfig = useCallback(async (tok: string) => {
        const res = await fetchDevConfig(tok);
        setPayload(res);
        setDraft({ ...res.effective });
        setDirty(false);
    }, []);

    useEffect(() => {
        let cancelled = false;
        fetchDevStatus(token)
            .then((s) => {
                if (cancelled) return;
                setStatus({ checked: true, hasPassphrase: s.hasPassphrase, unlocked: s.unlocked });
                if (s.unlocked) {
                    void loadConfig(token).catch((err: unknown) => {
                        setMsg({
                            text: err instanceof Error ? err.message : 'Failed to load dev config',
                            severity: 'error',
                        });
                    });
                }
            })
            .catch((err: unknown) => {
                if (cancelled) return;
                setStatus({ checked: true, hasPassphrase: false, unlocked: false });
                setMsg({
                    text: err instanceof Error ? err.message : 'Developer console requires localhost access.',
                    severity: 'error',
                });
            });
        return () => {
            cancelled = true;
        };
    }, [token, loadConfig]);

    const handleUnlock = async () => {
        setMsg(null);
        try {
            const res = await unlockDevConsole(passInput);
            setToken(res.token);
            try {
                window.sessionStorage.setItem(DEV_TOKEN_KEY, res.token);
            } catch {
                // Ignore
            }
            setStatus((prev) => ({ ...prev, unlocked: true }));
            setPassInput('');
            await loadConfig(res.token);
        } catch (err: unknown) {
            setMsg({ text: err instanceof Error ? err.message : 'Unlock failed', severity: 'error' });
        }
    };

    const handleSave = async () => {
        if (!payload) return;
        setSaving(true);
        setMsg(null);
        try {
            const res = await updateDevConfig(draft, token);
            setPayload(res);
            setDraft({ ...res.effective });
            setDirty(false);
            setMsg({ text: 'Developer config saved and applied live.', severity: 'success' });
        } catch (err: unknown) {
            setMsg({ text: err instanceof Error ? err.message : 'Save failed', severity: 'error' });
        } finally {
            setSaving(false);
        }
    };

    const handleReset = async () => {
        setSaving(true);
        setMsg(null);
        try {
            const res = await resetDevConfig(token);
            setPayload(res);
            setDraft({ ...res.effective });
            setDirty(false);
            setMsg({ text: 'All developer settings reset to defaults.', severity: 'info' });
        } catch (err: unknown) {
            setMsg({ text: err instanceof Error ? err.message : 'Reset failed', severity: 'error' });
        } finally {
            setSaving(false);
        }
    };

    const handleSavePassphrase = async (clear = false) => {
        setMsg(null);
        try {
            const res = await setDevPassphrase(clear ? '' : newPass, token);
            setToken(res.token || '');
            try {
                if (res.token) window.sessionStorage.setItem(DEV_TOKEN_KEY, res.token);
                else window.sessionStorage.removeItem(DEV_TOKEN_KEY);
            } catch {
                // Ignore
            }
            setStatus((prev) => ({ ...prev, hasPassphrase: res.hasPassphrase, unlocked: true }));
            setNewPass('');
            setMsg({
                text: res.hasPassphrase ? 'Developer passphrase updated.' : 'Developer passphrase cleared.',
                severity: 'success',
            });
        } catch (err: unknown) {
            setMsg({ text: err instanceof Error ? err.message : 'Passphrase update failed', severity: 'error' });
        }
    };

    const groupedFields = useMemo(() => {
        const groups = new Map<DevConfigField['group'], DevConfigField[]>();
        for (const f of payload?.schema || []) {
            const arr = groups.get(f.group) || [];
            arr.push(f);
            groups.set(f.group, arr);
        }
        return Array.from(groups.entries());
    }, [payload?.schema]);

    const overrideCount = Object.keys(payload?.overrides || {}).length;

    return (
        <Container maxWidth="lg" sx={{ py: 3 }}>
            <Stack spacing={2.5}>
                <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ xs: 'flex-start', sm: 'center' }} spacing={1.5}>
                    <Stack direction="row" spacing={1.25} alignItems="center">
                        <Button size="small" variant="outlined" startIcon={<ArrowBackIcon />} onClick={onExit}>
                            Exit to App
                        </Button>
                        <Box>
                            <Stack direction="row" spacing={1} alignItems="center">
                                <Typography variant="h6" fontWeight={800}>
                                    Developer Runtime Config
                                </Typography>
                                <Chip size="small" label="/#/__dev" sx={{ fontFamily: MONO_FONT, fontSize: '0.7rem' }} />
                                {overrideCount > 0 && (
                                    <Chip size="small" color="warning" label={`${overrideCount} override(s)`} />
                                )}
                            </Stack>
                            <Typography variant="caption" color="text.secondary">
                                Loopback-only hidden console — changes apply immediately and persist in SQLite without editing source code.
                            </Typography>
                        </Box>
                    </Stack>

                    {status.unlocked && payload && (
                        <Stack direction="row" spacing={1}>
                            <Button size="small" variant="text" onClick={() => setShowRawJson((v) => !v)}>
                                {showRawJson ? 'Hide JSON' : 'Show JSON'}
                            </Button>
                            <Button
                                size="small"
                                color="inherit"
                                variant="outlined"
                                disabled={saving}
                                startIcon={<RestartAltIcon />}
                                onClick={() => void handleReset()}
                            >
                                Reset All
                            </Button>
                            <Button
                                size="small"
                                variant="contained"
                                disabled={saving || !dirty}
                                startIcon={saving ? <CircularProgress size={14} color="inherit" /> : <SaveIcon />}
                                onClick={() => void handleSave()}
                            >
                                Save &amp; Apply
                            </Button>
                        </Stack>
                    )}
                </Stack>

                {msg && (
                    <Alert severity={msg.severity} onClose={() => setMsg(null)}>
                        {msg.text}
                    </Alert>
                )}

                {!status.checked ? (
                    <Paper variant="outlined" sx={{ p: 6, textAlign: 'center' }}>
                        <CircularProgress size={26} />
                    </Paper>
                ) : !status.unlocked ? (
                    <Paper variant="outlined" sx={{ p: 4, maxWidth: 420, mx: 'auto', width: '100%' }}>
                        <Stack spacing={2} alignItems="center">
                            <LockOutlinedIcon color="primary" fontSize="large" />
                            <Typography variant="subtitle1" fontWeight={700}>
                                Developer Console Locked
                            </Typography>
                            <TextField
                                fullWidth
                                size="small"
                                type="password"
                                label="Developer Passphrase"
                                value={passInput}
                                onChange={(e) => setPassInput(e.target.value)}
                                onKeyDown={(e) => {
                                    if (e.key === 'Enter') void handleUnlock();
                                }}
                            />
                            <Button fullWidth variant="contained" onClick={() => void handleUnlock()}>
                                Unlock
                            </Button>
                        </Stack>
                    </Paper>
                ) : !payload ? (
                    <Paper variant="outlined" sx={{ p: 6, textAlign: 'center' }}>
                        <CircularProgress size={26} />
                    </Paper>
                ) : (
                    <>
                        {showRawJson && (
                            <Paper variant="outlined" sx={{ p: 2, borderRadius: 2 }}>
                                <Typography variant="caption" fontWeight={700} color="text.secondary" display="block" sx={{ mb: 1 }}>
                                    ACTIVE OVERRIDES JSON
                                </Typography>
                                <Box
                                    component="pre"
                                    sx={{
                                        m: 0,
                                        p: 1.5,
                                        borderRadius: 1.5,
                                        bgcolor: 'action.hover',
                                        fontFamily: MONO_FONT,
                                        fontSize: '0.75rem',
                                        overflowX: 'auto',
                                    }}
                                >
                                    {JSON.stringify(payload.overrides, null, 2)}
                                </Box>
                            </Paper>
                        )}

                        {groupedFields.map(([groupId, fields]) => (
                            <Paper key={groupId} variant="outlined" sx={{ p: 2.25, borderRadius: 2.25 }}>
                                <Typography variant="subtitle2" fontWeight={800} sx={{ mb: 1.5 }}>
                                    {GROUP_LABELS[groupId]}
                                </Typography>
                                <Stack divider={<Divider flexItem />} spacing={1.25}>
                                    {fields.map((field) => {
                                        const val = draft[field.key];
                                        const isOverridden = val !== field.default;
                                        return (
                                            <Stack
                                                key={field.key}
                                                direction={{ xs: 'column', sm: 'row' }}
                                                spacing={1.5}
                                                alignItems={{ xs: 'flex-start', sm: 'center' }}
                                                justifyContent="space-between"
                                                sx={{ pt: 0.5 }}
                                            >
                                                <Box sx={{ minWidth: 0, flex: 1 }}>
                                                    <Stack direction="row" spacing={0.75} alignItems="center" flexWrap="wrap">
                                                        <Typography variant="body2" fontWeight={600}>
                                                            {field.label}
                                                        </Typography>
                                                        {isOverridden && (
                                                            <Chip size="small" color="warning" variant="outlined" label="modified" sx={{ height: 18, fontSize: '0.62rem' }} />
                                                        )}
                                                    </Stack>
                                                    <Typography variant="caption" color="text.secondary" sx={{ fontFamily: MONO_FONT, fontSize: '0.68rem' }}>
                                                        {field.key} · default: {String(field.default)}
                                                        {field.min !== undefined ? ` · range [${field.min}..${field.max}]` : ''}
                                                    </Typography>
                                                </Box>

                                                {field.type === 'boolean' ? (
                                                    <Switch
                                                        checked={Boolean(val)}
                                                        onChange={(e) => {
                                                            setDraft((prev) => ({ ...prev, [field.key]: e.target.checked }));
                                                            setDirty(true);
                                                        }}
                                                    />
                                                ) : (
                                                    <TextField
                                                        size="small"
                                                        type={field.type === 'number' ? 'number' : 'text'}
                                                        value={val ?? ''}
                                                        onChange={(e) => {
                                                            setDraft((prev) => ({
                                                                ...prev,
                                                                [field.key]:
                                                                    field.type === 'number'
                                                                        ? e.target.value === ''
                                                                            ? ''
                                                                            : Number(e.target.value)
                                                                        : e.target.value,
                                                            }));
                                                            setDirty(true);
                                                        }}
                                                        sx={{ width: { xs: '100%', sm: field.type === 'number' ? 180 : 320 } }}
                                                    />
                                                )}
                                            </Stack>
                                        );
                                    })}
                                </Stack>
                            </Paper>
                        ))}

                        {/* Optional Passphrase Management */}
                        <Paper variant="outlined" sx={{ p: 2.25, borderRadius: 2.25 }}>
                            <Typography variant="subtitle2" fontWeight={800} sx={{ mb: 0.5 }}>
                                Optional Passphrase Lock
                            </Typography>
                            <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 1.5 }}>
                                Status: {status.hasPassphrase ? 'Protected with passphrase' : 'Open on localhost (no passphrase)'}.
                            </Typography>
                            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
                                <TextField
                                    size="small"
                                    type="password"
                                    placeholder="New passphrase (min 4 chars)"
                                    value={newPass}
                                    onChange={(e) => setNewPass(e.target.value)}
                                    sx={{ maxWidth: 300 }}
                                />
                                <Button variant="outlined" size="small" disabled={newPass.trim().length < 4} onClick={() => void handleSavePassphrase(false)}>
                                    {status.hasPassphrase ? 'Update Passphrase' : 'Set Passphrase'}
                                </Button>
                                {status.hasPassphrase && (
                                    <Button variant="text" color="error" size="small" onClick={() => void handleSavePassphrase(true)}>
                                        Clear Passphrase
                                    </Button>
                                )}
                            </Stack>
                        </Paper>
                    </>
                )}
            </Stack>
        </Container>
    );
}

export default DevConfigPage;
