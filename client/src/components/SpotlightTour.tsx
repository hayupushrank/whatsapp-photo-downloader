import { useCallback, useEffect, useLayoutEffect, useMemo, useState } from 'react';
import {
    Box,
    Button,
    LinearProgress,
    Paper,
    Stack,
    ToggleButton,
    ToggleButtonGroup,
    Typography,
} from '@mui/material';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import ArrowForwardIcon from '@mui/icons-material/ArrowForward';
import AutoAwesomeIcon from '@mui/icons-material/AutoAwesome';
import CheckIcon from '@mui/icons-material/Check';
import { useI18n } from '../i18n/I18nContext';
import { useUiMode } from '../context/UiModeContext';
import type { AppLang, TranslationKey } from '../i18n/translations';
import type { NavSection } from './SidebarNav';

export const TOUR_DONE_STORAGE_KEY = 'wa-drive-batcher-tour-v1-done';

interface TourStepDef {
    id: string;
    targetSelector?: string;
    section?: NavSection;
    titleKey: TranslationKey;
    bodyKey: TranslationKey;
    preferredPlacement?: 'bottom' | 'right' | 'left' | 'top' | 'center';
    advancedOnly?: boolean;
}

const TOUR_STEPS: TourStepDef[] = [
    {
        id: 'welcome',
        section: 'dashboard',
        titleKey: 'tour.s1.title',
        bodyKey: 'tour.s1.body',
        preferredPlacement: 'center',
    },
    {
        id: 'watcher-controls',
        targetSelector: '[data-tour="watcher-controls"]',
        section: 'dashboard',
        titleKey: 'tour.s2.title',
        bodyKey: 'tour.s2.body',
        preferredPlacement: 'bottom',
    },
    {
        id: 'workflow-pipeline',
        targetSelector: '[data-tour="workflow-pipeline"]',
        section: 'dashboard',
        titleKey: 'tour.s3.title',
        bodyKey: 'tour.s3.body',
        preferredPlacement: 'bottom',
        advancedOnly: true,
    },
    {
        id: 'nav-batches',
        targetSelector: '[data-tour="nav-batches"]',
        section: 'batches',
        titleKey: 'tour.s4.title',
        bodyKey: 'tour.s4.body',
        preferredPlacement: 'right',
    },
    {
        id: 'nav-validation',
        targetSelector: '[data-tour="nav-validation"]',
        section: 'validation',
        titleKey: 'tour.s5.title',
        bodyKey: 'tour.s5.body',
        preferredPlacement: 'right',
    },
    {
        id: 'nav-validated',
        targetSelector: '[data-tour="nav-validated"]',
        section: 'validated',
        titleKey: 'tour.s6.title',
        bodyKey: 'tour.s6.body',
        preferredPlacement: 'right',
        advancedOnly: true,
    },
    {
        id: 'nav-report',
        targetSelector: '[data-tour="nav-report"]',
        section: 'report',
        titleKey: 'tour.kdmp.title',
        bodyKey: 'tour.kdmp.body',
        preferredPlacement: 'right',
    },
    {
        id: 'nav-logs',
        targetSelector: '[data-tour="nav-logs"]',
        section: 'logs',
        titleKey: 'tour.s7.title',
        bodyKey: 'tour.s7.body',
        preferredPlacement: 'right',
        advancedOnly: true,
    },
    {
        id: 'nav-settings',
        targetSelector: '[data-tour="nav-settings"]',
        section: 'settings',
        titleKey: 'tour.s8.title',
        bodyKey: 'tour.s8.body',
        preferredPlacement: 'right',
    },
    {
        id: 'help-and-lang',
        targetSelector: '[data-tour="help-and-lang"]',
        section: 'dashboard',
        titleKey: 'tour.s9.title',
        bodyKey: 'tour.s9.body',
        preferredPlacement: 'bottom',
    },
];

interface SpotlightRect {
    top: number;
    left: number;
    width: number;
    height: number;
}

interface SpotlightTourProps {
    open: boolean;
    onClose: () => void;
    onNavigateSection: (section: NavSection) => void;
}

const CARD_WIDTH = 380;
const CARD_EST_HEIGHT = 235;
const PADDING = 8;
const VIEWPORT_MARGIN = 16;

function computeCardPosition(
    rect: SpotlightRect | null,
    preferred: TourStepDef['preferredPlacement'],
    vw: number,
    vh: number
): { top: number; left: number } {
    if (!rect || preferred === 'center') {
        return {
            top: Math.max(VIEWPORT_MARGIN, Math.round((vh - CARD_EST_HEIGHT) / 2)),
            left: Math.max(VIEWPORT_MARGIN, Math.round((vw - Math.min(CARD_WIDTH, vw - 32)) / 2)),
        };
    }

    const cardW = Math.min(CARD_WIDTH, vw - VIEWPORT_MARGIN * 2);
    const gap = 14;

    const clampLeft = (x: number) => Math.max(VIEWPORT_MARGIN, Math.min(x, vw - cardW - VIEWPORT_MARGIN));
    const clampTop = (y: number) => Math.max(VIEWPORT_MARGIN, Math.min(y, vh - CARD_EST_HEIGHT - VIEWPORT_MARGIN));

    if (preferred === 'right' && rect.left + rect.width + gap + cardW + VIEWPORT_MARGIN <= vw) {
        return {
            left: rect.left + rect.width + gap,
            top: clampTop(rect.top - 10),
        };
    }

    if (preferred === 'left' && rect.left - gap - cardW >= VIEWPORT_MARGIN) {
        return {
            left: rect.left - gap - cardW,
            top: clampTop(rect.top - 10),
        };
    }

    if (preferred !== 'top' && rect.top + rect.height + gap + CARD_EST_HEIGHT + VIEWPORT_MARGIN <= vh) {
        return {
            left: clampLeft(rect.left + rect.width / 2 - cardW / 2),
            top: rect.top + rect.height + gap,
        };
    }

    if (rect.top - gap - CARD_EST_HEIGHT >= VIEWPORT_MARGIN) {
        return {
            left: clampLeft(rect.left + rect.width / 2 - cardW / 2),
            top: rect.top - gap - CARD_EST_HEIGHT,
        };
    }

    return {
        left: clampLeft(rect.left + rect.width / 2 - cardW / 2),
        top: clampTop(rect.top + rect.height + gap),
    };
}

export function SpotlightTour({ open, onClose, onNavigateSection }: SpotlightTourProps) {
    const { lang, setLang, t } = useI18n();
    const { isSimple } = useUiMode();
    const activeSteps = useMemo(
        () => (isSimple ? TOUR_STEPS.filter((s) => !s.advancedOnly) : TOUR_STEPS),
        [isSimple]
    );
    const [stepIndex, setStepIndex] = useState(0);
    const [rect, setRect] = useState<SpotlightRect | null>(null);
    const [vp, setVp] = useState({ w: window.innerWidth, h: window.innerHeight });

    const step = activeSteps[stepIndex] || activeSteps[0];

    const finishTour = useCallback(() => {
        try {
            window.localStorage.setItem(TOUR_DONE_STORAGE_KEY, '1');
        } catch {
            // Ignore storage errors
        }
        onClose();
    }, [onClose]);

    // Reset to step 0 whenever reopened
    useEffect(() => {
        if (open) {
            setStepIndex(0);
        }
    }, [open]);

    // Switch active view when step requests a specific section
    useEffect(() => {
        if (!open) return;
        if (step.section) {
            onNavigateSection(step.section);
        }
    }, [open, step.section, onNavigateSection]);

    // Measure spotlight target rect with short retries after lazy view switches
    const measureTarget = useCallback(() => {
        setVp({ w: window.innerWidth, h: window.innerHeight });
        if (!step.targetSelector) {
            setRect(null);
            return;
        }
        const el = document.querySelector(step.targetSelector) as HTMLElement | null;
        if (!el) {
            setRect(null);
            return;
        }
        const b = el.getBoundingClientRect();
        if (b.width <= 0 || b.height <= 0) {
            setRect(null);
            return;
        }
        setRect({
            top: Math.max(4, b.top - PADDING),
            left: Math.max(4, b.left - PADDING),
            width: b.width + PADDING * 2,
            height: b.height + PADDING * 2,
        });
    }, [step.targetSelector]);

    useLayoutEffect(() => {
        if (!open) return;
        measureTarget();
        const t1 = window.setTimeout(measureTarget, 120);
        const t2 = window.setTimeout(measureTarget, 380);
        const t3 = window.setTimeout(measureTarget, 750);

        const onResizeOrScroll = () => measureTarget();
        window.addEventListener('resize', onResizeOrScroll);
        window.addEventListener('scroll', onResizeOrScroll, true);

        return () => {
            window.clearTimeout(t1);
            window.clearTimeout(t2);
            window.clearTimeout(t3);
            window.removeEventListener('resize', onResizeOrScroll);
            window.removeEventListener('scroll', onResizeOrScroll, true);
        };
    }, [open, stepIndex, measureTarget]);

    // Keyboard shortcuts for tour navigation
    useEffect(() => {
        if (!open) return;
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                e.preventDefault();
                finishTour();
            } else if (e.key === 'ArrowRight' || e.key === 'Enter') {
                e.preventDefault();
                if (stepIndex >= activeSteps.length - 1) {
                    finishTour();
                } else {
                    setStepIndex((i) => Math.min(activeSteps.length - 1, i + 1));
                }
            } else if (e.key === 'ArrowLeft') {
                e.preventDefault();
                setStepIndex((i) => Math.max(0, i - 1));
            }
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [open, stepIndex, activeSteps.length, finishTour]);

    if (!open) return null;

    const cardPos = computeCardPosition(rect, step.preferredPlacement, vp.w, vp.h);
    const progressPct = Math.round(((stepIndex + 1) / activeSteps.length) * 100);
    const isLast = stepIndex === activeSteps.length - 1;

    return (
        <Box
            sx={{
                position: 'fixed',
                inset: 0,
                zIndex: 1400,
                pointerEvents: 'auto',
            }}
        >
            {/* Dark Backdrop with Animated SVG Spotlight Cutout */}
            <Box
                component="svg"
                width={vp.w}
                height={vp.h}
                sx={{
                    position: 'fixed',
                    inset: 0,
                    display: 'block',
                }}
            >
                <defs>
                    <mask id="wa-spotlight-mask">
                        <rect x="0" y="0" width={vp.w} height={vp.h} fill="white" />
                        {rect && (
                            <rect
                                x={rect.left}
                                y={rect.top}
                                width={rect.width}
                                height={rect.height}
                                rx="10"
                                ry="10"
                                fill="black"
                            />
                        )}
                    </mask>
                </defs>
                <rect
                    x="0"
                    y="0"
                    width={vp.w}
                    height={vp.h}
                    fill="rgba(9, 13, 20, 0.72)"
                    mask="url(#wa-spotlight-mask)"
                />
                {rect && (
                    <rect
                        x={rect.left}
                        y={rect.top}
                        width={rect.width}
                        height={rect.height}
                        rx="10"
                        ry="10"
                        fill="none"
                        stroke="#10b981"
                        strokeWidth="2.5"
                    />
                )}
            </Box>

            {/* Coach-Mark Card */}
            <Paper
                elevation={12}
                sx={{
                    position: 'fixed',
                    top: cardPos.top,
                    left: cardPos.left,
                    width: Math.min(CARD_WIDTH, vp.w - VIEWPORT_MARGIN * 2),
                    borderRadius: 2.5,
                    overflow: 'hidden',
                    border: '1px solid',
                    borderColor: 'primary.main',
                    transition: 'top 200ms ease, left 200ms ease',
                }}
            >
                <LinearProgress variant="determinate" value={progressPct} sx={{ height: 4 }} />

                <Box sx={{ p: 2.25 }}>
                    <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mb: 1 }}>
                        <Stack direction="row" alignItems="center" spacing={0.75}>
                            <AutoAwesomeIcon fontSize="small" color="primary" />
                            <Typography variant="caption" fontWeight={800} color="primary.main">
                                {t('tour.stepCounter', { current: stepIndex + 1, total: activeSteps.length })}
                            </Typography>
                        </Stack>
                        <Button size="small" color="inherit" onClick={finishTour} sx={{ minWidth: 0, px: 1, fontSize: '0.75rem' }}>
                            {t('tour.skip')}
                        </Button>
                    </Stack>

                    <Typography variant="subtitle1" fontWeight={800} gutterBottom>
                        {t(step.titleKey)}
                    </Typography>

                    <Typography variant="body2" color="text.secondary" sx={{ lineHeight: 1.55 }}>
                        {t(step.bodyKey)}
                    </Typography>

                    {/* Quick ID / EN Picker on Step 1 Welcome */}
                    {stepIndex === 0 && (
                        <Stack
                            direction="row"
                            alignItems="center"
                            justifyContent="space-between"
                            spacing={1}
                            sx={{
                                mt: 1.75,
                                p: 1,
                                borderRadius: 1.5,
                                bgcolor: 'action.hover',
                            }}
                        >
                            <Typography variant="caption" fontWeight={600} color="text.secondary">
                                {t('tour.pickLanguage')}
                            </Typography>
                            <ToggleButtonGroup
                                size="small"
                                exclusive
                                value={lang}
                                onChange={(_e, val: AppLang | null) => {
                                    if (val) setLang(val);
                                }}
                            >
                                <ToggleButton value="id" sx={{ px: 1.25, py: 0.25, fontSize: '0.72rem', fontWeight: 700 }}>
                                    ID
                                </ToggleButton>
                                <ToggleButton value="en" sx={{ px: 1.25, py: 0.25, fontSize: '0.72rem', fontWeight: 700 }}>
                                    EN
                                </ToggleButton>
                            </ToggleButtonGroup>
                        </Stack>
                    )}

                    <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mt: 2.25 }}>
                        <Button
                            size="small"
                            variant="text"
                            color="inherit"
                            disabled={stepIndex === 0}
                            startIcon={<ArrowBackIcon fontSize="small" />}
                            onClick={() => setStepIndex((i) => Math.max(0, i - 1))}
                        >
                            {t('tour.back')}
                        </Button>

                        <Button
                            size="small"
                            variant="contained"
                            endIcon={isLast ? <CheckIcon fontSize="small" /> : <ArrowForwardIcon fontSize="small" />}
                            onClick={() => {
                                if (isLast) {
                                    finishTour();
                                } else {
                                    setStepIndex((i) => Math.min(activeSteps.length - 1, i + 1));
                                }
                            }}
                        >
                            {isLast ? t('tour.finish') : t('tour.next')}
                        </Button>
                    </Stack>
                </Box>
            </Paper>
        </Box>
    );
}
