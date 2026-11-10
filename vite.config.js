import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const API_SERVER = 'http://127.0.0.1:4317';

export default defineConfig({
  root: 'web',
  plugins: [react()],
  server: {
    host: '127.0.0.1',
    proxy: {
      '/api': API_SERVER,
      '/ws': { target: API_SERVER, ws: true },
    },
  },
});
