/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// In dev, requests to /binance are proxied to Binance's public market-data host,
// so the browser never hits CORS or mixed-origin issues while developing.
export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      '/binance': {
        target: 'https://data-api.binance.vision',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/binance/, ''),
      },
    },
  },
  test: {
    environment: 'node',
  },
});
