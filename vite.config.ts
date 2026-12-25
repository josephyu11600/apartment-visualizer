import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  // Relative, so the same build works under /apartment-visualizer/ and at the root of a custom domain.
  base: './',
  plugins: [react()],
  server: { port: 5188, strictPort: true },
  build: { chunkSizeWarningLimit: 2500 },
  test: { environment: 'node', include: ['tests/**/*.test.ts'] },
});
