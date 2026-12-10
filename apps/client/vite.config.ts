import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const serverTarget = process.env.CHATAO_SERVER_URL ?? 'http://127.0.0.1:8787';

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    host: '127.0.0.1',
    port: Number(process.env.PORT ?? 5173),
    proxy: {
      '/api': {
        target: serverTarget,
        changeOrigin: true,
      },
      '/ws': {
        target: serverTarget,
        ws: true,
        changeOrigin: true,
      },
    },
  },
});
