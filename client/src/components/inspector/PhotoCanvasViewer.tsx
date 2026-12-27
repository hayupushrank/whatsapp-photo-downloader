import { useEffect, useRef, useState } from 'react';
import { Box, Chip, IconButton, Paper, Stack, Tooltip, Typography } from '@mui/material';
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
    const hasDocWarnings = Boolean(photo?.docAudit && Array.isArray(photo.docAudit.issues) && photo.docAudit.issues.length > 0);
    const displayFilename = photo?.validatedFilename || photo?.filename || 'No photo selected';

    return (
        <Paper
            variant="outlined"
            sx={{
                display: 'flex',
                flexDirection: 'column',
                height: '100%',
                minHeight: { xs: 400, md: 0 },
                overflow: 'hidden',
                bgcolor: '#0b1017',
                color: '#f8fafc',
                borderRadius: 2,
            }}
        >
            {/* Top Viewer Toolbar */}
            <Stack
                direction="row"
                alignItems="center"
                justifyContent="space-between"
                spacing={1}
                flexWrap="wrap"
                useFlexGap
                sx={{
                    px: 1.5,
                    py: 1,
                    bgcolor: 'rgba(15, 23, 42, 0.92)',
                    borderBottom: '1px solid rgba(148, 163, 184, 0.18)',
                }}
            >
                <Stack direction="row" spacing={0.75} alignItems="center" flexWrap="wrap" useFlexGap sx={{ minWidth: 0 }}>
                    <Typography
                        variant="caption"
                        sx={{
                            fontFamily: MONO_FONT,
                            fontWeight: 700,
                            color: '#e2e8f0',
                            maxWidth: 260,
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                        }}
                        title={
                            photo?.validatedFilename && photo.validatedFilename !== photo.filename
                                ? `${photo.validatedFilename} (source: ${photo.filename})`
                                : displayFilename
                        }
                    >
                        {displayFilename}
                    </Typography>
                    {photo && (
                        <>
                            <Chip
                                size="small"
                                label={statusChip.label}
                                color={statusChip.color}
                                sx={{ height: 20, fontSize: '0.68rem', fontWeight: 700 }}
                            />
                            {sopLabel && (
                                <Chip
                                    size="small"
                                    label={sopLabel}
                                    color={photo.sopCategory === 'non_sop' ? 'error' : 'info'}
                                    variant="outlined"
                                    sx={{ height: 20, fontSize: '0.68rem', fontWeight: 600 }}
                                />
                            )}
                            {photo.isDuplicate && (
                                <Chip
                                    size="small"
                                    label="dup_"
                                    color="warning"
                                    sx={{ height: 20, fontSize: '0.68rem', fontWeight: 700 }}
                                />
                            )}
                            {hasDocWarnings && (
                                <Chip
                                    size="small"
                                    icon={<WarningAmberIcon sx={{ fontSize: '0.85rem !important' }} />}
                                    label={`${photo.docAudit?.issues.length} Doc-1 Warning`}
                                    color="warning"
                                    sx={{ height: 20, fontSize: '0.68rem', fontWeight: 700 }}
                                />
                            )}
                        </>
                    )}
                </Stack>

                <Stack direction="row" spacing={0.25} alignItems="center">
                    <Tooltip title="Zoom out (-)">
                        <span>
                            <IconButton
                                size="small"
                                onClick={() => onZoomChange(Math.max(MIN_ZOOM, Number((zoom - 0.5).toFixed(2))))}
                                disabled={!photo || zoom <= MIN_ZOOM}
                                sx={{ color: '#e2e8f0' }}
                            >
                                <ZoomOutIcon fontSize="small" />
                            </IconButton>
                        </span>
                    </Tooltip>
                    <Typography
                        variant="caption"
                        sx={{
                            fontFamily: MONO_FONT,
                            minWidth: 42,
                            textAlign: 'center',
                            color: '#cbd5e1',
                            fontWeight: 700,
                        }}
                    >
                        {Math.round(zoom * 100)}%
                    </Typography>
                    <Tooltip title="Zoom in (+)">
                        <span>
                            <IconButton
                                size="small"
                                onClick={() => onZoomChange(Math.min(MAX_ZOOM, Number((zoom + 0.5).toFixed(2))))}
                                disabled={!photo || zoom >= MAX_ZOOM}
                                sx={{ color: '#e2e8f0' }}
                            >
                                <ZoomInIcon fontSize="small" />
                            </IconButton>
                        </span>
                    </Tooltip>
                    <Tooltip title="Rotate left 90° ([)">
                        <span>
                            <IconButton size="small" onClick={onRotateLeft} disabled={!photo} sx={{ color: '#e2e8f0' }}>
                                <RotateLeftIcon fontSize="small" />
                            </IconButton>
                        </span>
                    </Tooltip>
                    <Tooltip title="Rotate right 90° (])">
                        <span>
                            <IconButton size="small" onClick={onRotateRight} disabled={!photo} sx={{ color: '#e2e8f0' }}>
                                <RotateRightIcon fontSize="small" />
                            </IconButton>
                        </span>
                    </Tooltip>
                    <Tooltip title="Reset zoom & rotation (0)">
                        <span>
                            <IconButton
                                size="small"
                                onClick={() => {
                                    setPan({ x: 0, y: 0 });
                                    onResetView();
                                }}
                                disabled={!photo}
                                sx={{ color: '#e2e8f0' }}
                            >
                                <CenterFocusStrongOutlinedIcon fontSize="small" />
                            </IconButton>
                        </span>
                    </Tooltip>
                </Stack>
            </Stack>

            {/* Main Dark Image Viewport */}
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
                    px: 2,
                    py: 1,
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
                            borderRadius: 1,
                            boxShadow: '0 8px 32px rgba(0,0,0,0.55)',
                        }}
                    />
                ) : (
                    <Typography variant="body2" sx={{ color: 'rgba(226,232,240,0.65)' }}>
                        Select a photo from the queue or adjust your filters.
                    </Typography>
                )}

                {/* Floating Prev / Next Navigation Buttons */}
                {total > 1 && (
                    <>
                        <Tooltip title="Previous photo (←)">
                            <span>
                                <IconButton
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
                                        '&:hover': { bgcolor: 'rgba(15, 23, 42, 0.92)' },
                                        '&.Mui-disabled': { opacity: 0.28, color: '#94a3b8' },
                                    }}
                                >
                                    <ChevronLeftIcon />
                                </IconButton>
                            </span>
                        </Tooltip>
                        <Tooltip title="Next photo (→)">
                            <span>
                                <IconButton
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
                                        '&:hover': { bgcolor: 'rgba(15, 23, 42, 0.92)' },
                                        '&.Mui-disabled': { opacity: 0.28, color: '#94a3b8' },
                                    }}
                                >
                                    <ChevronRightIcon />
                                </IconButton>
                            </span>
                        </Tooltip>
                    </>
                )}
            </Box>

            {/* Bottom Caption / Shortcut Hint Footer */}
            <Stack
                direction="row"
                alignItems="center"
                justifyContent="space-between"
                spacing={1}
                sx={{
                    px: 1.5,
                    py: 0.75,
                    bgcolor: 'rgba(15, 23, 42, 0.92)',
                    borderTop: '1px solid rgba(148, 163, 184, 0.18)',
                }}
            >
                <Typography variant="caption" sx={{ color: '#94a3b8' }} noWrap>
                    {total > 0 ? `Photo ${index + 1} of ${total}` : '0 photos'}
                    {photo?.groupName ? ` · ${photo.groupName}` : ''}
                    {photo?.folderName ? ` · ${photo.folderName}` : ''}
                </Typography>
                <Typography
                    variant="caption"
                    sx={{ color: '#64748b', display: { xs: 'none', lg: 'block' }, fontFamily: MONO_FONT, fontSize: '0.68rem' }}
                >
                    ←/→ Nav · A Approve · R Reject · +/- Zoom · [/] Rotate · 0 Reset
                </Typography>
            </Stack>
        </Paper>
    );
}
