import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  base: './',            // relative asset paths: works on any host or sub-folder
  plugins: [react()],
  build: {
    target: 'es2020',
    sourcemap: false,
    chunkSizeWarningLimit: 700,
    rollupOptions: {
      output: {
        manualChunks: {
          react: ['react', 'react-dom'],
          p2p: ['peerjs'],
          crypto: ['tweetnacl'],
        },
      },
    },
  },
});
