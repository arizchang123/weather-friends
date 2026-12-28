import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test } from 'bun:test';
import { buildProductionCsp } from '../vite.config';

const rootDir = resolve(import.meta.dir, '..');

describe('app security header invariants', () => {
  test('index.html enforces no-referrer so invite code query params never leak', () => {
    const html = readFileSync(resolve(rootDir, 'index.html'), 'utf8');
    expect(html).toContain('<meta name="referrer" content="no-referrer" />');
  });

  test('buildProductionCsp restricts script-src, img-src, object-src, and allows required APIs', () => {
    const csp = buildProductionCsp({});
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("script-src 'self' https://apis.google.com");
    expect(csp).not.toMatch(/script-src[^;]*'unsafe-inline'/);
    expect(csp).toContain("img-src 'self' data: https://*.googleusercontent.com");
    expect(csp).toContain('https://api.open-meteo.com');
    expect(csp).toContain('https://api.bigdatacloud.net');
    expect(csp).toContain('https://nominatim.openstreetmap.org');
    expect(csp).toContain('https://weather-feedback.arizchang.com');
    expect(csp).toContain('frame-src https://*.firebaseapp.com https://accounts.google.com');
    expect(csp).toContain('upgrade-insecure-requests');
  });

  test('buildProductionCsp includes custom HTTPS feedback endpoint and auth domain when set', () => {
    const csp = buildProductionCsp({
      VITE_FEEDBACK_ENDPOINT: 'https://custom-feedback.example.com/feedback',
      VITE_FIREBASE_AUTH_DOMAIN: 'auth.example.com',
    });
    expect(csp).toContain('https://custom-feedback.example.com');
    expect(csp).toContain('https://auth.example.com');
  });
});
