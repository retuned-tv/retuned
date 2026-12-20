import { defineConfig } from 'vite';
const HUB = process.env.RETUNED_HUB || 'http://192.168.1.10:4600';
export default defineConfig({
    base: '/',
    build: { outDir: 'dist', target: 'es2020', assetsInlineLimit: 0, chunkSizeWarningLimit: 900 },
    server: {
        proxy: {
            '/api': HUB, '/livetv': HUB, '/go2rtc': HUB,
            '/ws': { target: HUB.replace('http', 'ws'), ws: true },
        },
    },
});
