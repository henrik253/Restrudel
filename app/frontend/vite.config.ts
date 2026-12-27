import { fileURLToPath } from 'node:url';

import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  plugins: [react()],
  resolve: {
    // On a machine without a Restrudel server the start page brings its own small
    // listener: scripts/try-the-new-frontend.sh sets ALONE.
    alias: process.env.ALONE ? [{ find: './with-server.ts', replacement: here('src/sketch/alone.js') }] : [],
  },
  build: {
    // A small file becomes part of the code that asks for it. The one that takes the sound of the microphone
    // (src/sketch/tape.js) runs in a thread of its own, so it stays a file
    assetsInlineLimit: (file) => (file.endsWith('tape.js') ? false : undefined),
    rollupOptions: {
      // two pages: the start page (src/sketch/, plain JS), and the earlier one (src/App.tsx, React)
      input: { main: here('index.html'), classic: here('classic.html') },
    },
  },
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
      '/healthz': { target: 'http://localhost:8787' },
    },
  },
  optimizeDeps: {
    // big web component (CodeMirror + superdough); pre-bundling mangles it
    exclude: ['@strudel/repl'],
  },
});
