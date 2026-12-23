import { useCallback, useEffect, useState } from 'react';
import {
    Alert,
    Box,
    Button,
    CircularProgress,
    Dialog,
    DialogActions,
    DialogContent,
    DialogTitle,
    IconButton,
    List,
    ListItemButton,
    ListItemIcon,
    ListItemText,
    Stack,
    TextField,
    Typography,
} from '@mui/material';
import ArrowUpwardIcon from '@mui/icons-material/ArrowUpward';
import CloseIcon from '@mui/icons-material/Close';
import CreateNewFolderIcon from '@mui/icons-material/CreateNewFolder';
import FolderIcon from '@mui/icons-material/Folder';
import StorageIcon from '@mui/icons-material/Storage';
import { createFsDirectory, listFsDirectory, type FsDirEntry } from '../api';
import { MONO_FONT } from '../theme';

interface FolderBrowserDialogProps {
    open: boolean;
    initialPath?: string;
    title?: string;
    onClose: () => void;
    onSelect: (selectedPath: string) => void;
}

export function FolderBrowserDialog({
    open,
    initialPath = '',
    title = 'Browse Folder',
    onClose,
    onSelect,
}: FolderBrowserDialogProps) {
    const [currentPath, setCurrentPath] = useState('');
    const [parentPath, setParentPath] = useState<string | null>(null);
    const [entries, setEntries] = useState<FsDirEntry[]>([]);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [newFolderName, setNewFolderName] = useState('');
    const [creating, setCreating] = useState(false);

    const loadDir = useCallback(async (targetPath: string) => {
        setLoading(true);
        setError(null);
        try {
            const res = await listFsDirectory(targetPath);
            setCurrentPath(res.currentPath);
            setParentPath(res.parentPath);
            setEntries(res.entries);
        } catch (err: unknown) {
            // If initial path doesn't exist yet, fall back cleanly to drives/root
            if (targetPath) {
                try {
                    const fallback = await listFsDirectory('');
                    setCurrentPath(fallback.currentPath);
                    setParentPath(fallback.parentPath);
                    setEntries(fallback.entries);
                    return;
                } catch {
                    // ignore
                }
            }
            setError(err instanceof Error ? err.message : 'Unable to read folder');
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        if (open) {
            setNewFolderName('');
            void loadDir(initialPath || '');
        }
    }, [open, initialPath, loadDir]);

    const handleCreateFolder = async () => {
        const trimmed = newFolderName.trim();
        if (!trimmed || !currentPath) return;
        setCreating(true);
        setError(null);
        try {
            const res = await createFsDirectory(currentPath, trimmed);
            setNewFolderName('');
            await loadDir(res.path);
        } catch (err: unknown) {
            setError(err instanceof Error ? err.message : 'Failed to create folder');
        } finally {
            setCreating(false);
        }
    };

    return (
        <Dialog open={open} onClose={onClose} maxWidth="sm" fullWidth>
            <DialogTitle sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <Typography variant="h6" fontWeight={700}>
                    {title}
                </Typography>
                <IconButton size="small" onClick={onClose}>
                    <CloseIcon />
                </IconButton>
            </DialogTitle>

            <DialogContent dividers>
                <Stack spacing={1.5}>
                    <Stack direction="row" spacing={1} alignItems="center">
                        <IconButton
                            size="small"
                            disabled={parentPath === null || loading}
                            onClick={() => parentPath !== null && void loadDir(parentPath)}
                            title="Up one level"
                        >
                            <ArrowUpwardIcon fontSize="small" />
                        </IconButton>
                        <TextField
                            size="small"
                            fullWidth
                            value={currentPath || 'This PC (Drives)'}
                            slotProps={{
                                input: {
                                    readOnly: true,
                                    sx: { fontFamily: MONO_FONT, fontSize: '0.8rem' },
                                },
                            }}
                        />
                    </Stack>

                    {error && <Alert severity="error">{error}</Alert>}

                    <Box
                        sx={{
                            height: 290,
                            overflowY: 'auto',
                            border: 1,
                            borderColor: 'divider',
                            borderRadius: 1,
                        }}
                    >
                        {loading ? (
                            <Stack alignItems="center" justifyContent="center" sx={{ height: '100%' }}>
                                <CircularProgress size={24} />
                            </Stack>
                        ) : entries.length === 0 ? (
                            <Typography variant="body2" color="text.secondary" align="center" sx={{ py: 6 }}>
                                No subfolders here.
                            </Typography>
                        ) : (
                            <List dense disablePadding>
                                {entries.map((entry) => (
                                    <ListItemButton
                                        key={entry.path}
                                        onClick={() => void loadDir(entry.path)}
                                    >
                                        <ListItemIcon sx={{ minWidth: 36 }}>
                                            {entry.isDrive ? (
                                                <StorageIcon color="primary" fontSize="small" />
                                            ) : (
                                                <FolderIcon color="primary" fontSize="small" />
                                            )}
                                        </ListItemIcon>
                                        <ListItemText
                                            primary={entry.name}
                                            primaryTypographyProps={{
                                                variant: 'body2',
                                                sx: entry.isDrive ? { fontFamily: MONO_FONT, fontWeight: 600 } : undefined,
                                            }}
                                        />
                                    </ListItemButton>
                                ))}
                            </List>
                        )}
                    </Box>

                    {currentPath && (
                        <Stack direction="row" spacing={1}>
                            <TextField
                                size="small"
                                fullWidth
                                placeholder="New subfolder name…"
                                value={newFolderName}
                                onChange={(e) => setNewFolderName(e.target.value)}
                                onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                        e.preventDefault();
                                        void handleCreateFolder();
                                    }
                                }}
                            />
                            <Button
                                variant="outlined"
                                size="small"
                                startIcon={<CreateNewFolderIcon />}
                                disabled={!newFolderName.trim() || creating}
                                onClick={() => void handleCreateFolder()}
                                sx={{ whiteSpace: 'nowrap' }}
                            >
                                Create
                            </Button>
                        </Stack>
                    )}
                </Stack>
            </DialogContent>

            <DialogActions sx={{ px: 2.5, py: 1.5 }}>
                <Button onClick={onClose}>Cancel</Button>
                <Button
                    variant="contained"
                    disabled={!currentPath}
                    onClick={() => {
                        if (currentPath) {
                            onSelect(currentPath);
                            onClose();
                        }
                    }}
                >
                    Select This Folder
                </Button>
            </DialogActions>
        </Dialog>
    );
}
