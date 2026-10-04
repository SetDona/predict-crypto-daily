/// <reference types="vitest/config" />
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { testnetPlugin } from './server/testnet.ts';

// In dev, requests to /binance are proxied to Binance's public market-data host,
// so the browser never hits CORS or mixed-origin issues while developing.
export default defineConfig(({ mode }) => ({
  // '' loads every variable from .env.local into this Node process only. Nothing without the VITE_ prefix
  // reaches the browser, so the testnet secret stays on the dev server.
  plugins: [react(), testnetPlugin(loadEnv(mode, process.cwd(), ''))],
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
}));
