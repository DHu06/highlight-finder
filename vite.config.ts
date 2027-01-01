import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// Only the window needs building. Electron runs the rest of the TypeScript as it is.
export default defineConfig({
  root: 'src/app/ui',
  base: './',
  plugins: [react()],
  build: { outDir: '../../../dist', emptyOutDir: true },
});
