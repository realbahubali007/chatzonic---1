// Builds ONE self-contained HTML file (offline/ChatZonic.html) that also works when double-clicked.
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
export default defineConfig({
  base: './',
  plugins: [react()],
  build: {
    outDir: 'offline-build', emptyOutDir: true, target: 'es2020', cssCodeSplit: false, assetsInlineLimit: 100000000, modulePreload: false,
    rollupOptions: { output: { inlineDynamicImports: true } },
  },
});
