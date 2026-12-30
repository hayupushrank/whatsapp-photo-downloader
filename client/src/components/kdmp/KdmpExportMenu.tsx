import { useState } from 'react';
import {
    Box,
    Button,
    CircularProgress,
    Divider,
    FormControlLabel,
    ListItemIcon,
    ListItemText,
    Menu,
    MenuItem,
    Switch,
    Typography,
} from '@mui/material';
import DescriptionOutlinedIcon from '@mui/icons-material/DescriptionOutlined';
import DownloadOutlinedIcon from '@mui/icons-material/DownloadOutlined';
import GridOnOutlinedIcon from '@mui/icons-material/GridOnOutlined';
import KeyboardArrowDownIcon from '@mui/icons-material/KeyboardArrowDown';
import PictureAsPdfOutlinedIcon from '@mui/icons-material/PictureAsPdfOutlined';
import TableViewOutlinedIcon from '@mui/icons-material/TableViewOutlined';
import { buildKdmpExportUrl } from '../../api';
import { useI18n } from '../../i18n/I18nContext';
import type { KdmpQueryFilters } from '../../types';

interface KdmpExportMenuProps {
    filters: KdmpQueryFilters;
    filteredCount: number;
    exportingSheets: boolean;
    onExportSheets: (doneOnly: boolean) => void;
    onNotify?: (message: string, severity?: 'success' | 'error' | 'info') => void;
}

export function KdmpExportMenu({
    filters,
    filteredCount,
    exportingSheets,
    onExportSheets,
    onNotify,
}: KdmpExportMenuProps) {
    const { lang } = useI18n();
    const isId = lang === 'id';
    const [anchorEl, setAnchorEl] = useState<HTMLElement | null>(null);
    const [doneOnly, setDoneOnly] = useState(false);
    const [downloading, setDownloading] = useState<'csv' | 'xlsx' | 'pdf' | null>(null);

    const effectiveFilters: KdmpQueryFilters = doneOnly ? { ...filters, status: 'Done' } : filters;

    const handleDownload = async (format: 'csv' | 'xlsx' | 'pdf') => {
        setAnchorEl(null);
        setDownloading(format);
        try {
            const url = buildKdmpExportUrl(format, effectiveFilters);
            const res = await fetch(url);
            if (!res.ok) {
                throw new Error(
                    isId
                        ? `Gagal mengunduh ${format.toUpperCase()} (HTTP ${res.status}).`
                        : `Failed to download ${format.toUpperCase()} (HTTP ${res.status}).`
                );
            }
            const blob = await res.blob();
            const blobUrl = URL.createObjectURL(blob);
            const filename = `kdmp-verification${doneOnly ? '-done' : ''}.${format}`;
            const a = document.createElement('a');
            a.href = blobUrl;
            a.download = filename;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            window.setTimeout(() => URL.revokeObjectURL(blobUrl), 1500);
            onNotify?.(
                isId ? `Berhasil mengunduh ${filename}.` : `Downloaded ${filename}.`,
                'success'
            );
        } catch (err: unknown) {
            onNotify?.(
                err instanceof Error
                    ? err.message
                    : isId
                      ? `Ekspor ${format.toUpperCase()} gagal.`
                      : `${format.toUpperCase()} export failed.`,
                'error'
            );
        } finally {
            setDownloading(null);
        }
    };

    const busy = exportingSheets || downloading !== null;

    return (
        <>
            <Button
                size="small"
                variant="contained"
                color="success"
                disabled={busy}
                startIcon={
                    busy ? (
                        <CircularProgress size={14} color="inherit" />
                    ) : (
                        <DownloadOutlinedIcon fontSize="small" />
                    )
                }
                endIcon={<KeyboardArrowDownIcon fontSize="small" />}
                onClick={(e) => setAnchorEl(e.currentTarget)}
                sx={{ borderRadius: 1.5 }}
            >
                {isId ? 'Ekspor' : 'Export'}
            </Button>

            <Menu
                anchorEl={anchorEl}
                open={Boolean(anchorEl)}
                onClose={() => setAnchorEl(null)}
                anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
                transformOrigin={{ vertical: 'top', horizontal: 'right' }}
                slotProps={{ paper: { sx: { mt: 0.5, minWidth: 255, borderRadius: 2, boxShadow: 6 } } }}
            >
                <Box sx={{ px: 2, py: 0.75 }}>
                    <FormControlLabel
                        control={
                            <Switch
                                size="small"
                                color="success"
                                checked={doneOnly}
                                onChange={(e) => setDoneOnly(e.target.checked)}
                            />
                        }
                        label={
                            <Typography variant="caption" fontWeight={700}>
                                {isId ? 'Ekspor status Done saja' : 'Export Done Only'}
                            </Typography>
                        }
                        sx={{ m: 0 }}
                    />
                </Box>
                <Divider />
                <MenuItem
                    disabled={exportingSheets}
                    onClick={() => {
                        setAnchorEl(null);
                        onExportSheets(doneOnly);
                    }}
                >
                    <ListItemIcon>
                        <TableViewOutlinedIcon fontSize="small" color="success" />
                    </ListItemIcon>
                    <ListItemText
                        primary="Google Sheets"
                        secondary={
                            doneOnly
                                ? isId
                                    ? 'Hanya baris Done + kolase'
                                    : 'Done rows only + collage'
                                : isId
                                  ? `${filteredCount.toLocaleString()} baris + kolase`
                                  : `${filteredCount.toLocaleString()} row(s) + collage`
                        }
                        primaryTypographyProps={{ fontSize: '0.84rem', fontWeight: 700 }}
                        secondaryTypographyProps={{ fontSize: '0.7rem' }}
                    />
                </MenuItem>
                <Divider />
                <MenuItem onClick={() => void handleDownload('xlsx')}>
                    <ListItemIcon>
                        <GridOnOutlinedIcon fontSize="small" color="primary" />
                    </ListItemIcon>
                    <ListItemText
                        primary="Excel (.xlsx)"
                        secondary={isId ? 'Header, warna status & filter' : 'Styled headers, status & filter'}
                        primaryTypographyProps={{ fontSize: '0.84rem', fontWeight: 600 }}
                        secondaryTypographyProps={{ fontSize: '0.7rem' }}
                    />
                </MenuItem>
                <MenuItem onClick={() => void handleDownload('csv')}>
                    <ListItemIcon>
                        <DescriptionOutlinedIcon fontSize="small" color="action" />
                    </ListItemIcon>
                    <ListItemText
                        primary="CSV (.csv)"
                        secondary={isId ? 'Format teks UTF-8 BOM' : 'UTF-8 BOM spreadsheet file'}
                        primaryTypographyProps={{ fontSize: '0.84rem', fontWeight: 600 }}
                        secondaryTypographyProps={{ fontSize: '0.7rem' }}
                    />
                </MenuItem>
                <MenuItem onClick={() => void handleDownload('pdf')}>
                    <ListItemIcon>
                        <PictureAsPdfOutlinedIcon fontSize="small" color="error" />
                    </ListItemIcon>
                    <ListItemText
                        primary="PDF Report (.pdf)"
                        secondary={isId ? 'Laporan lanskap + preview kolase' : 'Landscape report + collage thumbs'}
                        primaryTypographyProps={{ fontSize: '0.84rem', fontWeight: 600 }}
                        secondaryTypographyProps={{ fontSize: '0.7rem' }}
                    />
                </MenuItem>
            </Menu>
        </>
    );
}
