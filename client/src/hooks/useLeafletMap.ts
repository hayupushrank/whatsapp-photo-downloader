import { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { useTheme } from '@mui/material';

export const LIGHT_MAP_TILES = 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';
export const DARK_MAP_TILES = 'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png';

interface UseLeafletMapOptions {
    enabled?: boolean;
    center: [number, number];
    zoom: number;
    scrollWheelZoom?: boolean;
    attributionControl?: boolean;
    showAttribution?: boolean;
}

/**
 * Shared Leaflet map lifecycle hook managing map creation, `L.layerGroup()`,
 * adaptive Light/Dark tile hot-swapping, and clean unmount teardown.
 */
export function useLeafletMap({
    enabled = true,
    center,
    zoom,
    scrollWheelZoom = true,
    attributionControl = true,
    showAttribution = true,
}: UseLeafletMapOptions) {
    const theme = useTheme();
    const isDark = theme.palette.mode === 'dark';

    const containerRef = useRef<HTMLDivElement | null>(null);
    const mapRef = useRef<L.Map | null>(null);
    const tileLayerRef = useRef<L.TileLayer | null>(null);
    const layerGroupRef = useRef<L.LayerGroup | null>(null);
    const initialCenterRef = useRef(center);
    const initialZoomRef = useRef(zoom);

    useEffect(() => {
        if (!enabled || !containerRef.current || mapRef.current) return;

        const map = L.map(containerRef.current, {
            center: initialCenterRef.current,
            zoom: initialZoomRef.current,
            zoomControl: true,
            attributionControl,
            scrollWheelZoom,
        });

        const layerGroup = L.layerGroup().addTo(map);
        mapRef.current = map;
        layerGroupRef.current = layerGroup;

        return () => {
            map.remove();
            mapRef.current = null;
            tileLayerRef.current = null;
            layerGroupRef.current = null;
        };
    }, [enabled, attributionControl, scrollWheelZoom]);

    useEffect(() => {
        const map = mapRef.current;
        if (!map || !enabled) return;

        if (tileLayerRef.current) {
            map.removeLayer(tileLayerRef.current);
        }

        const nextTiles = L.tileLayer(isDark ? DARK_MAP_TILES : LIGHT_MAP_TILES, {
            maxZoom: 19,
            ...(showAttribution
                ? {
                      attribution: isDark
                          ? '&copy; OpenStreetMap contributors &copy; CARTO'
                          : '&copy; OpenStreetMap contributors',
                  }
                : {}),
        });
        nextTiles.addTo(map);
        tileLayerRef.current = nextTiles;
    }, [isDark, enabled, showAttribution]);

    return {
        containerRef,
        mapRef,
        layerGroupRef,
        isDark,
    };
}
