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
    Skeleton,
    Stack,
    Tab,
    Table,
    TableBody,
    TableCell,
    TableContainer,
    TableHead,
    TableRow,
    Tabs,
    Tooltip,
    Typography,
} from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';
import FactCheckOutlinedIcon from '@mui/icons-material/FactCheckOutlined';
import HelpOutlineIcon from '@mui/icons-material/HelpOutline';
import KeyboardOutlinedIcon from '@mui/icons-material/KeyboardOutlined';
import PlayCircleOutlineIcon from '@mui/icons-material/PlayCircleOutline';
import RouteOutlinedIcon from '@mui/icons-material/RouteOutlined';
import { SOP_CATEGORY_OPTIONS } from '../constants/defaults';
import { useSopSamples } from '../hooks/useSopSamples';
import { useI18n } from '../i18n/I18nContext';
import { MONO_FONT } from '../theme';
import { SopSampleLightbox } from './SopSampleLightbox';

export type HelpDialogTab = 'workflow' | 'shortcuts' | 'sop';

interface HelpDialogProps {
    open: boolean;
    initialTab?: HelpDialogTab;
    onClose: () => void;
    onStartTour: () => void;
    onOpenCloudSetup?: () => void;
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

export function HelpDialog({ open, initialTab = 'workflow', onClose, onStartTour, onOpenCloudSetup }: HelpDialogProps) {
    const { t, sopLabel } = useI18n();
    const [tab, setTab] = useState<HelpDialogTab>(initialTab);
    const [lightbox, setLightbox] = useState<{ open: boolean; categoryId: string | null; filename: string | null }>({
        open: false,
        categoryId: null,
        filename: null,
    });
    const { samples: allSamples, byCategory, available: hasSamples, loading: samplesLoading } = useSopSamples(
        open && tab === 'sop'
    );

    useEffect(() => {
        if (!open) return;
        setTab(initialTab);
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
        <>
        <Dialog open={open} onClose={onClose} maxWidth={tab === 'sop' ? 'lg' : 'md'} fullWidth>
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
                        <TableContainer component={Paper} variant="outlined" sx={{ maxHeight: 460, borderRadius: 2 }}>
                            <Table size="small" stickyHeader>
                                <TableHead>
                                    <TableRow>
                                        <TableCell sx={{ width: 52, fontWeight: 700 }}>{t('help.sop.colNum')}</TableCell>
                                        <TableCell sx={{ minWidth: 195, fontWeight: 700 }}>{t('help.sop.colCategory')}</TableCell>
                                        <TableCell align="center" sx={{ width: 108, fontWeight: 700 }}>
                                            {t('help.sop.colQty')}
                                        </TableCell>
                                        <TableCell sx={{ minWidth: 220, fontWeight: 700 }}>{t('help.sop.colExamples')}</TableCell>
                                        <TableCell sx={{ fontWeight: 700 }}>{t('help.sop.colPrefix')}</TableCell>
                                    </TableRow>
                                </TableHead>
                                <TableBody>
                                    {sopRows.map((cat) => {
                                        const catSamples = byCategory[cat.id] || [];
                                        return (
                                            <TableRow key={cat.id} hover>
                                                <TableCell sx={{ fontFamily: MONO_FONT, fontWeight: 700 }}>
                                                    #{cat.code}
                                                </TableCell>
                                                <TableCell sx={{ fontWeight: 600 }}>{sopLabel(cat.id)}</TableCell>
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
                                                <TableCell sx={{ py: 0.75 }}>
                                                    {samplesLoading ? (
                                                        <Stack direction="row" spacing={0.6}>
                                                            <Skeleton variant="rounded" width={46} height={46} />
                                                            {cat.minExpectedCount > 1 && (
                                                                <Skeleton variant="rounded" width={46} height={46} />
                                                            )}
                                                        </Stack>
                                                    ) : catSamples.length > 0 ? (
                                                        <Stack direction="row" spacing={0.65} flexWrap="wrap" useFlexGap>
                                                            {catSamples.map((sample) => (
                                                                <Tooltip
                                                                    key={sample.filename}
                                                                    title={`${sample.slotLabel} — ${t('help.sop.clickToZoom')}`}
                                                                    arrow
                                                                >
                                                                    <Box
                                                                        onClick={() =>
                                                                            setLightbox({
                                                                                open: true,
                                                                                categoryId: cat.id,
                                                                                filename: sample.filename,
                                                                            })
                                                                        }
                                                                        sx={{
                                                                            width: 46,
                                                                            height: 46,
                                                                            borderRadius: 1.25,
                                                                            overflow: 'hidden',
                                                                            border: 1,
                                                                            borderColor: 'divider',
                                                                            cursor: 'pointer',
                                                                            bgcolor: 'action.hover',
                                                                            transition: 'transform 120ms, border-color 120ms, box-shadow 120ms',
                                                                            '&:hover': {
                                                                                transform: 'scale(1.08)',
                                                                                borderColor: 'primary.main',
                                                                                boxShadow: 2,
                                                                                zIndex: 1,
                                                                            },
                                                                        }}
                                                                    >
                                                                        <Box
                                                                            component="img"
                                                                            src={sample.thumbUrl}
                                                                            alt={sample.slotLabel}
                                                                            loading="lazy"
                                                                            decoding="async"
                                                                            sx={{
                                                                                width: '100%',
                                                                                height: '100%',
                                                                                objectFit: 'cover',
                                                                                display: 'block',
                                                                            }}
                                                                        />
                                                                    </Box>
                                                                </Tooltip>
                                                            ))}
                                                        </Stack>
                                                    ) : (
                                                        <Typography variant="caption" color="text.disabled">
                                                            {hasSamples ? '—' : t('help.sop.noSamples')}
                                                        </Typography>
                                                    )}
                                                </TableCell>
                                                <TableCell sx={{ fontFamily: MONO_FONT, fontSize: '0.73rem', color: 'text.secondary' }}>
                                                    {cat.filenamePrefix}_01.jpg
                                                </TableCell>
                                            </TableRow>
                                        );
                                    })}
                                </TableBody>
                            </Table>
                        </TableContainer>
                    </Stack>
                )}
            </DialogContent>

            <DialogActions sx={{ px: 3, py: 1.75, borderTop: 1, borderColor: 'divider', justifyContent: 'space-between', flexWrap: 'wrap', gap: 1 }}>
                <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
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
                    {onOpenCloudSetup && (
                        <Button
                            variant="outlined"
                            onClick={() => {
                                onClose();
                                onOpenCloudSetup();
                            }}
                        >
                            {t('cloud.helpBtn')}
                        </Button>
                    )}
                </Stack>
                <Button onClick={onClose} color="inherit">
                    {t('common.close')}
                </Button>
            </DialogActions>
        </Dialog>
        <SopSampleLightbox
            open={lightbox.open}
            allSamples={allSamples}
            categoryId={lightbox.categoryId}
            initialFilename={lightbox.filename}
            onClose={() => setLightbox((prev) => ({ ...prev, open: false }))}
        />
        </>
    );
}
