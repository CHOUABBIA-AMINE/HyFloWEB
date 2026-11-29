import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv } from 'vite';

export default defineConfig(({ mode }) => {
  const { HYFLO_API_PROXY_TARGET } = loadEnv(mode, process.cwd(), 'HYFLO_API_');
  const proxy = { '/hyflo/api': HYFLO_API_PROXY_TARGET || 'http://localhost:8080' };
  return {
    plugins: [react()],
    server: { proxy },
    preview: { proxy },
  };
});
