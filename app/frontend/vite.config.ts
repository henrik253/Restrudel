import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      // same-origin /ws in dev and prod: Vite proxies to the backend here,
      // Caddy does the same in production
      '/ws': { target: 'ws://localhost:8787', ws: true },
    },
  },
  // `vite preview` serves the built files, which is what the browser tests in
  // test/browser use for anything a reload would spoil: the dev client reloads
  // the page by itself when its own socket dies. Caddy proxies both in
  // production, so this mirrors the live site.
  preview: {
    proxy: {
      '/ws': { target: 'ws://localhost:8787', ws: true },
      '/api': { target: 'http://localhost:8787' },
    },
  },
  optimizeDeps: {
    // big web component (CodeMirror + superdough); pre-bundling mangles it
    exclude: ['@strudel/repl'],
  },
});
