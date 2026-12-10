import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { apiPlugin } from './server/api';

export default defineConfig({
  plugins: [react(), apiPlugin()],
  server: {
    host: true,
    port: 5173,
    watch: { ignored: ['**/projects/*/media/**', '**/projects/*/renders/**', '**/projects/*/.tmp/**'] },
  },
});
