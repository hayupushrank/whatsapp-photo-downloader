import { Component, type ErrorInfo, type ReactNode } from 'react';
import { Alert, Box, Button, Paper, Stack, Typography } from '@mui/material';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import RefreshIcon from '@mui/icons-material/Refresh';
import { clearChunkReloadGuard, isChunkLoadError } from '../utils/lazyWithRetry';

interface ErrorBoundaryProps {
    children: ReactNode;
}

interface ErrorBoundaryState {
    hasError: boolean;
    error: Error | null;
    componentStack: string;
    copied: boolean;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
    constructor(props: ErrorBoundaryProps) {
        super(props);
        this.state = {
            hasError: false,
            error: null,
            componentStack: '',
            copied: false,
        };
    }

    static getDerivedStateFromError(error: Error): Partial<ErrorBoundaryState> {
        return { hasError: true, error };
    }

    componentDidCatch(error: Error, info: ErrorInfo) {
        this.setState({ componentStack: info.componentStack || '' });
        console.error('[UI ErrorBoundary]', error, info.componentStack);
    }

    handleCopy = async () => {
        const text = [
            `Error: ${this.state.error?.name || 'Error'}: ${this.state.error?.message || 'Unknown'}`,
            this.state.error?.stack || '',
            this.state.componentStack ? `Component stack:${this.state.componentStack}` : '',
        ]
            .filter(Boolean)
            .join('\n\n');
        try {
            await navigator.clipboard.writeText(text);
            this.setState({ copied: true });
        } catch {
            // Clipboard unavailable
        }
    };

    render() {
        if (!this.state.hasError) {
            return this.props.children;
        }

        const isChunkErr = isChunkLoadError(this.state.error);

        return (
            <Box
                sx={{
                    minHeight: '100vh',
                    display: 'grid',
                    placeItems: 'center',
                    p: 3,
                    bgcolor: '#f5f7fb',
                }}
            >
                <Paper sx={{ p: 3.5, maxWidth: 580, width: '100%' }}>
                    <Stack spacing={2}>
                        <Typography variant="h6" fontWeight={700} color={isChunkErr ? 'primary' : 'error'}>
                            {isChunkErr ? 'App updated — reload required' : 'Something went wrong in the dashboard UI'}
                        </Typography>
                        <Alert severity={isChunkErr ? 'info' : 'error'}>
                            {isChunkErr
                                ? 'The app files were updated or the local server restarted while this tab was open. Reload to load the latest version.'
                                : this.state.error?.message || 'Unexpected rendering error'}
                        </Alert>
                        <Typography variant="body2" color="text.secondary">
                            Your background watcher, SQLite database, and downloaded photos are unaffected.
                            Reload the page to resume cleanly, or copy the error details for debugging.
                        </Typography>
                        <Stack direction="row" spacing={1.25}>
                            <Button
                                variant="contained"
                                startIcon={<RefreshIcon />}
                                onClick={() => {
                                    clearChunkReloadGuard();
                                    window.location.reload();
                                }}
                            >
                                Reload App
                            </Button>
                            <Button
                                variant="outlined"
                                startIcon={<ContentCopyIcon />}
                                onClick={() => void this.handleCopy()}
                            >
                                {this.state.copied ? 'Copied!' : 'Copy Error Details'}
                            </Button>
                        </Stack>
                    </Stack>
                </Paper>
            </Box>
        );
    }
}
