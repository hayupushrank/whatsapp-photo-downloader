import { useEffect, useState } from 'react';
import {
    Alert,
    Box,
    Button,
    Chip,
    Dialog,
    DialogActions,
    DialogContent,
    DialogTitle,
    IconButton,
    Paper,
    Stack,
    Tab,
    Table,
    TableBody,
    TableCell,
    TableContainer,
    TableHead,
    TableRow,
    Tabs,
    Typography,
} from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';
import FactCheckOutlinedIcon from '@mui/icons-material/FactCheckOutlined';
import HelpOutlineIcon from '@mui/icons-material/HelpOutline';
import KeyboardOutlinedIcon from '@mui/icons-material/KeyboardOutlined';
import PlayCircleOutlineIcon from '@mui/icons-material/PlayCircleOutline';
import RouteOutlinedIcon from '@mui/icons-material/RouteOutlined';
import { SOP_CATEGORY_OPTIONS } from '../constants/defaults';
import { useI18n } from '../i18n/I18nContext';
import { MONO_FONT } from '../theme';

export type HelpDialogTab = 'workflow' | 'shortcuts' | 'sop';

interface HelpDialogProps {
    open: boolean;
    initialTab?: HelpDialogTab;
    onClose: () => void;
    onStartTour: () => void;
}

function KeyCap({ children }: { children: string }) {
    return (
        <Box
            component="kbd"
            sx={{
                display: 'inline-block',
                px: 0.9,
                py: 0.25,
                borderRadius: 1,
                border: 1,
                borderColor: 'divider',
                bgcolor: 'action.hover',
                fontFamily: MONO_FONT,
                fontSize: '0.75rem',
                fontWeight: 700,
                boxShadow: 'inset 0 -1px 0 rgba(0,0,0,0.18)',
            }}
        >
            {children}
        </Box>
    );
}

export function HelpDialog({ open, initialTab = 'workflow', onClose, onStartTour }: HelpDialogProps) {
    const { t, sopLabel } = useI18n();
    const [tab, setTab] = useState<HelpDialogTab>(initialTab);

    useEffect(() => {
        if (open) setTab(initialTab);
    }, [open, initialTab]);

    const workflowSteps = [
        { num: '1', title: t('help.wf.step1.title'), desc: t('help.wf.step1.desc') },
        { num: '2', title: t('help.wf.step2.title'), desc: t('help.wf.step2.desc') },
        { num: '3', title: t('help.wf.step3.title'), desc: t('help.wf.step3.desc') },
        { num: '4', title: t('help.wf.step4.title'), desc: t('help.wf.step4.desc') },
        { num: '5', title: t('help.wf.step5.title'), desc: t('help.wf.step5.desc') },
    ];

    const sopRows = SOP_CATEGORY_OPTIONS.filter((c) => c.id !== 'non_sop');

    return (
        <Dialog open={open} onClose={onClose} maxWidth="md" fullWidth>
            <DialogTitle sx={{ pb: 1 }}>
                <Stack direction="row" alignItems="center" justifyContent="space-between" spacing={1}>
                    <Stack direction="row" alignItems="center" spacing={1}>
                        <HelpOutlineIcon color="primary" />
                        <Box>
                            <Typography variant="h6" fontWeight={700} lineHeight={1.2}>
                                {t('help.title')}
                            </Typography>
                            <Typography variant="caption" color="text.secondary">
                                {t('help.subtitle')}
                            </Typography>
                        </Box>
                    </Stack>
                    <IconButton size="small" onClick={onClose} aria-label={t('common.close')}>
                        <CloseIcon fontSize="small" />
                    </IconButton>
                </Stack>
            </DialogTitle>

            <Box sx={{ borderBottom: 1, borderColor: 'divider', px: 3 }}>
                <Tabs value={tab} onChange={(_e, v: HelpDialogTab) => setTab(v)}>
                    <Tab
                        value="workflow"
                        icon={<RouteOutlinedIcon fontSize="small" />}
                        iconPosition="start"
                        label={t('help.tab.workflow')}
                        sx={{ minHeight: 44 }}
                    />
                    <Tab
                        value="shortcuts"
                        icon={<KeyboardOutlinedIcon fontSize="small" />}
                        iconPosition="start"
                        label={t('help.tab.shortcuts')}
                        sx={{ minHeight: 44 }}
                    />
                    <Tab
                        value="sop"
                        icon={<FactCheckOutlinedIcon fontSize="small" />}
                        iconPosition="start"
                        label={t('help.tab.sop')}
                        sx={{ minHeight: 44 }}
                    />
                </Tabs>
            </Box>

            <DialogContent sx={{ pt: 2.25, minHeight: 360 }}>
                {tab === 'workflow' && (
                    <Stack spacing={1.5}>
                        {workflowSteps.map((step) => (
                            <Paper
                                key={step.num}
                                variant="outlined"
                                sx={{ p: 1.5, borderRadius: 2, display: 'flex', gap: 1.5, alignItems: 'flex-start' }}
                            >
                                <Box
                                    sx={{
                                        width: 28,
                                        height: 28,
                                        borderRadius: '50%',
                                        bgcolor: 'primary.main',
                                        color: 'primary.contrastText',
                                        display: 'grid',
                                        placeItems: 'center',
                                        fontWeight: 800,
                                        fontSize: '0.82rem',
                                        flexShrink: 0,
                                        mt: 0.15,
                                    }}
                                >
                                    {step.num}
                                </Box>
                                <Box>
                                    <Typography variant="subtitle2" fontWeight={700}>
                                        {step.title}
                                    </Typography>
                                    <Typography variant="body2" color="text.secondary" sx={{ mt: 0.25 }}>
                                        {step.desc}
                                    </Typography>
                                </Box>
                            </Paper>
                        ))}
                    </Stack>
                )}

                {tab === 'shortcuts' && (
                    <TableContainer component={Paper} variant="outlined" sx={{ borderRadius: 2 }}>
                        <Table size="small">
                            <TableBody>
                                <TableRow>
                                    <TableCell sx={{ width: 170 }}>
                                        <KeyCap>A</KeyCap>
                                    </TableCell>
                                    <TableCell>{t('help.sc.approve')}</TableCell>
                                </TableRow>
                                <TableRow>
                                    <TableCell>
                                        <KeyCap>R</KeyCap>
                                    </TableCell>
                                    <TableCell>{t('help.sc.reject')}</TableCell>
                                </TableRow>
                                <TableRow>
                                    <TableCell>
                                        <Stack direction="row" spacing={0.75} alignItems="center">
                                            <KeyCap>↑</KeyCap>
                                            <KeyCap>↓</KeyCap>
                                            <Typography variant="caption" color="text.secondary">
                                                /
                                            </Typography>
                                            <KeyCap>←</KeyCap>
                                            <KeyCap>→</KeyCap>
                                        </Stack>
                                    </TableCell>
                                    <TableCell>{t('help.sc.nav')}</TableCell>
                                </TableRow>
                                <TableRow>
                                    <TableCell>
                                        <Stack direction="row" spacing={0.75} alignItems="center">
                                            <KeyCap>+</KeyCap>
                                            <KeyCap>-</KeyCap>
                                            <KeyCap>0</KeyCap>
                                        </Stack>
                                    </TableCell>
                                    <TableCell>{t('help.sc.zoom')}</TableCell>
                                </TableRow>
                                <TableRow>
                                    <TableCell>
                                        <Stack direction="row" spacing={0.75} alignItems="center">
                                            <KeyCap>Enter</KeyCap>
                                            <KeyCap>Esc</KeyCap>
                                        </Stack>
                                    </TableCell>
                                    <TableCell>{t('help.sc.tour')}</TableCell>
                                </TableRow>
                            </TableBody>
                        </Table>
                    </TableContainer>
                )}

                {tab === 'sop' && (
                    <Stack spacing={1.5}>
                        <Alert severity="info" sx={{ py: 0.5 }}>
                            {t('help.sop.totalNote')}
                        </Alert>
                        <TableContainer component={Paper} variant="outlined" sx={{ maxHeight: 360, borderRadius: 2 }}>
                            <Table size="small" stickyHeader>
                                <TableHead>
                                    <TableRow>
                                        <TableCell sx={{ width: 52, fontWeight: 700 }}>{t('help.sop.colNum')}</TableCell>
                                        <TableCell sx={{ fontWeight: 700 }}>{t('help.sop.colCategory')}</TableCell>
                                        <TableCell align="center" sx={{ width: 110, fontWeight: 700 }}>
                                            {t('help.sop.colQty')}
                                        </TableCell>
                                        <TableCell sx={{ fontWeight: 700 }}>{t('help.sop.colPrefix')}</TableCell>
                                    </TableRow>
                                </TableHead>
                                <TableBody>
                                    {sopRows.map((cat) => (
                                        <TableRow key={cat.id} hover>
                                            <TableCell sx={{ fontFamily: MONO_FONT, fontWeight: 700 }}>
                                                #{cat.code}
                                            </TableCell>
                                            <TableCell>{sopLabel(cat.id)}</TableCell>
                                            <TableCell align="center">
                                                {cat.conditional ? (
                                                    <Chip size="small" label={t('common.optional')} variant="outlined" />
                                                ) : (
                                                    <Chip
                                                        size="small"
                                                        color="primary"
                                                        label={`${cat.minExpectedCount} ${t('common.photos')}`}
                                                        sx={{ fontWeight: 700 }}
                                                    />
                                                )}
                                            </TableCell>
                                            <TableCell sx={{ fontFamily: MONO_FONT, fontSize: '0.74rem', color: 'text.secondary' }}>
                                                {cat.filenamePrefix}_01.jpg
                                            </TableCell>
                                        </TableRow>
                                    ))}
                                </TableBody>
                            </Table>
                        </TableContainer>
                    </Stack>
                )}
            </DialogContent>

            <DialogActions sx={{ px: 3, py: 1.75, borderTop: 1, borderColor: 'divider', justifyContent: 'space-between' }}>
                <Button
                    variant="contained"
                    color="primary"
                    startIcon={<PlayCircleOutlineIcon />}
                    onClick={() => {
                        onClose();
                        onStartTour();
                    }}
                >
                    {t('help.replayTourCta')}
                </Button>
                <Button onClick={onClose} color="inherit">
                    {t('common.close')}
                </Button>
            </DialogActions>
        </Dialog>
    );
}
