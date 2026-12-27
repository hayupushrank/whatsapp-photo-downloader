import { useEffect, useMemo, useState } from 'react';
import {
    Box,
    Button,
    Chip,
    Dialog,
    DialogContent,
    DialogTitle,
    IconButton,
    Stack,
    Typography,
} from '@mui/material';
import ChevronLeftIcon from '@mui/icons-material/ChevronLeft';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import CloseIcon from '@mui/icons-material/Close';
import PhotoLibraryOutlinedIcon from '@mui/icons-material/PhotoLibraryOutlined';
import { useI18n } from '../i18n/I18nContext';
import { MONO_FONT } from '../theme';
import type { SopSampleItem } from '../types';

interface SopSampleLightboxProps {
    open: boolean;
    allSamples: SopSampleItem[];
    categoryId?: string | null;
    initialFilename?: string | null;
    onClose: () => void;
}

export function SopSampleLightbox({
    open,
    allSamples,
    categoryId = null,
    initialFilename = null,
    onClose,
}: SopSampleLightboxProps) {
    const { t, sopLabel } = useI18n();
    const [showAll, setShowAll] = useState(!categoryId);
    const [index, setIndex] = useState(0);

    const categorySamples = useMemo(
        () => (categoryId ? allSamples.filter((s) => s.categoryId === categoryId) : allSamples),
        [allSamples, categoryId]
    );

    const activeList = showAll || !categoryId || categorySamples.length === 0 ? allSamples : categorySamples;

    useEffect(() => {
        if (!open) return;
        const defaultShowAll = !categoryId || categorySamples.length === 0;
        setShowAll(defaultShowAll);
        const list = defaultShowAll ? allSamples : categorySamples;
        if (initialFilename) {
            const idx = list.findIndex((s) => s.filename === initialFilename);
            setIndex(idx >= 0 ? idx : 0);
        } else {
            setIndex(0);
        }
    }, [open, categoryId, initialFilename, allSamples, categorySamples]);

    const safeIndex = activeList.length > 0 ? Math.min(index, activeList.length - 1) : 0;
    const current = activeList[safeIndex] || null;

    const goPrev = () => {
        if (activeList.length <= 1) return;
        setIndex((prev) => (prev - 1 + activeList.length) % activeList.length);
    };

    const goNext = () => {
        if (activeList.length <= 1) return;
        setIndex((prev) => (prev + 1) % activeList.length);
    };

    useEffect(() => {
        if (!open) return;
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'ArrowLeft') {
                e.preventDefault();
                goPrev();
            } else if (e.key === 'ArrowRight') {
                e.preventDefault();
                goNext();
            }
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    });

    const toggleScope = () => {
        if (!categoryId || categorySamples.length === 0) return;
        const nextShowAll = !showAll;
        setShowAll(nextShowAll);
        const targetList = nextShowAll ? allSamples : categorySamples;
        const matchIdx = current ? targetList.findIndex((s) => s.filename === current.filename) : 0;
        setIndex(matchIdx >= 0 ? matchIdx : 0);
    };

    if (!current) return null;

    return (
        <Dialog
            open={open}
            onClose={onClose}
            maxWidth="md"
            fullWidth
            PaperProps={{
                sx: {
                    bgcolor: '#0d1117',
                    color: '#e6edf3',
                    borderRadius: 2.5,
                    border: '1px solid rgba(255,255,255,0.12)',
                    overflow: 'hidden',
                },
            }}
        >
            <DialogTitle sx={{ py: 1.25, px: 2, borderBottom: '1px solid rgba(255,255,255,0.1)' }}>
                <Stack direction="row" alignItems="center" justifyContent="space-between" spacing={1}>
                    <Stack direction="row" alignItems="center" spacing={1} flexWrap="wrap" useFlexGap sx={{ minWidth: 0 }}>
                        <PhotoLibraryOutlinedIcon fontSize="small" sx={{ color: '#58a6ff' }} />
                        <Typography variant="subtitle2" fontWeight={700} sx={{ color: '#e6edf3' }}>
                            {sopLabel(current.categoryId)}
                        </Typography>
                        <Chip
                            size="small"
                            label={current.slotLabel}
                            sx={{
                                height: 22,
                                fontSize: '0.72rem',
                                fontWeight: 700,
                                bgcolor: 'rgba(88,166,255,0.18)',
                                color: '#79c0ff',
                                border: '1px solid rgba(88,166,255,0.35)',
                            }}
                        />
                        <Typography variant="caption" sx={{ color: '#8b949e', fontFamily: MONO_FONT }}>
                            {safeIndex + 1} / {activeList.length}
                        </Typography>
                    </Stack>

                    <Stack direction="row" alignItems="center" spacing={0.75} flexShrink={0}>
                        {categoryId && categorySamples.length > 0 && allSamples.length > categorySamples.length && (
                            <Button
                                size="small"
                                variant="outlined"
                                onClick={toggleScope}
                                sx={{
                                    fontSize: '0.72rem',
                                    py: 0.25,
                                    px: 1,
                                    color: '#c9d1d9',
                                    borderColor: 'rgba(255,255,255,0.22)',
                                    '&:hover': { borderColor: '#58a6ff', bgcolor: 'rgba(88,166,255,0.1)' },
                                }}
                            >
                                {showAll
                                    ? t('help.sop.browseCategory', { count: categorySamples.length })
                                    : t('help.sop.browseAll', { count: allSamples.length })}
                            </Button>
                        )}
                        <IconButton size="small" onClick={onClose} sx={{ color: '#8b949e' }} aria-label={t('common.close')}>
                            <CloseIcon fontSize="small" />
                        </IconButton>
                    </Stack>
                </Stack>
            </DialogTitle>

            <DialogContent sx={{ p: 0, display: 'flex', flexDirection: 'column', bgcolor: '#090d13' }}>
                {/* Main Image Stage with Prev/Next Arrows */}
                <Box
                    sx={{
                        position: 'relative',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        minHeight: { xs: 300, sm: 460 },
                        maxHeight: '65vh',
                        px: { xs: 1, sm: 6 },
                        py: 2,
                    }}
                >
                    {activeList.length > 1 && (
                        <IconButton
                            onClick={goPrev}
                            sx={{
                                position: 'absolute',
                                left: 10,
                                bgcolor: 'rgba(22,27,34,0.85)',
                                color: '#e6edf3',
                                border: '1px solid rgba(255,255,255,0.14)',
                                '&:hover': { bgcolor: 'rgba(88,166,255,0.25)' },
                            }}
                        >
                            <ChevronLeftIcon />
                        </IconButton>
                    )}

                    <Box
                        component="img"
                        src={current.url}
                        alt={current.filename}
                        sx={{
                            maxWidth: '100%',
                            maxHeight: '60vh',
                            objectFit: 'contain',
                            borderRadius: 1.5,
                            boxShadow: '0 8px 32px rgba(0,0,0,0.55)',
                        }}
                    />

                    {activeList.length > 1 && (
                        <IconButton
                            onClick={goNext}
                            sx={{
                                position: 'absolute',
                                right: 10,
                                bgcolor: 'rgba(22,27,34,0.85)',
                                color: '#e6edf3',
                                border: '1px solid rgba(255,255,255,0.14)',
                                '&:hover': { bgcolor: 'rgba(88,166,255,0.25)' },
                            }}
                        >
                            <ChevronRightIcon />
                        </IconButton>
                    )}
                </Box>

                {/* Filename Footer + Clickable Thumbnail Strip */}
                <Box
                    sx={{
                        px: 2,
                        py: 1.25,
                        borderTop: '1px solid rgba(255,255,255,0.1)',
                        bgcolor: '#0d1117',
                    }}
                >
                    <Typography
                        variant="caption"
                        sx={{ display: 'block', fontFamily: MONO_FONT, color: '#8b949e', mb: activeList.length > 1 ? 1 : 0 }}
                    >
                        {t('help.sop.lightboxTitle')} · <strong>{current.filename}</strong>
                        {current.page ? ` · PDF p.${current.page}` : ''}
                    </Typography>

                    {activeList.length > 1 && (
                        <Stack direction="row" spacing={0.85} sx={{ overflowX: 'auto', pb: 0.4 }}>
                            {activeList.map((item, idx) => {
                                const isActive = idx === safeIndex;
                                return (
                                    <Box
                                        key={item.filename}
                                        onClick={() => setIndex(idx)}
                                        title={`${sopLabel(item.categoryId)} — ${item.slotLabel}`}
                                        sx={{
                                            position: 'relative',
                                            width: 52,
                                            height: 52,
                                            borderRadius: 1.25,
                                            overflow: 'hidden',
                                            flexShrink: 0,
                                            cursor: 'pointer',
                                            border: 2,
                                            borderColor: isActive ? '#58a6ff' : 'rgba(255,255,255,0.16)',
                                            opacity: isActive ? 1 : 0.65,
                                            transition: 'opacity 120ms, border-color 120ms',
                                            '&:hover': { opacity: 1, borderColor: '#79c0ff' },
                                        }}
                                    >
                                        <Box
                                            component="img"
                                            src={item.thumbUrl}
                                            alt={item.slotLabel}
                                            loading="lazy"
                                            decoding="async"
                                            sx={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                                        />
                                    </Box>
                                );
                            })}
                        </Stack>
                    )}
                </Box>
            </DialogContent>
        </Dialog>
    );
}
