import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  root: path.join(rootDir, 'web'),
  plugins: [vue()],
  base: '/',
  build: {
    outDir: path.join(rootDir, 'web', 'dist'),
    emptyOutDir: false,
    chunkSizeWarningLimit: 600,
  },
  server: {
    host: '0.0.0.0',
    port: 5173,
    proxy: {
      '/api': {
        target: 'https://localhost:3010',
        changeOrigin: true,
        secure: false,
      },
    },
  },
});
