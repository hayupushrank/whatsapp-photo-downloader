import type { Column } from '@tanstack/react-table';
import {
    Button,
    Checkbox,
    Divider,
    FormControlLabel,
    Popover,
    Stack,
    Typography,
} from '@mui/material';
import RestartAltIcon from '@mui/icons-material/RestartAlt';
import { useI18n } from '../../i18n/I18nContext';
import type { KdmpSite } from '../../types';

interface KdmpColumnVisibilityPopoverProps {
    anchorEl: HTMLElement | null;
    columns: Column<KdmpSite, unknown>[];
    getColumnTitle: (colId: string) => string;
    onClose: () => void;
    onResetLayout: () => void;
}

export function KdmpColumnVisibilityPopover({
    anchorEl,
    columns,
    getColumnTitle,
    onClose,
    onResetLayout,
}: KdmpColumnVisibilityPopoverProps) {
    const { lang } = useI18n();
    const isId = lang === 'id';

    return (
        <Popover
            open={Boolean(anchorEl)}
            anchorEl={anchorEl}
            onClose={onClose}
            anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
            transformOrigin={{ vertical: 'top', horizontal: 'right' }}
            slotProps={{ paper: { sx: { mt: 0.5, width: 225, borderRadius: 2, p: 1.25, boxShadow: 6 } } }}
        >
            <Stack spacing={0.4}>
                <Typography variant="caption" fontWeight={700} color="text.secondary" sx={{ px: 0.5 }}>
                    {isId ? 'TAMPILKAN KOLOM' : 'SHOW COLUMNS'}
                </Typography>
                {columns
                    .filter((c) => c.id !== 'rowNum' && c.id !== 'actions')
                    .map((col) => (
                        <FormControlLabel
                            key={col.id}
                            control={
                                <Checkbox
                                    size="small"
                                    checked={col.getIsVisible()}
                                    onChange={col.getToggleVisibilityHandler()}
                                />
                            }
                            label={
                                <Typography variant="body2" sx={{ fontSize: '0.82rem' }}>
                                    {getColumnTitle(col.id)}
                                </Typography>
                            }
                            sx={{ m: 0 }}
                        />
                    ))}
                <Divider sx={{ my: 0.5 }} />
                <Button
                    size="small"
                    color="inherit"
                    startIcon={<RestartAltIcon fontSize="small" />}
                    onClick={() => {
                        onResetLayout();
                        onClose();
                    }}
                >
                    {isId ? 'Reset Tata Letak' : 'Reset Layout'}
                </Button>
            </Stack>
        </Popover>
    );
}
