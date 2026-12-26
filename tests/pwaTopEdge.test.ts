import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const rootDir = resolve(import.meta.dir, '..');

describe('iOS standalone PWA top-edge invariants', () => {
  test('index.html uses default status bar style, viewport-fit=cover, and first-paint header', () => {
    const html = readFileSync(resolve(rootDir, 'index.html'), 'utf8');

    expect(html).toContain('viewport-fit=cover');
    expect(html).toContain(
      '<meta name="apple-mobile-web-app-status-bar-style" content="default" />',
    );
    expect(html).not.toContain('black-translucent');
    expect(html).toContain('<meta name="theme-color" content="#0a0d12" media="(prefers-color-scheme: dark)" />');
    expect(html).toContain('<meta name="theme-color" content="#f5f5f3" media="(prefers-color-scheme: light)" />');
    expect(html).toContain('<div id="root"><header class="app-header" aria-hidden="true"></header></div>');
  });

  test('app header is full-width, sticky at top: 0, opaque, and free of backdrop-filter', () => {
    const css = readFileSync(resolve(rootDir, 'src/index.css'), 'utf8');

    const darkHeaderToken = css.match(/--bg-header:\s*([^;]+);/);
    expect(darkHeaderToken?.[1]?.trim()).toBe('#0a0d12');

    const lightBlock = css.match(/@media \(prefers-color-scheme: light\)\s*\{[\s\S]*?\n\}/);
    expect(lightBlock?.[0]).toContain('--bg-header: #f5f5f3;');

    const headerRule = css.match(/\.app-header\s*\{([\s\S]*?)\}/);
    expect(headerRule).not.toBeNull();
    const headerBody = headerRule?.[1] ?? '';

    expect(headerBody).toMatch(/position:\s*(sticky|fixed);/);
    expect(headerBody).toMatch(/top:\s*0;/);
    expect(headerBody).toMatch(/width:\s*100%;/);
    expect(headerBody).toMatch(/background-color:\s*var\(--bg-header\);/);
    expect(headerBody).toContain('padding-top: var(--safe-top);');
    expect(headerBody).not.toContain('backdrop-filter');
  });

  test('manifest aligns dark theme colors with --bg', () => {
    const manifest = JSON.parse(
      readFileSync(resolve(rootDir, 'public/manifest.webmanifest'), 'utf8'),
    ) as { background_color?: string; theme_color?: string };

    expect(manifest.background_color).toBe('#0a0d12');
    expect(manifest.theme_color).toBe('#0a0d12');
  });
});
