import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { apiPlugin } from './server/api';

// `npm run dev`: editor local com API (servidor Vite).
// `npm run build:artifact`: página estática para a lateral do Claude (dist-artifact/).
export default defineConfig(({ mode }) => ({
  base: './',
  plugins: [react(), ...(mode === 'artifact' ? [] : [apiPlugin()])],
  build: {
    outDir: mode === 'artifact' ? 'dist-artifact' : 'dist',
    emptyOutDir: true,
    assetsInlineLimit: 0,
  },
  server: {
    host: true,
    port: 5173,
    watch: { ignored: ['**/.cache/**', '**/projects/*/media/**', '**/projects/*/renders/**', '**/projects/*/.tmp/**'] },
  },
}));
