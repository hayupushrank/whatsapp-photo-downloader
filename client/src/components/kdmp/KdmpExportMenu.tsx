import { useState } from 'react';
import {
    Button,
    CircularProgress,
    Divider,
    ListItemIcon,
    ListItemText,
    Menu,
    MenuItem,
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
    onExportSheets: () => void;
}

export function KdmpExportMenu({
    filters,
    filteredCount,
    exportingSheets,
    onExportSheets,
}: KdmpExportMenuProps) {
    const { lang } = useI18n();
    const isId = lang === 'id';
    const [anchorEl, setAnchorEl] = useState<HTMLElement | null>(null);

    const handleDownload = (format: 'csv' | 'xlsx' | 'pdf') => {
        setAnchorEl(null);
        const url = buildKdmpExportUrl(format, filters);
        const a = document.createElement('a');
        a.href = url;
        a.download = `kdmp-verification.${format}`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
    };

    return (
        <>
            <Button
                size="small"
                variant="contained"
                color="success"
                disabled={exportingSheets}
                startIcon={
                    exportingSheets ? (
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
                slotProps={{ paper: { sx: { mt: 0.5, minWidth: 235, borderRadius: 2, boxShadow: 6 } } }}
            >
                <MenuItem
                    disabled={exportingSheets}
                    onClick={() => {
                        setAnchorEl(null);
                        onExportSheets();
                    }}
                >
                    <ListItemIcon>
                        <TableViewOutlinedIcon fontSize="small" color="success" />
                    </ListItemIcon>
                    <ListItemText
                        primary="Google Sheets"
                        secondary={
                            isId
                                ? `${filteredCount.toLocaleString()} baris + kolase`
                                : `${filteredCount.toLocaleString()} row(s) + collage`
                        }
                        primaryTypographyProps={{ fontSize: '0.84rem', fontWeight: 700 }}
                        secondaryTypographyProps={{ fontSize: '0.7rem' }}
                    />
                </MenuItem>
                <Divider />
                <MenuItem onClick={() => handleDownload('xlsx')}>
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
                <MenuItem onClick={() => handleDownload('csv')}>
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
                <MenuItem onClick={() => handleDownload('pdf')}>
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
