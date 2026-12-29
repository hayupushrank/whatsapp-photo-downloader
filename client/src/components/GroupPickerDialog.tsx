import { useEffect, useMemo, useState } from 'react';
import {
    Alert,
    Box,
    Button,
    Checkbox,
    Chip,
    CircularProgress,
    Dialog,
    DialogActions,
    DialogContent,
    DialogTitle,
    IconButton,
    InputAdornment,
    LinearProgress,
    List,
    ListItem,
    ListItemButton,
    ListItemIcon,
    ListItemText,
    Paper,
    Stack,
    TextField,
    Tooltip,
    Typography,
} from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';
import GroupsIcon from '@mui/icons-material/Groups';
import PlayArrowIcon from '@mui/icons-material/PlayArrow';
import RefreshIcon from '@mui/icons-material/Refresh';
import SearchIcon from '@mui/icons-material/Search';
import { confirmSelectedGroups, fetchWhatsAppGroups } from '../api';
import { DateRangePresetBar, isDateRangeInvalid } from './DateRangePresetBar';
import type { DiscoveredChatsState, GroupConfig, WatcherState, WhatsAppCategory } from '../types';

interface GroupPickerDialogProps {
    open: boolean;
    watcherState: WatcherState;
    statusDetail: string;
    discoveredChats?: DiscoveredChatsState;
    existingGroups: GroupConfig[];
    defaultDateFrom?: string;
    defaultDateTo?: string;
    onClose: () => void;
    onNotify: (message: string, severity?: 'success' | 'error' | 'info') => void;
}

function getCategoryChipColor(
    cat: WhatsAppCategory
): 'primary' | 'secondary' | 'default' {
    if (cat.kind === 'groups') return 'primary';
    if (cat.kind === 'list') return 'secondary';
    return 'default';
}

export function GroupPickerDialog({
    open,
    watcherState,
    statusDetail,
    discoveredChats,
    existingGroups,
    defaultDateFrom = '',
    defaultDateTo = '',
    onClose,
    onNotify,
}: GroupPickerDialogProps) {
    const [categories, setCategories] = useState<WhatsAppCategory[]>([]);
    const [selectedCategory, setSelectedCategory] = useState<string>('Groups');
    const [groups, setGroups] = useState<string[]>([]);
    const [selectedNames, setSelectedNames] = useState<string[]>([]);
    const [dateRange, setDateRange] = useState<{ dateFrom: string; dateTo: string }>({
        dateFrom: defaultDateFrom,
        dateTo: defaultDateTo,
    });
    const [search, setSearch] = useState('');
    const [loading, setLoading] = useState(false);
    const [submitting, setSubmitting] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const isFirstTimeSelection = watcherState === 'Selecting Groups' || existingGroups.filter((g) => g.enabled).length === 0;
    const isWaitingForQr = watcherState === 'Waiting for QR';
    const isScanning = loading || Boolean(discoveredChats?.scanning) || watcherState === 'Starting';

    const existingMap = useMemo(() => {
        const map = new Map<string, GroupConfig>();
        for (const g of existingGroups) {
            map.set(g.name.toLowerCase(), g);
        }
        return map;
    }, [existingGroups]);

    // Sync live SSE discoveredChats updates into the modal
    useEffect(() => {
        if (!discoveredChats) return;
        if (discoveredChats.categories.length > 0) {
            setCategories(discoveredChats.categories);
        }
        if (discoveredChats.selectedCategory) {
            setSelectedCategory(discoveredChats.selectedCategory);
        }
        if (Array.isArray(discoveredChats.groups) && discoveredChats.groups.length > 0) {
            setGroups(discoveredChats.groups);
        } else if (discoveredChats.scannedAt && !discoveredChats.scanning) {
            setGroups(discoveredChats.groups || []);
        }
        if (discoveredChats.error) {
            setError(discoveredChats.error);
        }
    }, [discoveredChats]);

    const runScan = async (category = 'groups', launch = true) => {
        setLoading(true);
        setError(null);
        try {
            const res = await fetchWhatsAppGroups({ category, launch });
            setCategories(res.categories || []);
            setSelectedCategory(res.selectedCategory || category);
            setGroups(res.groups || []);
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : 'Failed to scan WhatsApp groups';
            setError(msg);
        } finally {
            setLoading(false);
        }
    };

    // When opened manually with no discovered groups yet (and not already scanning), trigger scan
    useEffect(() => {
        if (!open) return;
        setSearch('');
        setError(null);
        setDateRange({ dateFrom: defaultDateFrom, dateTo: defaultDateTo });
        if (
            (!discoveredChats || (!discoveredChats.scannedAt && !discoveredChats.scanning)) &&
            watcherState !== 'Starting' &&
            watcherState !== 'Waiting for QR'
        ) {
            void runScan('groups', true);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [open]);

    const visibleGroups = useMemo(() => {
        const q = search.trim().toLowerCase();
        if (!q) return groups;
        return groups.filter((name) => name.toLowerCase().includes(q));
    }, [groups, search]);

    const toggleName = (name: string) => {
        setSelectedNames((prev) => {
            const lower = name.toLowerCase();
            if (prev.some((n) => n.toLowerCase() === lower)) {
                return prev.filter((n) => n.toLowerCase() !== lower);
            }
            return [...prev, name];
        });
    };

    const isSelected = (name: string) =>
        selectedNames.some((n) => n.toLowerCase() === name.toLowerCase());

    const handleSelectAllVisible = () => {
        setSelectedNames((prev) => {
            const next = [...prev];
            for (const name of visibleGroups) {
                if (!next.some((n) => n.toLowerCase() === name.toLowerCase())) {
                    next.push(name);
                }
            }
            return next;
        });
    };

    const dateRangeInvalid = isDateRangeInvalid(dateRange.dateFrom, dateRange.dateTo);

    const handleConfirm = async () => {
        if (selectedNames.length === 0 || submitting || dateRangeInvalid) return;
        setSubmitting(true);
        setError(null);
        try {
            const res = await confirmSelectedGroups({
                groupNames: selectedNames,
                startMonitoring: isFirstTimeSelection,
                dateFrom: dateRange.dateFrom,
                dateTo: dateRange.dateTo,
            });
            onNotify(res.message || `Saved ${selectedNames.length} group(s).`, 'success');
            setSelectedNames([]);
            onClose();
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : 'Failed to save selected groups';
            setError(msg);
            onNotify(msg, 'error');
        } finally {
            setSubmitting(false);
        }
    };

    return (
        <Dialog
            open={open}
            onClose={() => {
                if (!submitting) onClose();
            }}
            maxWidth="sm"
            fullWidth
        >
            <DialogTitle sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1 }}>
                <Stack direction="row" spacing={1} alignItems="center">
                    <GroupsIcon color="primary" />
                    <span>
                        {isFirstTimeSelection
                            ? 'Select WhatsApp Groups to Monitor'
                            : 'Pick Groups / Lists from WhatsApp'}
                    </span>
                </Stack>
                <IconButton size="small" onClick={onClose} disabled={submitting}>
                    <CloseIcon fontSize="small" />
                </IconButton>
            </DialogTitle>

            <DialogContent dividers>
                <Stack spacing={2}>
                    {isWaitingForQr && (
                        <Alert severity="warning">
                            <strong>QR Login Required:</strong> Scan the QR code in the Chromium WhatsApp Web
                            window. Your groups will appear automatically right after login.
                        </Alert>
                    )}

                    {isScanning && !isWaitingForQr && (
                        <Box>
                            <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 0.75 }}>
                                <CircularProgress size={16} />
                                <Typography variant="body2" color="text.secondary">
                                    {statusDetail || `Scanning WhatsApp "${selectedCategory}"…`}
                                </Typography>
                            </Stack>
                            <LinearProgress />
                        </Box>
                    )}

                    {error && <Alert severity="error">{error}</Alert>}

                    {/* WhatsApp Sidebar Filter Tabs / Custom Lists */}
                    <Box>
                        <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 0.75 }}>
                            <Typography variant="caption" color="text.secondary" fontWeight={700}>
                                WHATSAPP CATEGORY / LIST FILTER
                            </Typography>
                            <Tooltip title={`Re-scan "${selectedCategory}" tab from WhatsApp Web`}>
                                <span>
                                    <IconButton
                                        size="small"
                                        disabled={isScanning || isWaitingForQr}
                                        onClick={() => void runScan(selectedCategory || 'groups', true)}
                                    >
                                        <RefreshIcon fontSize="small" />
                                    </IconButton>
                                </span>
                            </Tooltip>
                        </Stack>

                        <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap>
                            {categories.length > 0 ? (
                                categories.map((cat) => {
                                    const active =
                                        cat.label.toLowerCase() === selectedCategory.toLowerCase();
                                    return (
                                        <Chip
                                            key={cat.id}
                                            size="small"
                                            clickable
                                            disabled={isScanning || isWaitingForQr}
                                            color={getCategoryChipColor(cat)}
                                            variant={active ? 'filled' : 'outlined'}
                                            label={cat.kind === 'list' ? `List: ${cat.label}` : cat.label}
                                            onClick={() => void runScan(cat.label, true)}
                                            sx={{ fontWeight: active ? 700 : 500 }}
                                        />
                                    );
                                })
                            ) : (
                                <Chip
                                    size="small"
                                    color="primary"
                                    variant="filled"
                                    label={selectedCategory || 'Groups'}
                                />
                            )}
                        </Stack>
                        <Typography variant="caption" color="text.secondary" sx={{ mt: 0.5, display: 'block' }}>
                            Defaults to <strong>Groups</strong> (excludes personal chats). Click any custom
                            WhatsApp List/Category chip above to scan chats inside that list.
                        </Typography>
                    </Box>

                    {/* Search & Bulk Select Bar */}
                    <Stack direction="row" spacing={1} alignItems="center">
                        <TextField
                            size="small"
                            fullWidth
                            placeholder={`Search ${groups.length} discovered chat(s)…`}
                            value={search}
                            onChange={(e) => setSearch(e.target.value)}
                            slotProps={{
                                input: {
                                    startAdornment: (
                                        <InputAdornment position="start">
                                            <SearchIcon fontSize="small" />
                                        </InputAdornment>
                                    ),
                                },
                            }}
                        />
                        <Button
                            size="small"
                            variant="text"
                            disabled={visibleGroups.length === 0}
                            onClick={handleSelectAllVisible}
                            sx={{ whiteSpace: 'nowrap' }}
                        >
                            Select All
                        </Button>
                        <Button
                            size="small"
                            variant="text"
                            color="inherit"
                            disabled={selectedNames.length === 0}
                            onClick={() => setSelectedNames([])}
                            sx={{ whiteSpace: 'nowrap' }}
                        >
                            Clear
                        </Button>
                    </Stack>

                    {/* Discovered Groups List */}
                    <Paper
                        variant="outlined"
                        sx={{
                            maxHeight: 320,
                            overflowY: 'auto',
                            bgcolor: 'background.default',
                        }}
                    >
                        {visibleGroups.length === 0 ? (
                            <Box sx={{ p: 4, textAlign: 'center' }}>
                                <Typography variant="body2" color="text.secondary">
                                    {isScanning || isWaitingForQr
                                        ? 'Waiting for WhatsApp Web group scan…'
                                        : groups.length === 0
                                          ? `No chats found in "${selectedCategory}". Try switching category or clicking Refresh.`
                                          : 'No groups match your search.'}
                                </Typography>
                            </Box>
                        ) : (
                            <List dense disablePadding>
                                {visibleGroups.map((name) => {
                                    const checked = isSelected(name);
                                    const existing = existingMap.get(name.toLowerCase());
                                    return (
                                        <ListItem key={name} disablePadding divider>
                                            <ListItemButton onClick={() => toggleName(name)} dense>
                                                <ListItemIcon sx={{ minWidth: 36 }}>
                                                    <Checkbox
                                                        edge="start"
                                                        size="small"
                                                        checked={checked}
                                                        tabIndex={-1}
                                                        disableRipple
                                                    />
                                                </ListItemIcon>
                                                <ListItemText
                                                    primary={name}
                                                    primaryTypographyProps={{
                                                        variant: 'body2',
                                                        fontWeight: checked ? 700 : 500,
                                                    }}
                                                />
                                                {existing && (
                                                    <Chip
                                                        size="small"
                                                        label={existing.enabled ? 'Already active' : 'Saved (disabled)'}
                                                        color={existing.enabled ? 'success' : 'default'}
                                                        variant="outlined"
                                                        sx={{ height: 20, fontSize: '0.68rem' }}
                                                    />
                                                )}
                                            </ListItemButton>
                                        </ListItem>
                                    );
                                })}
                            </List>
                        )}
                    </Paper>

                    {/* Compact Pre-Scan Download Date Range Picker */}
                    <Paper variant="outlined" sx={{ p: 1.5, borderRadius: 1.5, bgcolor: 'background.default' }}>
                        <DateRangePresetBar
                            compact
                            dateFrom={dateRange.dateFrom}
                            dateTo={dateRange.dateTo}
                            onChange={setDateRange}
                        />
                    </Paper>
                </Stack>
            </DialogContent>

            <DialogActions sx={{ px: 3, py: 2, justifyContent: 'space-between' }}>
                <Typography variant="caption" color="text.secondary">
                    {selectedNames.length} selected
                </Typography>
                <Stack direction="row" spacing={1}>
                    <Button onClick={onClose} disabled={submitting} color="inherit">
                        Cancel
                    </Button>
                    <Button
                        variant="contained"
                        disabled={selectedNames.length === 0 || submitting || isScanning || dateRangeInvalid}
                        startIcon={
                            submitting ? (
                                <CircularProgress size={16} color="inherit" />
                            ) : isFirstTimeSelection ? (
                                <PlayArrowIcon />
                            ) : (
                                <GroupsIcon />
                            )
                        }
                        onClick={() => void handleConfirm()}
                    >
                        {submitting
                            ? 'Saving…'
                            : isFirstTimeSelection
                              ? `Save & Start Monitoring (${selectedNames.length})`
                              : `Add Selected Groups (${selectedNames.length})`}
                    </Button>
                </Stack>
            </DialogActions>
        </Dialog>
    );
}
