import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  // Relative URLs: the export works at a gateway subpath as well as at a domain root.
  base: './',
  plugins: [react()],
  build: { target: 'es2022', sourcemap: false, modulePreload: false, assetsInlineLimit: 0 },
});
