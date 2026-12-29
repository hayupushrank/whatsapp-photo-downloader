import {
    Button,
    CircularProgress,
    IconButton,
    InputAdornment,
    Paper,
    Stack,
    TextField,
    Tooltip,
} from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';
import CloudSyncOutlinedIcon from '@mui/icons-material/CloudSyncOutlined';
import FilterAltOffOutlinedIcon from '@mui/icons-material/FilterAltOffOutlined';
import RefreshIcon from '@mui/icons-material/Refresh';
import SearchIcon from '@mui/icons-material/Search';
import SortIcon from '@mui/icons-material/Sort';
import UploadFileOutlinedIcon from '@mui/icons-material/UploadFileOutlined';
import ViewColumnOutlinedIcon from '@mui/icons-material/ViewColumnOutlined';
import { useI18n } from '../../i18n/I18nContext';
import type { KdmpQueryFilters } from '../../types';
import { KdmpExportMenu } from './KdmpExportMenu';

interface KdmpToolbarProps {
    searchText: string;
    activeHeaderFilterCount: number;
    hasPendingResort: boolean;
    syncingWa: boolean;
    exporting: boolean;
    activeFilters: KdmpQueryFilters;
    filteredCount: number;
    onSearchChange: (val: string) => void;
    onResetFilters: () => void;
    onRefreshResort: () => void;
    onOpenImport: () => void;
    onOpenDrive: () => void;
    onSyncWa: () => void;
    onOpenColumns: (anchor: HTMLElement) => void;
    onExportSheets: (doneOnly: boolean) => void;
}

export function KdmpToolbar({
    searchText,
    activeHeaderFilterCount,
    hasPendingResort,
    syncingWa,
    exporting,
    activeFilters,
    filteredCount,
    onSearchChange,
    onResetFilters,
    onRefreshResort,
    onOpenImport,
    onOpenDrive,
    onSyncWa,
    onOpenColumns,
    onExportSheets,
}: KdmpToolbarProps) {
    const { lang } = useI18n();
    const isId = lang === 'id';

    return (
        <Paper variant="outlined" sx={{ p: 1.25, borderRadius: 2 }}>
            <Stack
                direction={{ xs: 'column', md: 'row' }}
                spacing={1}
                alignItems={{ xs: 'stretch', md: 'center' }}
                justifyContent="space-between"
            >
                <Stack direction="row" spacing={1} alignItems="center" sx={{ flex: '1 1 300px', maxWidth: 480 }}>
                    <TextField
                        size="small"
                        fullWidth
                        placeholder={isId ? 'Cari NIK KDMP, nama, atau desa…' : 'Search NIK KDMP, name, or village…'}
                        value={searchText}
                        onChange={(e) => onSearchChange(e.target.value)}
                        slotProps={{
                            input: {
                                startAdornment: (
                                    <InputAdornment position="start">
                                        <SearchIcon fontSize="small" color="action" />
                                    </InputAdornment>
                                ),
                                endAdornment: searchText ? (
                                    <InputAdornment position="end">
                                        <IconButton size="small" onClick={() => onSearchChange('')}>
                                            <CloseIcon fontSize="small" />
                                        </IconButton>
                                    </InputAdornment>
                                ) : null,
                            },
                        }}
                    />
                    {activeHeaderFilterCount > 0 && (
                        <Tooltip title={isId ? 'Hapus semua filter kolom' : 'Clear column filters'}>
                            <Button
                                size="small"
                                color="warning"
                                variant="outlined"
                                startIcon={<FilterAltOffOutlinedIcon fontSize="small" />}
                                onClick={onResetFilters}
                                sx={{ whiteSpace: 'nowrap', flexShrink: 0, borderRadius: 1.5 }}
                            >
                                {activeHeaderFilterCount}
                            </Button>
                        </Tooltip>
                    )}
                    {hasPendingResort && (
                        <Tooltip title={isId ? 'Urutkan ulang sesuai filter aktif' : 'Re-apply active sort & filters'}>
                            <Button
                                size="small"
                                variant="outlined"
                                startIcon={<SortIcon fontSize="small" />}
                                onClick={onRefreshResort}
                                sx={{ whiteSpace: 'nowrap', flexShrink: 0, borderRadius: 1.5 }}
                            >
                                {isId ? 'Urutkan' : 'Re-sort'}
                            </Button>
                        </Tooltip>
                    )}
                </Stack>

                <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap alignItems="center">
                    <Button
                        size="small"
                        variant="outlined"
                        startIcon={<UploadFileOutlinedIcon />}
                        onClick={onOpenImport}
                        sx={{ borderRadius: 1.5 }}
                    >
                        {isId ? 'Impor Data' : 'Import List'}
                    </Button>
                    <Button
                        size="small"
                        variant="outlined"
                        startIcon={<CloudSyncOutlinedIcon />}
                        onClick={onOpenDrive}
                        sx={{ borderRadius: 1.5 }}
                    >
                        Sync Drive
                    </Button>
                    <Button
                        size="small"
                        variant="outlined"
                        disabled={syncingWa}
                        startIcon={syncingWa ? <CircularProgress size={14} /> : <RefreshIcon fontSize="small" />}
                        onClick={onSyncWa}
                        sx={{ borderRadius: 1.5 }}
                    >
                        Sync WA
                    </Button>
                    <Tooltip title={isId ? 'Atur kolom & tata letak' : 'Columns & layout'}>
                        <IconButton
                            size="small"
                            onClick={(e) => onOpenColumns(e.currentTarget)}
                            sx={{ border: 1, borderColor: 'divider', borderRadius: 1.5 }}
                        >
                            <ViewColumnOutlinedIcon fontSize="small" />
                        </IconButton>
                    </Tooltip>
                    <KdmpExportMenu
                        filters={activeFilters}
                        filteredCount={filteredCount}
                        exportingSheets={exporting}
                        onExportSheets={onExportSheets}
                    />
                </Stack>
            </Stack>
        </Paper>
    );
}
