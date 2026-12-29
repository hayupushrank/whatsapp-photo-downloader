import { useMemo, useState } from 'react';
import {
    alpha,
    Box,
    Button,
    Checkbox,
    CircularProgress,
    Divider,
    IconButton,
    InputAdornment,
    ListItemIcon,
    ListItemText,
    Menu,
    MenuItem,
    Paper,
    Popover,
    Stack,
    Switch,
    TextField,
    Tooltip,
    Typography,
} from '@mui/material';
import AutoFixHighOutlinedIcon from '@mui/icons-material/AutoFixHighOutlined';
import CheckCircleOutlineIcon from '@mui/icons-material/CheckCircleOutline';
import CheckIcon from '@mui/icons-material/Check';
import ChecklistOutlinedIcon from '@mui/icons-material/ChecklistOutlined';
import CloseIcon from '@mui/icons-material/Close';
import FilterListOutlinedIcon from '@mui/icons-material/FilterListOutlined';
import FullscreenExitOutlinedIcon from '@mui/icons-material/FullscreenExitOutlined';
import FullscreenOutlinedIcon from '@mui/icons-material/FullscreenOutlined';
import GroupOutlinedIcon from '@mui/icons-material/GroupOutlined';
import KeyboardArrowDownIcon from '@mui/icons-material/KeyboardArrowDown';
import RefreshIcon from '@mui/icons-material/Refresh';
import RestartAltIcon from '@mui/icons-material/RestartAlt';
import ScienceOutlinedIcon from '@mui/icons-material/ScienceOutlined';
import SearchIcon from '@mui/icons-material/Search';
import TuneOutlinedIcon from '@mui/icons-material/TuneOutlined';
import ViewSidebarOutlinedIcon from '@mui/icons-material/ViewSidebarOutlined';
import { SOP_CATEGORY_OPTIONS } from '../../constants/defaults';
import { useUiMode } from '../../context/UiModeContext';
import { useI18n } from '../../i18n/I18nContext';
import type { TranslationKey } from '../../i18n/translations';
import { MONO_FONT } from '../../theme';
import type { InspectorPhotosCounts, InspectorStatusKey } from '../../types';

interface InspectorFilterBarProps {
    selectedStatuses: InspectorStatusKey[];
    onStatusesChange: (next: InspectorStatusKey[]) => void;
    counts: InspectorPhotosCounts;
    shownCount: number;
    totalCount: number;
    groupFilter: string;
    availableGroups: string[];
    onGroupChange: (next: string) => void;
    sopFilter: string;
    onSopChange: (next: string) => void;
    searchText: string;
    onSearchChange: (next: string) => void;
    autoAdvance: boolean;
    onAutoAdvanceChange: (next: boolean) => void;
    focusMode: boolean;
    onToggleFocusMode: () => void;
    queueOpen: boolean;
    onToggleQueue: () => void;
    onRefresh: () => void;
    onOpenTester: () => void;
    bulkBusy: boolean;
    checkedCount: number;
    onBulkAction: (
        action: 'approve' | 'reject' | 'revalidate' | 'reclassify',
        opts?: { reclassifyPending?: boolean }
    ) => void;
    onClearSelection: () => void;
}

interface FilterOption {
    value: string;
    label: string;
    badge?: string;
}

const STATUS_OPTIONS: Array<{
    id: InspectorStatusKey;
    dotColor: string;
    simpleVisible?: boolean;
}> = [
    { id: 'pending', dotColor: 'text.disabled', simpleVisible: true },
    { id: 'needs_review', dotColor: 'warning.main', simpleVisible: true },
    { id: 'rejected', dotColor: 'error.main', simpleVisible: true },
    { id: 'validated', dotColor: 'success.main', simpleVisible: true },
    { id: 'doc_warnings', dotColor: 'warning.dark', simpleVisible: false },
    { id: 'unreviewed', dotColor: 'info.main', simpleVisible: false },
];

function StatusChecklistPill({
    selectedStatuses,
    counts,
    onChange,
    simpleMode = false,
}: {
    selectedStatuses: InspectorStatusKey[];
    counts: InspectorPhotosCounts;
    onChange: (next: InspectorStatusKey[]) => void;
    simpleMode?: boolean;
}) {
    const { t } = useI18n();
    const [anchorEl, setAnchorEl] = useState<HTMLElement | null>(null);
    const open = Boolean(anchorEl);
    const isActive = selectedStatuses.length > 0;

    const toggleStatus = (id: InspectorStatusKey) => {
        if (selectedStatuses.includes(id)) {
            onChange(selectedStatuses.filter((s) => s !== id));
        } else {
            onChange([...selectedStatuses, id]);
        }
    };

    const summaryLabel = useMemo(() => {
        if (selectedStatuses.length === 0) {
            return `${t('inspector.filter.all')} (${counts.all})`;
        }
        const firstLabel = t(`inspector.filter.${selectedStatuses[0]}` as TranslationKey);
        if (selectedStatuses.length === 1) {
            return `${firstLabel} (${counts[selectedStatuses[0]] ?? 0})`;
        }
        return `${firstLabel} +${selectedStatuses.length - 1}`;
    }, [selectedStatuses, counts, t]);

    const fullTooltip = useMemo(() => {
        if (selectedStatuses.length === 0) return t('inspector.allStatuses');
        return selectedStatuses
            .map((id) => `${t(`inspector.filter.${id}` as TranslationKey)} (${counts[id] ?? 0})`)
            .join(', ');
    }, [selectedStatuses, counts, t]);

    return (
        <>
            <Box
                role="button"
                tabIndex={0}
                title={fullTooltip}
                onClick={(e) => setAnchorEl(e.currentTarget)}
                onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setAnchorEl(e.currentTarget);
                    }
                }}
                sx={(theme) => ({
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 0.55,
                    height: 32,
                    pl: 1,
                    pr: isActive ? 0.45 : 0.7,
                    borderRadius: 1.5,
                    border: 1,
                    cursor: 'pointer',
                    userSelect: 'none',
                    maxWidth: 225,
                    flexShrink: 0,
                    transition: 'background-color 120ms, border-color 120ms',
                    borderColor: isActive
                        ? alpha(theme.palette.primary.main, 0.5)
                        : theme.palette.divider,
                    bgcolor: isActive
                        ? alpha(theme.palette.primary.main, theme.palette.mode === 'dark' ? 0.16 : 0.08)
                        : theme.palette.background.paper,
                    color: isActive ? theme.palette.primary.main : theme.palette.text.primary,
                    '&:hover': {
                        borderColor: isActive
                            ? theme.palette.primary.main
                            : theme.palette.text.secondary,
                        bgcolor: isActive
                            ? alpha(theme.palette.primary.main, theme.palette.mode === 'dark' ? 0.22 : 0.12)
                            : theme.palette.action.hover,
                    },
                })}
            >
                <ChecklistOutlinedIcon
                    sx={{ fontSize: '0.95rem', color: isActive ? 'primary.main' : 'text.secondary' }}
                />
                <Typography
                    variant="caption"
                    noWrap
                    sx={{
                        fontSize: '0.75rem',
                        color: isActive ? 'primary.main' : 'text.secondary',
                        fontWeight: 500,
                    }}
                >
                    {t('inspector.statusLabel')}:
                </Typography>
                <Typography
                    variant="caption"
                    noWrap
                    sx={{
                        fontSize: '0.75rem',
                        fontWeight: isActive ? 700 : 600,
                        color: isActive ? 'primary.main' : 'text.primary',
                    }}
                >
                    {summaryLabel}
                </Typography>
                {isActive ? (
                    <IconButton
                        size="small"
                        onClick={(e) => {
                            e.stopPropagation();
                            onChange([]);
                        }}
                        aria-label="Clear Status"
                        sx={{
                            p: 0.2,
                            ml: 0.1,
                            color: 'primary.main',
                            '&:hover': { bgcolor: (theme) => alpha(theme.palette.primary.main, 0.16) },
                        }}
                    >
                        <CloseIcon sx={{ fontSize: '0.86rem' }} />
                    </IconButton>
                ) : (
                    <KeyboardArrowDownIcon
                        sx={{
                            fontSize: '0.98rem',
                            color: 'text.secondary',
                            transform: open ? 'rotate(180deg)' : 'none',
                            transition: 'transform 140ms',
                        }}
                    />
                )}
            </Box>

            <Popover
                open={open}
                anchorEl={anchorEl}
                onClose={() => setAnchorEl(null)}
                anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }}
                transformOrigin={{ vertical: 'top', horizontal: 'left' }}
                slotProps={{
                    paper: {
                        sx: {
                            mt: 0.5,
                            minWidth: 235,
                            borderRadius: 2,
                            boxShadow: 6,
                            py: 0.5,
                        },
                    },
                }}
            >
                <MenuItem
                    dense
                    selected={!isActive}
                    onClick={() => {
                        onChange([]);
                        setAnchorEl(null);
                    }}
                    sx={{ py: 0.6, px: 1.25, justifyContent: 'space-between', gap: 1 }}
                >
                    <Stack direction="row" spacing={0.85} alignItems="center">
                        <Box sx={{ width: 20, display: 'inline-flex', justifyContent: 'center' }}>
                            {!isActive && <CheckIcon fontSize="small" color="primary" />}
                        </Box>
                        <Typography
                            variant="body2"
                            sx={{ fontSize: '0.8rem', fontWeight: !isActive ? 700 : 500 }}
                        >
                            {t('inspector.allStatuses')}
                        </Typography>
                    </Stack>
                    <Box
                        component="span"
                        sx={{
                            px: 0.7,
                            py: 0.1,
                            borderRadius: 999,
                            fontSize: '0.68rem',
                            fontFamily: MONO_FONT,
                            fontWeight: 700,
                            bgcolor: 'action.hover',
                            color: 'text.secondary',
                        }}
                    >
                        {counts.all}
                    </Box>
                </MenuItem>

                <Divider sx={{ my: 0.4 }} />

                {STATUS_OPTIONS.filter((item) => !simpleMode || item.simpleVisible).map((item) => {
                    const checked = selectedStatuses.includes(item.id);
                    const count = counts[item.id] ?? 0;
                    return (
                        <MenuItem
                            key={item.id}
                            dense
                            onClick={() => toggleStatus(item.id)}
                            sx={{ py: 0.45, px: 1, justifyContent: 'space-between', gap: 1 }}
                        >
                            <Stack direction="row" spacing={0.75} alignItems="center" sx={{ minWidth: 0 }}>
                                <Checkbox
                                    size="small"
                                    checked={checked}
                                    tabIndex={-1}
                                    disableRipple
                                    sx={{ p: 0.25 }}
                                />
                                <Box
                                    sx={{
                                        width: 7,
                                        height: 7,
                                        borderRadius: '50%',
                                        bgcolor: item.dotColor,
                                        flexShrink: 0,
                                    }}
                                />
                                <Typography
                                    variant="body2"
                                    noWrap
                                    sx={{ fontSize: '0.8rem', fontWeight: checked ? 700 : 400 }}
                                >
                                    {t(`inspector.filter.${item.id}` as TranslationKey)}
                                </Typography>
                            </Stack>
                            <Box
                                component="span"
                                sx={(theme) => ({
                                    px: 0.7,
                                    py: 0.1,
                                    borderRadius: 999,
                                    fontSize: '0.68rem',
                                    fontFamily: MONO_FONT,
                                    fontWeight: 700,
                                    bgcolor: checked
                                        ? alpha(theme.palette.primary.main, 0.14)
                                        : theme.palette.action.hover,
                                    color: checked
                                        ? theme.palette.primary.main
                                        : theme.palette.text.secondary,
                                    flexShrink: 0,
                                })}
                            >
                                {count}
                            </Box>
                        </MenuItem>
                    );
                })}
            </Popover>
        </>
    );
}

function FilterMenuPill({
    prefix,
    icon,
    value,
    allLabel,
    options,
    searchable = true,
    onChange,
}: {
    prefix: string;
    icon: React.ReactNode;
    value: string;
    allLabel: string;
    options: FilterOption[];
    searchable?: boolean;
    onChange: (next: string) => void;
}) {
    const { t } = useI18n();
    const [anchorEl, setAnchorEl] = useState<HTMLElement | null>(null);
    const [query, setQuery] = useState('');

    const open = Boolean(anchorEl);
    const activeOption = options.find((o) => o.value === value) || null;
    const isActive = Boolean(value);

    const filteredOptions = useMemo(() => {
        const q = query.trim().toLowerCase();
        if (!q) return options;
        return options.filter(
            (opt) => opt.label.toLowerCase().includes(q) || opt.value.toLowerCase().includes(q)
        );
    }, [options, query]);

    const handleClose = () => {
        setAnchorEl(null);
        setQuery('');
    };

    return (
        <>
            <Box
                role="button"
                tabIndex={0}
                onClick={(e) => setAnchorEl(e.currentTarget)}
                onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setAnchorEl(e.currentTarget);
                    }
                }}
                sx={(theme) => ({
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 0.55,
                    height: 32,
                    pl: 0.95,
                    pr: isActive ? 0.45 : 0.7,
                    borderRadius: 1.5,
                    border: 1,
                    cursor: 'pointer',
                    userSelect: 'none',
                    maxWidth: 235,
                    flexShrink: 0,
                    transition: 'background-color 120ms, border-color 120ms',
                    borderColor: isActive
                        ? alpha(theme.palette.primary.main, 0.5)
                        : theme.palette.divider,
                    bgcolor: isActive
                        ? alpha(theme.palette.primary.main, theme.palette.mode === 'dark' ? 0.16 : 0.08)
                        : theme.palette.background.paper,
                    color: isActive ? theme.palette.primary.main : theme.palette.text.primary,
                    '&:hover': {
                        borderColor: isActive
                            ? theme.palette.primary.main
                            : theme.palette.text.secondary,
                        bgcolor: isActive
                            ? alpha(theme.palette.primary.main, theme.palette.mode === 'dark' ? 0.22 : 0.12)
                            : theme.palette.action.hover,
                    },
                })}
            >
                <Box sx={{ display: 'inline-flex', color: isActive ? 'primary.main' : 'text.secondary' }}>
                    {icon}
                </Box>
                <Typography
                    variant="caption"
                    noWrap
                    sx={{ fontSize: '0.75rem', color: isActive ? 'primary.main' : 'text.secondary', fontWeight: 500 }}
                >
                    {prefix}:
                </Typography>
                <Typography
                    variant="caption"
                    noWrap
                    title={activeOption ? activeOption.label : allLabel}
                    sx={{
                        fontSize: '0.75rem',
                        fontWeight: isActive ? 700 : 600,
                        color: isActive ? 'primary.main' : 'text.primary',
                        maxWidth: 135,
                    }}
                >
                    {activeOption ? activeOption.label : allLabel}
                </Typography>
                {isActive ? (
                    <IconButton
                        size="small"
                        onClick={(e) => {
                            e.stopPropagation();
                            onChange('');
                        }}
                        aria-label={`Clear ${prefix}`}
                        sx={{
                            p: 0.2,
                            ml: 0.1,
                            color: 'primary.main',
                            '&:hover': { bgcolor: (theme) => alpha(theme.palette.primary.main, 0.16) },
                        }}
                    >
                        <CloseIcon sx={{ fontSize: '0.86rem' }} />
                    </IconButton>
                ) : (
                    <KeyboardArrowDownIcon
                        sx={{
                            fontSize: '0.98rem',
                            color: 'text.secondary',
                            transform: open ? 'rotate(180deg)' : 'none',
                            transition: 'transform 140ms',
                        }}
                    />
                )}
            </Box>

            <Popover
                open={open}
                anchorEl={anchorEl}
                onClose={handleClose}
                anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }}
                transformOrigin={{ vertical: 'top', horizontal: 'left' }}
                slotProps={{
                    paper: {
                        sx: {
                            mt: 0.5,
                            minWidth: 250,
                            maxWidth: 340,
                            borderRadius: 2,
                            boxShadow: 6,
                            overflow: 'hidden',
                        },
                    },
                }}
            >
                {searchable && options.length > 5 && (
                    <Box sx={{ p: 1, borderBottom: 1, borderColor: 'divider' }}>
                        <TextField
                            autoFocus
                            fullWidth
                            size="small"
                            placeholder={t('inspector.filterSearchPlaceholder')}
                            value={query}
                            onChange={(e) => setQuery(e.target.value)}
                            sx={{
                                '& .MuiOutlinedInput-root': {
                                    height: 32,
                                    fontSize: '0.78rem',
                                    borderRadius: 1.5,
                                },
                            }}
                            InputProps={{
                                startAdornment: (
                                    <InputAdornment position="start">
                                        <SearchIcon sx={{ fontSize: '0.95rem' }} color="action" />
                                    </InputAdornment>
                                ),
                                endAdornment: query ? (
                                    <InputAdornment position="end">
                                        <IconButton size="small" onClick={() => setQuery('')} sx={{ p: 0.25 }}>
                                            <CloseIcon sx={{ fontSize: '0.85rem' }} />
                                        </IconButton>
                                    </InputAdornment>
                                ) : null,
                            }}
                        />
                    </Box>
                )}

                <Box sx={{ maxHeight: 300, overflowY: 'auto', py: 0.5 }}>
                    {!query.trim() && (
                        <>
                            <MenuItem
                                dense
                                selected={!value}
                                onClick={() => {
                                    onChange('');
                                    handleClose();
                                }}
                                sx={{ py: 0.65, fontSize: '0.8rem' }}
                            >
                                <ListItemIcon sx={{ minWidth: 26 }}>
                                    {!value && <CheckIcon fontSize="small" color="primary" />}
                                </ListItemIcon>
                                <ListItemText
                                    primary={allLabel}
                                    primaryTypographyProps={{ fontSize: '0.8rem', fontWeight: !value ? 700 : 500 }}
                                />
                            </MenuItem>
                            <Divider sx={{ my: 0.4 }} />
                        </>
                    )}

                    {filteredOptions.length === 0 ? (
                        <Typography
                            variant="caption"
                            color="text.secondary"
                            sx={{ display: 'block', px: 2, py: 1.5, textAlign: 'center' }}
                        >
                            {t('inspector.emptyQueue')}
                        </Typography>
                    ) : (
                        filteredOptions.map((opt) => {
                            const selected = opt.value === value;
                            return (
                                <MenuItem
                                    key={opt.value}
                                    dense
                                    selected={selected}
                                    onClick={() => {
                                        onChange(opt.value);
                                        handleClose();
                                    }}
                                    sx={{ py: 0.65, gap: 1 }}
                                >
                                    <ListItemIcon sx={{ minWidth: 26 }}>
                                        {selected && <CheckIcon fontSize="small" color="primary" />}
                                    </ListItemIcon>
                                    <ListItemText
                                        primary={opt.label}
                                        primaryTypographyProps={{
                                            fontSize: '0.79rem',
                                            fontWeight: selected ? 700 : 400,
                                            noWrap: true,
                                        }}
                                    />
                                    {opt.badge && (
                                        <Box
                                            component="span"
                                            sx={{
                                                px: 0.7,
                                                py: 0.1,
                                                borderRadius: 1,
                                                fontSize: '0.67rem',
                                                fontFamily: MONO_FONT,
                                                fontWeight: 700,
                                                bgcolor: 'action.hover',
                                                color: 'text.secondary',
                                                flexShrink: 0,
                                            }}
                                        >
                                            {opt.badge}
                                        </Box>
                                    )}
                                </MenuItem>
                            );
                        })
                    )}
                </Box>
            </Popover>
        </>
    );
}

export function InspectorFilterBar({
    selectedStatuses,
    onStatusesChange,
    counts,
    shownCount,
    totalCount,
    groupFilter,
    availableGroups,
    onGroupChange,
    sopFilter,
    onSopChange,
    searchText,
    onSearchChange,
    autoAdvance,
    onAutoAdvanceChange,
    focusMode,
    onToggleFocusMode,
    queueOpen,
    onToggleQueue,
    onRefresh,
    onOpenTester,
    bulkBusy,
    checkedCount,
    onBulkAction,
    onClearSelection,
}: InspectorFilterBarProps) {
    const { t, sopLabel } = useI18n();
    const { isSimple } = useUiMode();
    const [toolsAnchor, setToolsAnchor] = useState<HTMLElement | null>(null);

    const groupOptions = useMemo<FilterOption[]>(
        () => availableGroups.map((g) => ({ value: g, label: g })),
        [availableGroups]
    );

    const sopOptions = useMemo<FilterOption[]>(
        () => [
            { value: 'unclassified', label: t('inspector.unclassified') },
            ...SOP_CATEGORY_OPTIONS.map((opt) => ({
                value: opt.id,
                label: sopLabel(opt.id),
                badge:
                    opt.id === 'non_sop'
                        ? undefined
                        : opt.minExpectedCount > 0
                          ? `${opt.minExpectedCount}`
                          : t('common.optional'),
            })),
        ],
        [t, sopLabel]
    );

    const hasActiveFilters = Boolean(
        selectedStatuses.length > 0 || groupFilter || sopFilter || searchText.trim()
    );

    const handleResetAll = () => {
        onStatusesChange([]);
        onGroupChange('');
        onSopChange('');
        onSearchChange('');
    };

    const reclassifyTargetCount = checkedCount > 0 ? checkedCount : counts.pending;

    return (
        <Paper
            variant="outlined"
            sx={{
                borderRadius: 1.75,
                flexShrink: 0,
                overflow: 'hidden',
            }}
        >
            {/* Single-Line Unified Filter & Minimal Utility Bar (~44px tall) */}
            <Stack
                direction="row"
                alignItems="center"
                justifyContent="space-between"
                spacing={0.85}
                sx={{
                    px: 1.15,
                    py: 0.65,
                    minHeight: 44,
                    bgcolor: 'background.paper',
                    flexWrap: { xs: 'wrap', lg: 'nowrap' },
                    rowGap: 0.75,
                }}
            >
                {/* Left: Search + Status Checklist + Group + SOP + Reset */}
                <Stack
                    direction="row"
                    spacing={0.75}
                    alignItems="center"
                    sx={{
                        flex: 1,
                        minWidth: 0,
                        flexWrap: { xs: 'wrap', xl: 'nowrap' },
                        rowGap: 0.65,
                    }}
                >
                    <TextField
                        size="small"
                        placeholder={t('inspector.searchPlaceholder')}
                        value={searchText}
                        onChange={(e) => onSearchChange(e.target.value)}
                        sx={{
                            flex: '1 1 160px',
                            maxWidth: 250,
                            minWidth: 145,
                            '& .MuiOutlinedInput-root': {
                                height: 32,
                                fontSize: '0.76rem',
                                borderRadius: 1.5,
                            },
                        }}
                        InputProps={{
                            startAdornment: (
                                <InputAdornment position="start">
                                    <SearchIcon sx={{ fontSize: '0.98rem' }} color="action" />
                                </InputAdornment>
                            ),
                            endAdornment: searchText ? (
                                <InputAdornment position="end">
                                    <IconButton
                                        size="small"
                                        onClick={() => onSearchChange('')}
                                        sx={{ p: 0.2 }}
                                        aria-label={t('common.clear')}
                                    >
                                        <CloseIcon sx={{ fontSize: '0.86rem' }} />
                                    </IconButton>
                                </InputAdornment>
                            ) : null,
                        }}
                    />

                    <StatusChecklistPill
                        selectedStatuses={selectedStatuses}
                        counts={counts}
                        onChange={onStatusesChange}
                        simpleMode={isSimple}
                    />

                    <FilterMenuPill
                        prefix={t('batches.col.group')}
                        icon={<GroupOutlinedIcon sx={{ fontSize: '0.94rem' }} />}
                        value={groupFilter}
                        allLabel={t('inspector.allGroups')}
                        options={groupOptions}
                        onChange={onGroupChange}
                    />

                    <FilterMenuPill
                        prefix="SOP"
                        icon={<FilterListOutlinedIcon sx={{ fontSize: '0.94rem' }} />}
                        value={sopFilter}
                        allLabel={t('inspector.allCategories')}
                        options={sopOptions}
                        onChange={onSopChange}
                    />

                    {hasActiveFilters && (
                        <Button
                            size="small"
                            color="inherit"
                            startIcon={<RestartAltIcon sx={{ fontSize: '0.92rem !important' }} />}
                            onClick={handleResetAll}
                            sx={{
                                height: 32,
                                px: 0.9,
                                minWidth: 'auto',
                                borderRadius: 1.5,
                                fontSize: '0.73rem',
                                color: 'text.secondary',
                                flexShrink: 0,
                                '&:hover': { color: 'text.primary', bgcolor: 'action.hover' },
                            }}
                        >
                            {t('inspector.resetFilters')}
                        </Button>
                    )}
                </Stack>

                {/* Right: Quiet Counter + Focus + Queue Toggle + Consolidated Tools Menu */}
                <Stack direction="row" spacing={0.5} alignItems="center" flexShrink={0}>
                    <Typography
                        variant="caption"
                        color="text.secondary"
                        sx={{
                            fontFamily: MONO_FONT,
                            fontSize: '0.71rem',
                            whiteSpace: 'nowrap',
                            mr: 0.35,
                            display: { xs: 'none', sm: 'inline' },
                        }}
                    >
                        {shownCount} / {totalCount}
                    </Typography>

                    <Tooltip
                        title={focusMode ? t('inspector.exitFocusMode') : t('inspector.focusMode')}
                        arrow
                    >
                        <IconButton
                            size="small"
                            onClick={onToggleFocusMode}
                            color={focusMode ? 'primary' : 'default'}
                            sx={{
                                borderRadius: 1.5,
                                bgcolor: (theme) =>
                                    focusMode ? alpha(theme.palette.primary.main, 0.12) : 'transparent',
                            }}
                        >
                            {focusMode ? (
                                <FullscreenExitOutlinedIcon sx={{ fontSize: '1.12rem' }} />
                            ) : (
                                <FullscreenOutlinedIcon sx={{ fontSize: '1.12rem' }} />
                            )}
                        </IconButton>
                    </Tooltip>

                    <Tooltip title={t('inspector.toggleQueue')} arrow>
                        <IconButton
                            size="small"
                            onClick={onToggleQueue}
                            color={queueOpen && !focusMode ? 'primary' : 'default'}
                            sx={{
                                borderRadius: 1.5,
                                bgcolor: (theme) =>
                                    queueOpen && !focusMode
                                        ? alpha(theme.palette.primary.main, 0.1)
                                        : 'transparent',
                            }}
                        >
                            <ViewSidebarOutlinedIcon sx={{ fontSize: '1.08rem' }} />
                        </IconButton>
                    </Tooltip>

                    <Button
                        size="small"
                        variant="outlined"
                        color="inherit"
                        startIcon={
                            bulkBusy ? (
                                <CircularProgress size={13} color="primary" />
                            ) : (
                                <TuneOutlinedIcon sx={{ fontSize: '0.98rem !important' }} />
                            )
                        }
                        endIcon={<KeyboardArrowDownIcon sx={{ fontSize: '0.98rem !important' }} />}
                        onClick={(e) => setToolsAnchor(e.currentTarget)}
                        sx={(theme) => ({
                            height: 30,
                            px: 1,
                            borderRadius: 1.5,
                            fontSize: '0.75rem',
                            borderColor: theme.palette.divider,
                            color: theme.palette.text.primary,
                            bgcolor: bulkBusy
                                ? alpha(theme.palette.primary.main, 0.08)
                                : 'transparent',
                            '&:hover': {
                                borderColor: theme.palette.text.secondary,
                                bgcolor: theme.palette.action.hover,
                            },
                        })}
                    >
                        {bulkBusy ? t('inspector.action.reclassifying') : t('inspector.tools')}
                    </Button>

                    <Menu
                        anchorEl={toolsAnchor}
                        open={Boolean(toolsAnchor)}
                        onClose={() => setToolsAnchor(null)}
                        anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
                        transformOrigin={{ vertical: 'top', horizontal: 'right' }}
                        slotProps={{ paper: { sx: { mt: 0.5, minWidth: 250, borderRadius: 2, boxShadow: 6 } } }}
                    >
                        {!isSimple && (
                            <>
                                <MenuItem
                                    disabled={bulkBusy || reclassifyTargetCount === 0}
                                    onClick={() => {
                                        setToolsAnchor(null);
                                        onBulkAction('reclassify', { reclassifyPending: checkedCount === 0 });
                                    }}
                                    sx={{ py: 0.8 }}
                                >
                                    <ListItemIcon>
                                        {bulkBusy ? (
                                            <CircularProgress size={16} />
                                        ) : (
                                            <AutoFixHighOutlinedIcon fontSize="small" color="primary" />
                                        )}
                                    </ListItemIcon>
                                    <ListItemText
                                        primary={
                                            bulkBusy
                                                ? t('inspector.action.reclassifying')
                                                : t('inspector.action.reclassifySop')
                                        }
                                        secondary={t('inspector.reclassifyHint', { count: reclassifyTargetCount })}
                                        primaryTypographyProps={{ fontSize: '0.81rem', fontWeight: 600 }}
                                        secondaryTypographyProps={{ fontSize: '0.7rem' }}
                                    />
                                </MenuItem>

                                <MenuItem
                                    onClick={() => {
                                        setToolsAnchor(null);
                                        onOpenTester();
                                    }}
                                    sx={{ py: 0.8 }}
                                >
                                    <ListItemIcon>
                                        <ScienceOutlinedIcon fontSize="small" color="primary" />
                                    </ListItemIcon>
                                    <ListItemText
                                        primary={t('inspector.testLocal')}
                                        primaryTypographyProps={{ fontSize: '0.81rem', fontWeight: 600 }}
                                    />
                                </MenuItem>
                            </>
                        )}

                        <MenuItem
                            onClick={() => {
                                setToolsAnchor(null);
                                onRefresh();
                            }}
                            sx={{ py: 0.8 }}
                        >
                            <ListItemIcon>
                                <RefreshIcon fontSize="small" />
                            </ListItemIcon>
                            <ListItemText
                                primary={t('inspector.refreshQueue')}
                                primaryTypographyProps={{ fontSize: '0.81rem', fontWeight: 500 }}
                            />
                        </MenuItem>

                        <Divider sx={{ my: 0.45 }} />

                        <MenuItem
                            onClick={() => onAutoAdvanceChange(!autoAdvance)}
                            sx={{ py: 0.55, justifyContent: 'space-between', gap: 1.5 }}
                        >
                            <ListItemText
                                primary={t('inspector.autoAdvanceLabel')}
                                primaryTypographyProps={{ fontSize: '0.79rem', fontWeight: 500 }}
                            />
                            <Switch
                                size="small"
                                checked={autoAdvance}
                                onClick={(e) => e.stopPropagation()}
                                onChange={(e) => onAutoAdvanceChange(e.target.checked)}
                            />
                        </MenuItem>
                    </Menu>
                </Stack>
            </Stack>

            {/* Contextual Bulk Selection Strip (slides in only when checkboxes are selected) */}
            {checkedCount > 0 && (
                <Stack
                    direction="row"
                    spacing={0.75}
                    alignItems="center"
                    flexWrap="wrap"
                    useFlexGap
                    sx={(theme) => ({
                        px: 1.25,
                        py: 0.55,
                        borderTop: 1,
                        borderColor: alpha(theme.palette.primary.main, 0.25),
                        bgcolor: alpha(theme.palette.primary.main, theme.palette.mode === 'dark' ? 0.14 : 0.07),
                    })}
                >
                    <Typography variant="caption" fontWeight={700} color="primary.main">
                        {checkedCount} selected
                    </Typography>
                    <Button
                        size="small"
                        variant="contained"
                        color="success"
                        startIcon={<CheckCircleOutlineIcon />}
                        disabled={bulkBusy}
                        onClick={() => onBulkAction('approve')}
                        sx={{ py: 0.15, fontSize: '0.72rem', borderRadius: 1.5 }}
                    >
                        {t('inspector.action.bulkApprove', { count: checkedCount })}
                    </Button>
                    <Button
                        size="small"
                        variant="contained"
                        color="error"
                        startIcon={<CloseIcon />}
                        disabled={bulkBusy}
                        onClick={() => onBulkAction('reject')}
                        sx={{ py: 0.15, fontSize: '0.72rem', borderRadius: 1.5 }}
                    >
                        {t('inspector.action.bulkReject', { count: checkedCount })}
                    </Button>
                    <Button
                        size="small"
                        variant="outlined"
                        startIcon={<AutoFixHighOutlinedIcon />}
                        disabled={bulkBusy}
                        onClick={() => onBulkAction('revalidate')}
                        sx={{ py: 0.15, fontSize: '0.72rem', borderRadius: 1.5 }}
                    >
                        {t('inspector.action.reanalyze')}
                    </Button>
                    <Button
                        size="small"
                        color="inherit"
                        onClick={onClearSelection}
                        sx={{ py: 0.15, fontSize: '0.72rem' }}
                    >
                        {t('common.clear')}
                    </Button>
                </Stack>
            )}
        </Paper>
    );
}
