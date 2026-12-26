import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// Supports root hosting (local dev / Firebase Hosting) and GitHub Pages subpath builds.
const base =
  process.env.VITE_BASE_PATH ??
  (process.env.GITHUB_ACTIONS === 'true' ? '/weather-friends/' : '/');

export default defineConfig({
  base,
  plugins: [react()],
});
