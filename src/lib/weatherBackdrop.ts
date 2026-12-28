import type { WeatherIconKey, WeatherTheme } from '../types';

export type WeatherBackdropVariant =
  | 'none'
  | 'clear-day'
  | 'clear-night'
  | 'partly-cloudy-day'
  | 'partly-cloudy-night'
  | 'overcast-day'
  | 'overcast-night'
  | 'fog-day'
  | 'fog-night'
  | 'drizzle-day'
  | 'drizzle-night'
  | 'rain-day'
  | 'rain-night'
  | 'heavy-rain-day'
  | 'heavy-rain-night'
  | 'snow-day'
  | 'snow-night'
  | 'storm';

const HEAVY_RAIN_WMO_CODES = new Set([65, 67, 82]);

export function resolveWeatherBackdropVariant(
  theme: WeatherTheme | 'unset',
  iconKey?: WeatherIconKey,
  weatherCode?: number,
): WeatherBackdropVariant {
  if (theme === 'unset' || !iconKey) {
    return 'none';
  }

  const isNight = theme.endsWith('-night');

  if (theme === 'storm' || iconKey === 'storm') {
    return 'storm';
  }

  if (iconKey === 'fog') {
    return isNight ? 'fog-night' : 'fog-day';
  }

  if (iconKey === 'drizzle') {
    return isNight ? 'drizzle-night' : 'drizzle-day';
  }

  if (iconKey === 'rain') {
    const isHeavy = typeof weatherCode === 'number' && HEAVY_RAIN_WMO_CODES.has(weatherCode);
    if (isHeavy) {
      return isNight ? 'heavy-rain-night' : 'heavy-rain-day';
    }
    return isNight ? 'rain-night' : 'rain-day';
  }

  switch (theme) {
    case 'clear-day':
    case 'clear-night':
    case 'partly-cloudy-day':
    case 'partly-cloudy-night':
    case 'overcast-day':
    case 'overcast-night':
    case 'snow-day':
    case 'snow-night':
      return theme;
    case 'rain-day':
      return 'rain-day';
    case 'rain-night':
      return 'rain-night';
    default:
      return 'none';
  }
}

/**
 * Computes a deterministic phase offset in seconds [0, 12) so cards with the same
 * weather condition never pulse or drop in robotic unison.
 */
export function computeBackdropPhaseSeconds(seed: string): number {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const normalized = (hash >>> 0) / 0xffffffff;
  return Math.round(normalized * 1200) / 100;
}
