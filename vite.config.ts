import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// Served at root (/) on custom domain weather-friends.arizchang.com and locally.
const base = process.env.VITE_BASE_PATH ?? '/';

export default defineConfig({
  base,
  plugins: [react()],
});
