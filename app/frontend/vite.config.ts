import { fileURLToPath } from 'node:url';

import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  plugins: [react()],
  build: {
    rollupOptions: {
      // two pages: the app, and the test page for the new look (src/sketch/, plain JS)
      input: { main: here('index.html'), sketch: here('sketch.html') },
    },
  },
  server: {
    proxy: {
      // same-origin /ws in dev and prod: Vite proxies to the backend here,
      // Caddy does the same in production
      '/ws': { target: 'ws://localhost:8787', ws: true },
    },
  },
  optimizeDeps: {
    // big web component (CodeMirror + superdough); pre-bundling mangles it
    exclude: ['@strudel/repl'],
  },
});
