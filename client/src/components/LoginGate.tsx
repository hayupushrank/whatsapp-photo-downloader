import { useState, type FormEvent } from 'react';
import {
    Alert,
    Box,
    Button,
    Paper,
    Stack,
    TextField,
    Typography,
} from '@mui/material';
import LockOutlinedIcon from '@mui/icons-material/LockOutlined';
import { loginWithPassword } from '../api';

interface LoginGateProps {
    onAuthenticated: () => void;
}

export function LoginGate({ onAuthenticated }: LoginGateProps) {
    const [password, setPassword] = useState('');
    const [submitting, setSubmitting] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const handleSubmit = async (ev: FormEvent) => {
        ev.preventDefault();
        if (!password.trim() || submitting) return;
        setSubmitting(true);
        setError(null);
        try {
            await loginWithPassword(password.trim());
            onAuthenticated();
        } catch (err: unknown) {
            setError(err instanceof Error ? err.message : 'Invalid password.');
        } finally {
            setSubmitting(false);
        }
    };

    return (
        <Box
            sx={{
                minHeight: '100vh',
                display: 'grid',
                placeItems: 'center',
                bgcolor: 'background.default',
                p: 2,
            }}
        >
            <Paper
                component="form"
                onSubmit={handleSubmit}
                sx={{ p: 3.5, width: '100%', maxWidth: 400 }}
            >
                <Stack spacing={2.25}>
                    <Stack direction="row" spacing={1.5} alignItems="center">
                        <Box
                            sx={{
                                width: 42,
                                height: 42,
                                borderRadius: 2,
                                bgcolor: 'primary.main',
                                color: 'primary.contrastText',
                                display: 'grid',
                                placeItems: 'center',
                            }}
                        >
                            <LockOutlinedIcon fontSize="small" />
                        </Box>
                        <Box>
                            <Typography variant="h6" fontWeight={700} lineHeight={1.2}>
                                WA Drive Batcher
                            </Typography>
                            <Typography variant="caption" color="text.secondary">
                                Enter access password to continue
                            </Typography>
                        </Box>
                    </Stack>

                    {error && <Alert severity="error">{error}</Alert>}

                    <TextField
                        label="Password"
                        type="password"
                        size="small"
                        fullWidth
                        autoFocus
                        required
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                    />

                    <Button type="submit" variant="contained" fullWidth disabled={submitting || !password.trim()}>
                        {submitting ? 'Signing in…' : 'Sign In'}
                    </Button>
                </Stack>
            </Paper>
        </Box>
    );
}
