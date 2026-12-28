import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describeWeatherCode } from '../src/lib/weather';
import {
  computeBackdropPhaseSeconds,
  resolveWeatherBackdropVariant,
} from '../src/lib/weatherBackdrop';

const rootDir = resolve(import.meta.dir, '..');

describe('weather backdrop mapping and animation guardrails', () => {
  test('maps all WMO weather categories into distinct day/night ambient variants', () => {
    const clearDay = describeWeatherCode(0, true);
    expect(resolveWeatherBackdropVariant(clearDay.theme, clearDay.iconKey, 0)).toBe('clear-day');

    const clearNight = describeWeatherCode(1, false);
    expect(resolveWeatherBackdropVariant(clearNight.theme, clearNight.iconKey, 1)).toBe('clear-night');

    const partlyDay = describeWeatherCode(2, true);
    expect(resolveWeatherBackdropVariant(partlyDay.theme, partlyDay.iconKey, 2)).toBe(
      'partly-cloudy-day',
    );

    const partlyNight = describeWeatherCode(2, false);
    expect(resolveWeatherBackdropVariant(partlyNight.theme, partlyNight.iconKey, 2)).toBe(
      'partly-cloudy-night',
    );

    const overcastDay = describeWeatherCode(3, true);
    expect(resolveWeatherBackdropVariant(overcastDay.theme, overcastDay.iconKey, 3)).toBe(
      'overcast-day',
    );

    const fogDay = describeWeatherCode(45, true);
    expect(resolveWeatherBackdropVariant(fogDay.theme, fogDay.iconKey, 45)).toBe('fog-day');

    const fogNight = describeWeatherCode(48, false);
    expect(resolveWeatherBackdropVariant(fogNight.theme, fogNight.iconKey, 48)).toBe('fog-night');

    const drizzleDay = describeWeatherCode(53, true);
    expect(resolveWeatherBackdropVariant(drizzleDay.theme, drizzleDay.iconKey, 53)).toBe(
      'drizzle-day',
    );

    const rainDay = describeWeatherCode(61, true);
    expect(resolveWeatherBackdropVariant(rainDay.theme, rainDay.iconKey, 61)).toBe('rain-day');

    const heavyRainNight = describeWeatherCode(65, false);
    expect(resolveWeatherBackdropVariant(heavyRainNight.theme, heavyRainNight.iconKey, 65)).toBe(
      'heavy-rain-night',
    );

    const snowDay = describeWeatherCode(73, true);
    expect(resolveWeatherBackdropVariant(snowDay.theme, snowDay.iconKey, 73)).toBe('snow-day');

    const snowNight = describeWeatherCode(75, false);
    expect(resolveWeatherBackdropVariant(snowNight.theme, snowNight.iconKey, 75)).toBe(
      'snow-night',
    );

    const storm = describeWeatherCode(95, true);
    expect(resolveWeatherBackdropVariant(storm.theme, storm.iconKey, 95)).toBe('storm');

    expect(resolveWeatherBackdropVariant('unset', undefined, undefined)).toBe('none');
    expect(resolveWeatherBackdropVariant('clear-day', undefined, undefined)).toBe('none');
  });

  test('computes deterministic phase offsets in [0, 12) seconds per card seed', () => {
    const sf = computeBackdropPhaseSeconds('37.8,-122.4');
    const nyc = computeBackdropPhaseSeconds('40.7,-74.0');
    const tokyo = computeBackdropPhaseSeconds('35.7,139.7');

    expect(sf).toBe(computeBackdropPhaseSeconds('37.8,-122.4'));
    for (const phase of [sf, nyc, tokyo]) {
      expect(phase).toBeGreaterThanOrEqual(0);
      expect(phase).toBeLessThan(12);
    }
    expect(new Set([sf, nyc, tokyo]).size).toBe(3);
  });

  test('CSS pauses off-screen cards and disables ambient motion under prefers-reduced-motion', () => {
    const css = readFileSync(resolve(rootDir, 'src/index.css'), 'utf8');
    expect(css).toContain(".card-weather-fx[data-fx-paused='true']");
    expect(css).toContain('animation-play-state: paused !important;');
    expect(css).toContain('contain: layout paint;');
    expect(css).toMatch(/@media\s*\(prefers-reduced-motion:\s*reduce\)[\s\S]*?\.card-weather-fx[\s\S]*?animation:\s*none !important;/);
    expect(css).toMatch(/@media\s*\(prefers-reduced-motion:\s*reduce\)[\s\S]*?\.fx-lightning[\s\S]*?opacity:\s*0 !important;/);
  });

  test('rain streaks use rounded SVG rects so objectBoundingBox gradients always paint', () => {
    const src = readFileSync(resolve(rootDir, 'src/components/WeatherBackdrop.tsx'), 'utf8');
    expect(src).not.toMatch(/<line[\s\S]*?stroke=\{`url\(/);
    expect(src).toMatch(/<rect[\s\S]*?fill=\{`url\(#\$\{nearGradId\}\)`\}/);
    expect(src).toMatch(/<rect[\s\S]*?fill=\{`url\(#\$\{farGradId\}\)`\}/);
  });
});
