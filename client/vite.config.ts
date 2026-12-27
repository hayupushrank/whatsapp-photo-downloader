import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
    plugins: [react()],
    define: {
        __CLIENT_BUILD_TIME__: JSON.stringify(new Date().toISOString()),
    },
    server: {
        port: 5173,
        strictPort: true,
        proxy: {
            '/api': {
                target: 'http://127.0.0.1:3000',
                changeOrigin: true,
            },
        },
    },
    build: {
        outDir: 'dist',
        emptyOutDir: true,
        rollupOptions: {
            output: {
                manualChunks(id) {
                    if (!id.includes('node_modules')) return undefined;
                    if (id.includes('@mui/x-charts') || id.includes('d3-')) return 'mui-charts';
                    if (id.includes('leaflet')) return 'leaflet';
                    if (id.includes('@mui/icons-material')) return 'mui-icons';
                    if (id.includes('@mui') || id.includes('@emotion')) return 'mui';
                    if (id.includes('@tanstack')) return 'tanstack';
                    if (
                        id.includes('/react-dom/') ||
                        id.includes('/react/') ||
                        id.includes('\\react-dom\\') ||
                        id.includes('\\react\\') ||
                        id.includes('scheduler')
                    ) {
                        return 'react-vendor';
                    }
                    return undefined;
                },
            },
        },
    },
});
