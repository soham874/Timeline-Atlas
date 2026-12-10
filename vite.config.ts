import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  // Relative asset URLs, so the build works from any sub-path (e.g. GitHub Pages /Timeline-Atlas/).
  base: './',
  worker: { format: 'es' },
  // MapLibre alone is ~1 MB minified; it is loaded once and cached.
  build: { chunkSizeWarningLimit: 1600 },
});
