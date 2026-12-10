import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  worker: { format: 'es' },
  // MapLibre alone is ~1 MB minified; it is loaded once and cached.
  build: { chunkSizeWarningLimit: 1600 },
});
