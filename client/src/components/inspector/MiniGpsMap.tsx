import { useEffect } from 'react';
import L from 'leaflet';
import { Box, Button, Stack, Typography } from '@mui/material';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import PlaceOutlinedIcon from '@mui/icons-material/PlaceOutlined';
import { useLeafletMap } from '../../hooks/useLeafletMap';
import { useI18n } from '../../i18n/I18nContext';
import { MONO_FONT } from '../../theme';

interface MiniGpsMapProps {
    lat: number | null;
    lng: number | null;
    accuracyMeters?: number | null;
    label?: string;
    height?: number;
}

export function MiniGpsMap({ lat, lng, accuracyMeters = null, label = '', height = 180 }: MiniGpsMapProps) {
    const { t } = useI18n();
    const hasValidCoords =
        lat !== null &&
        lng !== null &&
        Number.isFinite(lat) &&
        Number.isFinite(lng) &&
        lat >= -90 &&
        lat <= 90 &&
        lng >= -180 &&
        lng <= 180;

    const { containerRef, mapRef, layerGroupRef } = useLeafletMap({
        enabled: hasValidCoords,
        center: [hasValidCoords ? (lat as number) : -6.732, hasValidCoords ? (lng as number) : 108.552],
        zoom: 15,
        scrollWheelZoom: false,
        attributionControl: false,
        showAttribution: false,
    });

    useEffect(() => {
        const map = mapRef.current;
        const layer = layerGroupRef.current;
        if (!map || !layer || !hasValidCoords) return;

        layer.clearLayers();
        const coords: [number, number] = [lat as number, lng as number];

        if (accuracyMeters && Number.isFinite(accuracyMeters) && accuracyMeters > 0) {
            L.circle(coords, {
                radius: Math.min(accuracyMeters, 1500),
                color: '#0284c7',
                fillColor: '#38bdf8',
                fillOpacity: 0.16,
                weight: 1.5,
            }).addTo(layer);
        }

        const marker = L.circleMarker(coords, {
            radius: 7,
            color: '#ffffff',
            weight: 2,
            fillColor: '#2563eb',
            fillOpacity: 0.95,
        }).addTo(layer);

        if (label) {
            marker.bindTooltip(label, { direction: 'top', offset: [0, -6] });
        }

        map.setView(coords, 15, { animate: false });
        window.setTimeout(() => {
            map.invalidateSize();
        }, 60);
    }, [hasValidCoords, lat, lng, accuracyMeters, label, mapRef, layerGroupRef]);

    if (!hasValidCoords) {
        return (
            <Box
                sx={{
                    height: 92,
                    borderRadius: 1.5,
                    border: 1,
                    borderStyle: 'dashed',
                    borderColor: 'divider',
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 0.5,
                    bgcolor: 'action.hover',
                    px: 2,
                    textAlign: 'center',
                }}
            >
                <PlaceOutlinedIcon fontSize="small" color="disabled" />
                <Typography variant="caption" color="text.secondary">
                    {t('inspectorExtra.noGps')}
                </Typography>
            </Box>
        );
    }

    return (
        <Box sx={{ borderRadius: 1.5, overflow: 'hidden', border: 1, borderColor: 'divider' }}>
            <Box ref={containerRef} sx={{ width: '100%', height }} />
            <Stack
                direction="row"
                alignItems="center"
                justifyContent="space-between"
                sx={{ px: 1, py: 0.5, bgcolor: 'background.default', borderTop: 1, borderColor: 'divider' }}
            >
                <Typography variant="caption" sx={{ fontFamily: MONO_FONT, fontSize: '0.7rem' }} color="text.secondary">
                    {(lat as number).toFixed(6)}, {(lng as number).toFixed(6)}
                    {accuracyMeters ? ` (±${Math.round(accuracyMeters)}m)` : ''}
                </Typography>
                <Button
                    size="small"
                    href={`https://www.google.com/maps?q=${lat},${lng}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    endIcon={<OpenInNewIcon sx={{ fontSize: '0.8rem !important' }} />}
                    sx={{ fontSize: '0.7rem', py: 0, minHeight: 22 }}
                >
                    Google Maps
                </Button>
            </Stack>
        </Box>
    );
}
