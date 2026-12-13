import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  build: {
    outDir: 'dist',
    assetsInlineLimit: 0,
  },
  server: {
    proxy: {
      '/ws': {
        target: 'http://127.0.0.1:8787',
        ws: true,
      },
      '/health': {
        target: 'http://127.0.0.1:8787',
      },
      '/api': {
        target: 'http://127.0.0.1:8787',
      },
    },
  },
  preview: {
    proxy: {
      '/ws': {
        target: 'http://127.0.0.1:8787',
        ws: true,
      },
      '/health': {
        target: 'http://127.0.0.1:8787',
      },
      '/api': {
        target: 'http://127.0.0.1:8787',
      },
    },
  },
});
