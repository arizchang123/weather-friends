import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

// Served at root (/) on custom domain weather.arizchang.com and locally.
const base = process.env.VITE_BASE_PATH ?? '/';

function resolveOrigin(rawUrl?: string): string {
  if (!rawUrl) return '';
  try {
    const parsed = new URL(rawUrl.trim());
    return parsed.protocol === 'https:' ? parsed.origin : '';
  } catch {
    return '';
  }
}

export function buildProductionCsp(env: Record<string, string | undefined> = process.env): string {
  const feedbackOrigin = resolveOrigin(env.VITE_FEEDBACK_ENDPOINT);
  const authDomain = (env.VITE_FIREBASE_AUTH_DOMAIN || '').trim();
  const customAuthOrigin =
    authDomain && /^[a-zA-Z0-9.-]+$/.test(authDomain) ? `https://${authDomain}` : '';

  const connectSources = new Set([
    "'self'",
    'https://*.googleapis.com',
    'https://*.firebaseio.com',
    'https://*.firebaseapp.com',
    'https://api.open-meteo.com',
    'https://api.bigdatacloud.net',
    'https://nominatim.openstreetmap.org',
    'https://weather-feedback.arizchang.com',
  ]);
  if (feedbackOrigin) connectSources.add(feedbackOrigin);
  if (customAuthOrigin) connectSources.add(customAuthOrigin);

  const frameSources = new Set(['https://*.firebaseapp.com', 'https://accounts.google.com']);
  if (customAuthOrigin) frameSources.add(customAuthOrigin);

  return [
    "default-src 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    "form-action 'self'",
    "script-src 'self' https://apis.google.com",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com",
    "img-src 'self' data: https://*.googleusercontent.com",
    `connect-src ${Array.from(connectSources).join(' ')}`,
    `frame-src ${Array.from(frameSources).join(' ')}`,
    "worker-src 'self'",
    "manifest-src 'self'",
    'upgrade-insecure-requests',
  ].join('; ');
}

function productionCspPlugin(): Plugin {
  return {
    name: 'weather-friends-production-csp',
    apply: 'build',
    transformIndexHtml(html) {
      const cspMeta = `<meta http-equiv="Content-Security-Policy" content="${buildProductionCsp()}" />`;
      if (html.includes('<meta charset="UTF-8" />')) {
        return html.replace('<meta charset="UTF-8" />', `<meta charset="UTF-8" />\n    ${cspMeta}`);
      }
      return html.replace('<head>', `<head>\n    ${cspMeta}`);
    },
  };
}

export default defineConfig({
  base,
  plugins: [react(), productionCspPlugin()],
});
