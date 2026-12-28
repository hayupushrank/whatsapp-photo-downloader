import { useEffect, useRef, useState } from 'react';
import { Box, Chip, Divider, IconButton, Paper, Stack, Tooltip, Typography } from '@mui/material';
import CenterFocusStrongOutlinedIcon from '@mui/icons-material/CenterFocusStrongOutlined';
import ChevronLeftIcon from '@mui/icons-material/ChevronLeft';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import RotateLeftIcon from '@mui/icons-material/RotateLeft';
import RotateRightIcon from '@mui/icons-material/RotateRight';
import WarningAmberIcon from '@mui/icons-material/WarningAmber';
import ZoomInIcon from '@mui/icons-material/ZoomIn';
import ZoomOutIcon from '@mui/icons-material/ZoomOut';
import { getSopCategoryShortLabel } from '../../constants/defaults';
import { MONO_FONT } from '../../theme';
import { getValidationStatusChip } from '../../utils/statusBadges';
import type { InspectorPhotoItem } from '../../types';

interface PhotoCanvasViewerProps {
    photo: InspectorPhotoItem | null;
    index: number;
    total: number;
    zoom: number;
    rotation: number;
    onZoomChange: (next: number) => void;
    onRotateLeft: () => void;
    onRotateRight: () => void;
    onResetView: () => void;
    onPrev: () => void;
    onNext: () => void;
}

const MIN_ZOOM = 1;
const MAX_ZOOM = 4;

export function PhotoCanvasViewer({
    photo,
    index,
    total,
    zoom,
    rotation,
    onZoomChange,
    onRotateLeft,
    onRotateRight,
    onResetView,
    onPrev,
    onNext,
}: PhotoCanvasViewerProps) {
    const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
    const [dragging, setDragging] = useState(false);
    const dragStartRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);

    // Reset pan when photo changes or zoom returns to 1x
    useEffect(() => {
        setPan({ x: 0, y: 0 });
    }, [photo?.batchId, photo?.filename]);

    useEffect(() => {
        if (zoom <= 1) {
            setPan({ x: 0, y: 0 });
        }
    }, [zoom]);

    const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
        e.preventDefault();
        const delta = e.deltaY < 0 ? 0.25 : -0.25;
        const next = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Number((zoom + delta).toFixed(2))));
        onZoomChange(next);
    };

    const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
        if (zoom <= 1) return;
        setDragging(true);
        dragStartRef.current = { x: e.clientX, y: e.clientY, panX: pan.x, panY: pan.y };
        e.currentTarget.setPointerCapture(e.pointerId);
    };

    const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
        if (!dragging || !dragStartRef.current) return;
        const dx = e.clientX - dragStartRef.current.x;
        const dy = e.clientY - dragStartRef.current.y;
        setPan({
            x: dragStartRef.current.panX + dx,
            y: dragStartRef.current.panY + dy,
        });
    };

    const handlePointerUp = () => {
        setDragging(false);
        dragStartRef.current = null;
    };

    const statusChip = getValidationStatusChip(photo?.validationStatus);
    const sopLabel = photo?.sopCategory ? getSopCategoryShortLabel(photo.sopCategory) : '';
    const hasDocWarnings = Boolean(
        photo?.docAudit && Array.isArray(photo.docAudit.issues) && photo.docAudit.issues.length > 0
    );
    const displayFilename = photo?.validatedFilename || photo?.filename || 'No photo selected';

    return (
        <Paper
            variant="outlined"
            sx={{
                position: 'relative',
                display: 'flex',
                flexDirection: 'column',
                height: '100%',
                minHeight: { xs: 420, md: 0 },
                overflow: 'hidden',
                bgcolor: '#0b1017',
                color: '#f8fafc',
                borderRadius: 1.75,
                '&:hover .canvas-float-ui': {
                    opacity: 1,
                },
            }}
        >
            {/* Full-Height Unobstructed Dark Image Viewport (100% height — zero top/bottom chrome bars!) */}
            <Box
                onWheel={handleWheel}
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                onPointerCancel={handlePointerUp}
                onDoubleClick={() => onZoomChange(zoom > 1 ? 1 : 2.25)}
                sx={{
                    position: 'relative',
                    flex: 1,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    overflow: 'hidden',
                    userSelect: 'none',
                    cursor: zoom > 1 ? (dragging ? 'grabbing' : 'grab') : 'zoom-in',
                    minHeight: 0,
                    p: 1,
                }}
            >
                {photo ? (
                    <Box
                        component="img"
                        src={photo.imageUrl}
                        alt={displayFilename}
                        draggable={false}
                        sx={{
                            maxWidth: '100%',
                            maxHeight: '100%',
                            objectFit: 'contain',
                            transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom}) rotate(${rotation}deg)`,
                            transition: dragging ? 'none' : 'transform 140ms ease-out',
                            borderRadius: 0.75,
                            boxShadow: '0 8px 32px rgba(0,0,0,0.55)',
                        }}
                    />
                ) : (
                    <Typography variant="body2" sx={{ color: 'rgba(226,232,240,0.65)' }}>
                        Select a photo from the queue or adjust your filters.
                    </Typography>
                )}

                {/* Top-Left Translucent Floating Info Pill (Non-intrusive, zero vertical footprint) */}
                {photo && (
                    <Stack
                        direction="row"
                        spacing={0.65}
                        alignItems="center"
                        flexWrap="wrap"
                        useFlexGap
                        sx={{
                            position: 'absolute',
                            top: 10,
                            left: 10,
                            maxWidth: 'calc(100% - 20px)',
                            px: 1.1,
                            py: 0.5,
                            borderRadius: 1.5,
                            bgcolor: 'rgba(11, 16, 23, 0.72)',
                            backdropFilter: 'blur(8px)',
                            border: '1px solid rgba(148, 163, 184, 0.18)',
                            pointerEvents: 'none',
                        }}
                    >
                        <Typography
                            variant="caption"
                            noWrap
                            sx={{
                                fontFamily: MONO_FONT,
                                fontWeight: 700,
                                fontSize: '0.72rem',
                                color: '#f1f5f9',
                                maxWidth: 220,
                            }}
                        >
                            {displayFilename}
                        </Typography>
                        <Chip
                            size="small"
                            label={statusChip.label}
                            color={statusChip.color}
                            sx={{ height: 19, fontSize: '0.66rem', fontWeight: 700 }}
                        />
                        {sopLabel && (
                            <Chip
                                size="small"
                                label={sopLabel}
                                color={photo.sopCategory === 'non_sop' ? 'error' : 'info'}
                                variant="outlined"
                                sx={{ height: 19, fontSize: '0.66rem', fontWeight: 600 }}
                            />
                        )}
                        {photo.isDuplicate && (
                            <Chip
                                size="small"
                                label="dup_"
                                color="warning"
                                sx={{ height: 19, fontSize: '0.66rem', fontWeight: 700 }}
                            />
                        )}
                        {hasDocWarnings && (
                            <Chip
                                size="small"
                                icon={<WarningAmberIcon sx={{ fontSize: '0.8rem !important' }} />}
                                label={`${photo.docAudit?.issues.length} Doc-1`}
                                color="warning"
                                sx={{ height: 19, fontSize: '0.66rem', fontWeight: 700 }}
                            />
                        )}
                    </Stack>
                )}

                {/* Subtle Side Prev / Next Navigation Arrows */}
                {total > 1 && (
                    <>
                        <Tooltip title="Previous photo (←)">
                            <span>
                                <IconButton
                                    className="canvas-float-ui"
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        onPrev();
                                    }}
                                    disabled={index <= 0}
                                    sx={{
                                        position: 'absolute',
                                        left: 10,
                                        top: '50%',
                                        transform: 'translateY(-50%)',
                                        bgcolor: 'rgba(15, 23, 42, 0.72)',
                                        color: '#f8fafc',
                                        opacity: 0.65,
                                        transition: 'opacity 150ms, background-color 150ms',
                                        '&:hover': { bgcolor: 'rgba(15, 23, 42, 0.94)', opacity: 1 },
                                        '&.Mui-disabled': { opacity: 0.18, color: '#94a3b8' },
                                    }}
                                >
                                    <ChevronLeftIcon />
                                </IconButton>
                            </span>
                        </Tooltip>
                        <Tooltip title="Next photo (→)">
                            <span>
                                <IconButton
                                    className="canvas-float-ui"
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        onNext();
                                    }}
                                    disabled={index >= total - 1}
                                    sx={{
                                        position: 'absolute',
                                        right: 10,
                                        top: '50%',
                                        transform: 'translateY(-50%)',
                                        bgcolor: 'rgba(15, 23, 42, 0.72)',
                                        color: '#f8fafc',
                                        opacity: 0.65,
                                        transition: 'opacity 150ms, background-color 150ms',
                                        '&:hover': { bgcolor: 'rgba(15, 23, 42, 0.94)', opacity: 1 },
                                        '&.Mui-disabled': { opacity: 0.18, color: '#94a3b8' },
                                    }}
                                >
                                    <ChevronRightIcon />
                                </IconButton>
                            </span>
                        </Tooltip>
                    </>
                )}

                {/* Bottom-Center Floating Translucent Control Pill (Zoom · Rotate · Reset · Counter) */}
                {photo && (
                    <Stack
                        className="canvas-float-ui"
                        direction="row"
                        alignItems="center"
                        spacing={0.35}
                        onClick={(e) => e.stopPropagation()}
                        onDoubleClick={(e) => e.stopPropagation()}
                        sx={{
                            position: 'absolute',
                            bottom: 12,
                            left: '50%',
                            transform: 'translateX(-50%)',
                            px: 1,
                            py: 0.35,
                            borderRadius: 999,
                            bgcolor: 'rgba(15, 23, 42, 0.78)',
                            backdropFilter: 'blur(10px)',
                            border: '1px solid rgba(148, 163, 184, 0.22)',
                            boxShadow: '0 6px 20px rgba(0,0,0,0.45)',
                            opacity: 0.72,
                            transition: 'opacity 150ms ease',
                            '&:hover': { opacity: 1 },
                        }}
                    >
                        <Typography
                            variant="caption"
                            sx={{
                                fontFamily: MONO_FONT,
                                fontSize: '0.71rem',
                                fontWeight: 700,
                                color: '#cbd5e1',
                                px: 0.65,
                                whiteSpace: 'nowrap',
                            }}
                        >
                            {total > 0 ? `${index + 1} / ${total}` : '0'}
                        </Typography>

                        <Divider
                            orientation="vertical"
                            flexItem
                            sx={{ my: 0.5, borderColor: 'rgba(148, 163, 184, 0.25)' }}
                        />

                        <Tooltip title="Zoom out (-)">
                            <span>
                                <IconButton
                                    size="small"
                                    onClick={() =>
                                        onZoomChange(Math.max(MIN_ZOOM, Number((zoom - 0.5).toFixed(2))))
                                    }
                                    disabled={zoom <= MIN_ZOOM}
                                    sx={{ color: '#e2e8f0', p: 0.45 }}
                                >
                                    <ZoomOutIcon sx={{ fontSize: '1.05rem' }} />
                                </IconButton>
                            </span>
                        </Tooltip>
                        <Typography
                            variant="caption"
                            sx={{
                                fontFamily: MONO_FONT,
                                minWidth: 38,
                                textAlign: 'center',
                                color: '#f1f5f9',
                                fontWeight: 700,
                                fontSize: '0.71rem',
                            }}
                        >
                            {Math.round(zoom * 100)}%
                        </Typography>
                        <Tooltip title="Zoom in (+)">
                            <span>
                                <IconButton
                                    size="small"
                                    onClick={() =>
                                        onZoomChange(Math.min(MAX_ZOOM, Number((zoom + 0.5).toFixed(2))))
                                    }
                                    disabled={zoom >= MAX_ZOOM}
                                    sx={{ color: '#e2e8f0', p: 0.45 }}
                                >
                                    <ZoomInIcon sx={{ fontSize: '1.05rem' }} />
                                </IconButton>
                            </span>
                        </Tooltip>

                        <Divider
                            orientation="vertical"
                            flexItem
                            sx={{ my: 0.5, borderColor: 'rgba(148, 163, 184, 0.25)' }}
                        />

                        <Tooltip title="Rotate left 90° ([)">
                            <IconButton size="small" onClick={onRotateLeft} sx={{ color: '#e2e8f0', p: 0.45 }}>
                                <RotateLeftIcon sx={{ fontSize: '1.05rem' }} />
                            </IconButton>
                        </Tooltip>
                        <Tooltip title="Rotate right 90° (])">
                            <IconButton size="small" onClick={onRotateRight} sx={{ color: '#e2e8f0', p: 0.45 }}>
                                <RotateRightIcon sx={{ fontSize: '1.05rem' }} />
                            </IconButton>
                        </Tooltip>
                        <Tooltip title="Reset view (0)">
                            <IconButton
                                size="small"
                                onClick={() => {
                                    setPan({ x: 0, y: 0 });
                                    onResetView();
                                }}
                                sx={{ color: '#e2e8f0', p: 0.45 }}
                            >
                                <CenterFocusStrongOutlinedIcon sx={{ fontSize: '1.05rem' }} />
                            </IconButton>
                        </Tooltip>
                    </Stack>
                )}
            </Box>
        </Paper>
    );
}
