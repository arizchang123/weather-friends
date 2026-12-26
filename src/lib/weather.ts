import type { TempUnit, WeatherIconKey, WeatherSnapshot, WeatherTheme } from '../types';
import { cellKeyFor, roundCoord } from './geo';

export const WEATHER_CACHE_TTL_MS = 20 * 60 * 1000; // 20 minutes
const MAX_STALE_AGE_MS = 6 * 60 * 60 * 1000; // prune after 6 hours
const CACHE_STORAGE_KEY = 'weather_friends_cache_v1';
const BATCH_CHUNK_SIZE = 40;

const memoryCache = new Map<string, WeatherSnapshot>();
let hydratedFromStorage = false;

function hydrateCache(): void {
  if (hydratedFromStorage) return;
  hydratedFromStorage = true;
  try {
    const raw = window.localStorage.getItem(CACHE_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as Record<string, WeatherSnapshot>;
    const now = Date.now();
    for (const [key, entry] of Object.entries(parsed)) {
      if (
        entry &&
        typeof entry.tempC === 'number' &&
        typeof entry.fetchedAt === 'number' &&
        now - entry.fetchedAt < MAX_STALE_AGE_MS
      ) {
        memoryCache.set(key, entry);
      }
    }
  } catch {
    // Ignore storage parse or private-mode errors.
  }
}

function persistCache(): void {
  try {
    const now = Date.now();
    const out: Record<string, WeatherSnapshot> = {};
    for (const [key, entry] of memoryCache.entries()) {
      if (now - entry.fetchedAt < MAX_STALE_AGE_MS) {
        out[key] = entry;
      }
    }
    window.localStorage.setItem(CACHE_STORAGE_KEY, JSON.stringify(out));
  } catch {
    // Ignore quota or private-mode errors.
  }
}

export function getAllCachedWeatherSnapshots(): Record<string, WeatherSnapshot> {
  hydrateCache();
  const snapshots: Record<string, WeatherSnapshot> = {};
  const now = Date.now();
  for (const [key, entry] of memoryCache.entries()) {
    if (now - entry.fetchedAt < MAX_STALE_AGE_MS) {
      snapshots[key] = entry;
    }
  }
  return snapshots;
}

interface OpenMeteoForecastItem {
  timezone?: string;
  utc_offset_seconds?: number;
  current?: {
    temperature_2m: number;
    apparent_temperature: number;
    weather_code: number;
    is_day: number;
  };
  daily?: {
    temperature_2m_max?: number[];
    temperature_2m_min?: number[];
    sunrise?: string[];
    sunset?: string[];
  };
}

export interface BatchedWeatherResult {
  snapshots: Record<string, WeatherSnapshot>;
  uniqueCells: number;
  cacheHits: number;
  fetchedCells: number;
  usedStaleFallback: boolean;
  hadFetchError: boolean;
}

/**
 * Deduplicates friends sharing the same rounded 0.1-degree coordinate cell,
 * serves fresh results from a 20-minute local cache (unless forceRefresh is set),
 * and fetches any missing or stale cells in a single batched Open-Meteo request.
 */
export async function fetchBatchedWeather(
  locations: Array<{ lat: number; lon: number }>,
  options?: { forceRefresh?: boolean; signal?: AbortSignal },
): Promise<BatchedWeatherResult> {
  hydrateCache();

  const uniqueMap = new Map<string, { lat: number; lon: number }>();
  for (const loc of locations) {
    const lat = roundCoord(loc.lat);
    const lon = roundCoord(loc.lon);
    const key = cellKeyFor(lat, lon);
    if (!uniqueMap.has(key)) {
      uniqueMap.set(key, { lat, lon });
    }
  }

  const snapshots: Record<string, WeatherSnapshot> = {};
  const toFetch: Array<{ key: string; lat: number; lon: number }> = [];
  const now = Date.now();
  let cacheHits = 0;

  for (const [key, coord] of uniqueMap.entries()) {
    const cached = memoryCache.get(key);
    const isFresh = cached && now - cached.fetchedAt < WEATHER_CACHE_TTL_MS;
    if (cached && isFresh && !options?.forceRefresh) {
      snapshots[key] = cached;
      cacheHits += 1;
    } else {
      toFetch.push({ key, lat: coord.lat, lon: coord.lon });
    }
  }

  let fetchedCells = 0;
  let usedStaleFallback = false;
  let hadFetchError = false;

  for (let i = 0; i < toFetch.length; i += BATCH_CHUNK_SIZE) {
    const chunk = toFetch.slice(i, i + BATCH_CHUNK_SIZE);
    const url = new URL('https://api.open-meteo.com/v1/forecast');
    url.searchParams.set('latitude', chunk.map((c) => c.lat.toFixed(1)).join(','));
    url.searchParams.set('longitude', chunk.map((c) => c.lon.toFixed(1)).join(','));
    url.searchParams.set('current', 'temperature_2m,apparent_temperature,weather_code,is_day');
    url.searchParams.set('daily', 'temperature_2m_max,temperature_2m_min,sunrise,sunset');
    url.searchParams.set('timezone', 'auto');
    url.searchParams.set('forecast_days', '1');
    url.searchParams.set('temperature_unit', 'celsius');

    try {
      const res = await fetch(url.toString(), { signal: options?.signal });
      if (!res.ok) {
        throw new Error(`Open-Meteo HTTP ${res.status}`);
      }
      const raw = (await res.json()) as OpenMeteoForecastItem | OpenMeteoForecastItem[];
      const items = Array.isArray(raw) ? raw : [raw];
      const fetchedAt = Date.now();

      chunk.forEach((cell, idx) => {
        const item = items[idx];
        if (!item?.current) return;
        const snapshot: WeatherSnapshot = {
          cellKey: cell.key,
          tempC: item.current.temperature_2m,
          apparentTempC: item.current.apparent_temperature,
          highC: item.daily?.temperature_2m_max?.[0] ?? item.current.temperature_2m,
          lowC: item.daily?.temperature_2m_min?.[0] ?? item.current.temperature_2m,
          weatherCode: item.current.weather_code,
          isDay: item.current.is_day === 1,
          timezone: item.timezone || 'UTC',
          utcOffsetSeconds: item.utc_offset_seconds ?? 0,
          sunriseIso: item.daily?.sunrise?.[0] ?? '',
          sunsetIso: item.daily?.sunset?.[0] ?? '',
          fetchedAt,
        };
        memoryCache.set(cell.key, snapshot);
        snapshots[cell.key] = snapshot;
        fetchedCells += 1;
      });
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') {
        throw error;
      }
      hadFetchError = true;
      // Graceful stale fallback if offline or rate-limited.
      for (const cell of chunk) {
        const stale = memoryCache.get(cell.key);
        if (stale) {
          snapshots[cell.key] = stale;
          usedStaleFallback = true;
        }
      }
    }
  }

  if (fetchedCells > 0) {
    persistCache();
  }

  return {
    snapshots,
    uniqueCells: uniqueMap.size,
    cacheHits,
    fetchedCells,
    usedStaleFallback,
    hadFetchError,
  };
}

export function convertTemp(tempC: number, unit: TempUnit): number {
  return unit === 'F' ? Math.round((tempC * 9) / 5 + 32) : Math.round(tempC);
}

export interface WeatherPresentation {
  label: string;
  theme: WeatherTheme;
  iconKey: WeatherIconKey;
}

export function describeWeatherCode(code: number, isDay: boolean): WeatherPresentation {
  if (code === 0) {
    return {
      label: isDay ? 'Clear' : 'Clear',
      theme: isDay ? 'clear-day' : 'clear-night',
      iconKey: isDay ? 'sun' : 'moon',
    };
  }
  if (code === 1) {
    return {
      label: 'Mostly Clear',
      theme: isDay ? 'clear-day' : 'clear-night',
      iconKey: isDay ? 'sun' : 'moon',
    };
  }
  if (code === 2) {
    return {
      label: 'Partly Cloudy',
      theme: isDay ? 'partly-cloudy-day' : 'partly-cloudy-night',
      iconKey: isDay ? 'cloud-sun' : 'cloud-moon',
    };
  }
  if (code === 3) {
    return {
      label: 'Overcast',
      theme: isDay ? 'overcast-day' : 'overcast-night',
      iconKey: 'cloud',
    };
  }
  if (code === 45 || code === 48) {
    return {
      label: 'Fog',
      theme: isDay ? 'overcast-day' : 'overcast-night',
      iconKey: 'fog',
    };
  }
  if (code >= 51 && code <= 57) {
    return {
      label: 'Drizzle',
      theme: isDay ? 'rain-day' : 'rain-night',
      iconKey: 'drizzle',
    };
  }
  if ((code >= 61 && code <= 67) || (code >= 80 && code <= 82)) {
    return {
      label: code === 65 || code === 82 ? 'Heavy Rain' : 'Rain',
      theme: isDay ? 'rain-day' : 'rain-night',
      iconKey: 'rain',
    };
  }
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) {
    return {
      label: 'Snow',
      theme: isDay ? 'snow-day' : 'snow-night',
      iconKey: 'snow',
    };
  }
  if (code >= 95 && code <= 99) {
    return {
      label: 'Thunderstorm',
      theme: 'storm',
      iconKey: 'storm',
    };
  }
  return {
    label: 'Cloudy',
    theme: isDay ? 'partly-cloudy-day' : 'partly-cloudy-night',
    iconKey: 'cloud',
  };
}
