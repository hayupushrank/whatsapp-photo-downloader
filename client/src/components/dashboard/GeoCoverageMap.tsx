import { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { Box, Chip, Paper, Stack, Typography, useTheme } from '@mui/material';
import PlaceOutlinedIcon from '@mui/icons-material/PlaceOutlined';
import { getBatchPhotoUrl, getValidatedPhotoUrl } from '../../api';
import type { MapCluster } from '../../types';

interface GeoCoverageMapProps {
    clusters: MapCluster[];
    onInspectFolder: (searchTerm: string) => void;
}

function escapeHtml(raw: string): string {
    return String(raw || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

const DEFAULT_CENTER: [number, number] = [-6.732, 108.552]; // Cirebon / West Java fallback
const LIGHT_TILES = 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';
const DARK_TILES = 'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png';

export function GeoCoverageMap({ clusters, onInspectFolder }: GeoCoverageMapProps) {
    const theme = useTheme();
    const isDark = theme.palette.mode === 'dark';

    const containerRef = useRef<HTMLDivElement | null>(null);
    const mapRef = useRef<L.Map | null>(null);
    const tileLayerRef = useRef<L.TileLayer | null>(null);
    const markersLayerRef = useRef<L.LayerGroup | null>(null);
    const inspectCallbackRef = useRef(onInspectFolder);
    inspectCallbackRef.current = onInspectFolder;

    // Initialize Leaflet map once
    useEffect(() => {
        if (!containerRef.current || mapRef.current) return;

        const map = L.map(containerRef.current, {
            center: DEFAULT_CENTER,
            zoom: 10,
            scrollWheelZoom: true,
        });

        const layerGroup = L.layerGroup().addTo(map);
        mapRef.current = map;
        markersLayerRef.current = layerGroup;

        // Delegate popup "Inspect Folder" clicks safely
        const containerEl = containerRef.current;
        const handlePopupClick = (ev: MouseEvent) => {
            const target = ev.target as HTMLElement | null;
            const btn = target?.closest('[data-inspect-folder]') as HTMLElement | null;
            if (btn) {
                const folder = btn.getAttribute('data-inspect-folder') || '';
                if (folder) inspectCallbackRef.current(folder);
            }
        };
        containerEl.addEventListener('click', handlePopupClick);

        return () => {
            containerEl.removeEventListener('click', handlePopupClick);
            map.remove();
            mapRef.current = null;
            tileLayerRef.current = null;
            markersLayerRef.current = null;
        };
    }, []);

    // Switch map tiles automatically when Light/Dark theme toggles
    useEffect(() => {
        const map = mapRef.current;
        if (!map) return;

        if (tileLayerRef.current) {
            map.removeLayer(tileLayerRef.current);
        }

        const nextTiles = L.tileLayer(isDark ? DARK_TILES : LIGHT_TILES, {
            maxZoom: 19,
            attribution: isDark
                ? '&copy; OpenStreetMap contributors &copy; CARTO'
                : '&copy; OpenStreetMap contributors',
        });
        nextTiles.addTo(map);
        tileLayerRef.current = nextTiles;
    }, [isDark]);

    // Render grouped photo-count badge markers & rich thumbnail popups
    useEffect(() => {
        const map = mapRef.current;
        const group = markersLayerRef.current;
        if (!map || !group) return;

        group.clearLayers();
        if (clusters.length === 0) {
            map.setView(DEFAULT_CENTER, 10);
            return;
        }

        const bounds: Array<[number, number]> = [];

        for (const c of clusters) {
            bounds.push([c.lat, c.lng]);
            const isReview = c.status === 'needs_review';
            const size = Math.min(48, Math.max(30, 26 + Math.round(Math.log2(c.photoCount + 1) * 5)));
            const bgColor = isReview ? '#ed6c02' : '#1976d2';

            const icon = L.divIcon({
                className: 'wa-map-cluster-badge',
                html: `<div style="
                    width:${size}px;
                    height:${size}px;
                    border-radius:999px;
                    background:${bgColor};
                    color:#fff;
                    border:2.5px solid #fff;
                    box-shadow:0 2px 8px rgba(0,0,0,0.35);
                    display:flex;
                    align-items:center;
                    justify-content:center;
                    font-weight:700;
                    font-size:${size > 38 ? 13 : 11}px;
                    font-family:system-ui,-apple-system,sans-serif;
                ">${c.photoCount}</div>`,
                iconSize: [size, size],
                iconAnchor: [size / 2, size / 2],
            });

            const thumbsHtml = c.samplePhotos
                .map((p) => {
                    const url = p.validatedFolder
                        ? getValidatedPhotoUrl(p.validatedFolder, p.validatedFilename || p.filename)
                        : getBatchPhotoUrl(p.batchId, p.filename);
                    return `<img src="${escapeHtml(url)}" alt="${escapeHtml(p.filename)}" style="width:54px;height:54px;object-fit:cover;border-radius:6px;border:1px solid rgba(0,0,0,0.12);" loading="lazy" />`;
                })
                .join('');

            const title = c.folderName || `${c.lat.toFixed(4)}, ${c.lng.toFixed(4)}`;
            const locationSub = [c.village, c.district ? `Kec. ${c.district}` : '', c.regency]
                .filter(Boolean)
                .join(', ');
            const mapsUrl = `https://www.google.com/maps?q=${c.lat},${c.lng}`;
            const inspectKey = c.folderName || c.village || c.district;

            const popupHtml = `
                <div style="min-width:225px;max-width:270px;font-family:system-ui,-apple-system,sans-serif;">
                    <div style="font-weight:700;font-size:13px;word-break:break-word;margin-bottom:2px;">${escapeHtml(title)}</div>
                    ${locationSub ? `<div style="font-size:11.5px;color:#555;margin-bottom:4px;">${escapeHtml(locationSub)}</div>` : ''}
                    <div style="font-size:11px;color:#666;margin-bottom:8px;">
                        <strong>${c.photoCount}</strong> photo(s) · ${c.lat.toFixed(5)}, ${c.lng.toFixed(5)}
                    </div>
                    ${thumbsHtml ? `<div style="display:flex;gap:5px;flex-wrap:wrap;margin-bottom:10px;">${thumbsHtml}</div>` : ''}
                    <div style="display:flex;gap:8px;align-items:center;justify-content:space-between;">
                        <a href="${mapsUrl}" target="_blank" rel="noopener noreferrer" style="font-size:11.5px;color:#1976d2;text-decoration:none;font-weight:600;">Google Maps ↗</a>
                        ${
                            inspectKey
                                ? `<button type="button" data-inspect-folder="${escapeHtml(inspectKey)}" style="
                                    background:#1976d2;color:#fff;border:none;border-radius:6px;
                                    padding:5px 10px;font-size:11.5px;font-weight:600;cursor:pointer;
                                  ">Inspect Folder</button>`
                                : ''
                        }
                    </div>
                </div>
            `;

            const marker = L.marker([c.lat, c.lng], { icon }).bindPopup(popupHtml, { maxWidth: 290 });
            marker.addTo(group);
        }

        if (bounds.length === 1) {
            map.setView(bounds[0], 14);
        } else {
            map.fitBounds(bounds, { padding: [36, 36], maxZoom: 15 });
        }
    }, [clusters]);

    return (
        <Paper sx={{ p: 2.25, height: '100%', display: 'flex', flexDirection: 'column' }}>
            <Stack
                direction={{ xs: 'column', sm: 'row' }}
                justifyContent="space-between"
                alignItems={{ xs: 'flex-start', sm: 'center' }}
                spacing={1}
                sx={{ mb: 1.5 }}
            >
                <Box>
                    <Typography variant="subtitle1" fontWeight={700}>
                        Interactive GPS Coverage Map
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                        Grouped by validated location &middot; Click any photo-count pin for thumbnails &amp; drill-down
                    </Typography>
                </Box>
                <Chip
                    size="small"
                    icon={<PlaceOutlinedIcon fontSize="small" />}
                    label={`${clusters.length} mapped location(s)`}
                    color={clusters.length > 0 ? 'primary' : 'default'}
                    variant="outlined"
                />
            </Stack>

            <Box
                sx={{
                    position: 'relative',
                    width: '100%',
                    height: 360,
                    borderRadius: 2,
                    overflow: 'hidden',
                    border: 1,
                    borderColor: 'divider',
                }}
            >
                <Box ref={containerRef} sx={{ width: '100%', height: '100%' }} />
                {clusters.length === 0 && (
                    <Box
                        sx={{
                            position: 'absolute',
                            inset: 0,
                            display: 'grid',
                            placeItems: 'center',
                            bgcolor: isDark ? 'rgba(15, 23, 42, 0.72)' : 'rgba(255, 255, 255, 0.78)',
                            zIndex: 500,
                            pointerEvents: 'none',
                            p: 2,
                        }}
                    >
                        <Typography variant="body2" color="text.secondary" align="center">
                            No GPS-validated photos yet. Run <strong>Validate Pending</strong> to plot locations on the map.
                        </Typography>
                    </Box>
                )}
            </Box>
        </Paper>
    );
}
