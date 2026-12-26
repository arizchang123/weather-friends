import type { CitySuggestion, CoarseLocation } from '../types';

const US_STATE_ABBR: Record<string, string> = {
  Alabama: 'AL',
  Alaska: 'AK',
  Arizona: 'AZ',
  Arkansas: 'AR',
  California: 'CA',
  Colorado: 'CO',
  Connecticut: 'CT',
  Delaware: 'DE',
  Florida: 'FL',
  Georgia: 'GA',
  Hawaii: 'HI',
  Idaho: 'ID',
  Illinois: 'IL',
  Indiana: 'IN',
  Iowa: 'IA',
  Kansas: 'KS',
  Kentucky: 'KY',
  Louisiana: 'LA',
  Maine: 'ME',
  Maryland: 'MD',
  Massachusetts: 'MA',
  Michigan: 'MI',
  Minnesota: 'MN',
  Mississippi: 'MS',
  Missouri: 'MO',
  Montana: 'MT',
  Nebraska: 'NE',
  Nevada: 'NV',
  'New Hampshire': 'NH',
  'New Jersey': 'NJ',
  'New Mexico': 'NM',
  'New York': 'NY',
  'North Carolina': 'NC',
  'North Dakota': 'ND',
  Ohio: 'OH',
  Oklahoma: 'OK',
  Oregon: 'OR',
  Pennsylvania: 'PA',
  'Rhode Island': 'RI',
  'South Carolina': 'SC',
  'South Dakota': 'SD',
  Tennessee: 'TN',
  Texas: 'TX',
  Utah: 'UT',
  Vermont: 'VT',
  Virginia: 'VA',
  Washington: 'WA',
  'West Virginia': 'WV',
  Wisconsin: 'WI',
  Wyoming: 'WY',
  'District of Columbia': 'DC',
};

/**
 * Privacy-first rounding to 1 decimal place (~11 km grid) so exact addresses
 * never leave the device or reach Firestore.
 */
export function roundCoord(value: number): number {
  const rounded = Math.round(value * 10) / 10;
  return Object.is(rounded, -0) ? 0 : rounded;
}

export function cellKeyFor(lat: number, lon: number): string {
  return `${roundCoord(lat).toFixed(1)},${roundCoord(lon).toFixed(1)}`;
}

export function formatCoarseCoords(lat: number, lon: number): string {
  const rLat = roundCoord(lat);
  const rLon = roundCoord(lon);
  const ns = rLat >= 0 ? 'N' : 'S';
  const ew = rLon >= 0 ? 'E' : 'W';
  return `${Math.abs(rLat).toFixed(1)}°${ns}, ${Math.abs(rLon).toFixed(1)}°${ew}`;
}

function formatCityDisplay(name: string, admin1: string | undefined, countryCode: string): string {
  const cleanName = name.trim();
  const code = countryCode.trim().toUpperCase();
  if (code === 'US' && admin1) {
    const abbr = US_STATE_ABBR[admin1] ?? admin1;
    return `${cleanName}, ${abbr}`;
  }
  if (admin1 && (code === 'CA' || code === 'AU') && admin1.length <= 16) {
    return `${cleanName}, ${admin1}`;
  }
  return code ? `${cleanName}, ${code}` : cleanName;
}

interface OpenMeteoGeoResult {
  id: number;
  name: string;
  latitude: number;
  longitude: number;
  admin1?: string;
  country?: string;
  country_code?: string;
}

export async function searchCities(
  query: string,
  signal?: AbortSignal,
): Promise<CitySuggestion[]> {
  const trimmed = query.trim();
  if (trimmed.length < 2) return [];

  const url = new URL('https://geocoding-api.open-meteo.com/v1/search');
  url.searchParams.set('name', trimmed);
  url.searchParams.set('count', '6');
  url.searchParams.set('language', 'en');
  url.searchParams.set('format', 'json');

  const response = await fetch(url.toString(), { signal });
  if (!response.ok) {
    throw new Error('Could not search cities right now.');
  }

  const data = (await response.json()) as { results?: OpenMeteoGeoResult[] };
  if (!Array.isArray(data.results)) return [];

  return data.results.map((item) => {
    const countryCode = item.country_code ?? '';
    const country = item.country ?? countryCode;
    return {
      id: String(item.id),
      name: item.name,
      admin1: item.admin1,
      country,
      countryCode,
      displayCity: formatCityDisplay(item.name, item.admin1, countryCode),
      lat: roundCoord(item.latitude),
      lon: roundCoord(item.longitude),
    };
  });
}

interface BigDataCloudResponse {
  city?: string;
  locality?: string;
  principalSubdivision?: string;
  principalSubdivisionCode?: string;
  countryName?: string;
  countryCode?: string;
}

interface NominatimResponse {
  address?: {
    city?: string;
    town?: string;
    village?: string;
    municipality?: string;
    state?: string;
    country?: string;
    country_code?: string;
  };
}

/**
 * Rounds coordinates BEFORE reverse geocoding so raw GPS coordinates
 * never leave the client.
 */
export async function reverseGeocodeCoarse(
  rawLat: number,
  rawLon: number,
): Promise<CoarseLocation> {
  const lat = roundCoord(rawLat);
  const lon = roundCoord(rawLon);

  try {
    const bdcUrl = new URL('https://api.bigdatacloud.net/data/reverse-geocode-client');
    bdcUrl.searchParams.set('latitude', lat.toFixed(1));
    bdcUrl.searchParams.set('longitude', lon.toFixed(1));
    bdcUrl.searchParams.set('localityLanguage', 'en');

    const res = await fetch(bdcUrl.toString());
    if (res.ok) {
      const data = (await res.json()) as BigDataCloudResponse;
      const baseCity = (data.city || data.locality || data.principalSubdivision || '').trim();
      const countryCode = (data.countryCode || '').trim().toUpperCase();
      const country = (data.countryName || countryCode || 'Earth').trim();

      if (baseCity) {
        let region = data.principalSubdivision;
        if (countryCode === 'US' && data.principalSubdivisionCode?.includes('-')) {
          region = data.principalSubdivisionCode.split('-')[1];
        }
        const display =
          countryCode === 'US' && region && region !== baseCity
            ? `${baseCity}, ${region}`
            : countryCode
              ? `${baseCity}, ${countryCode}`
              : baseCity;
        return { city: display.slice(0, 80), country: country.slice(0, 40), lat, lon };
      }
    }
  } catch {
    // Fall through to Nominatim fallback.
  }

  try {
    const nomUrl = new URL('https://nominatim.openstreetmap.org/reverse');
    nomUrl.searchParams.set('format', 'jsonv2');
    nomUrl.searchParams.set('lat', lat.toFixed(1));
    nomUrl.searchParams.set('lon', lon.toFixed(1));
    nomUrl.searchParams.set('zoom', '10');

    const res = await fetch(nomUrl.toString(), {
      headers: { Accept: 'application/json' },
    });
    if (res.ok) {
      const data = (await res.json()) as NominatimResponse;
      const addr = data.address;
      const baseCity = (
        addr?.city ||
        addr?.town ||
        addr?.village ||
        addr?.municipality ||
        addr?.state ||
        ''
      ).trim();
      const countryCode = (addr?.country_code || '').toUpperCase();
      const country = (addr?.country || countryCode || 'Earth').trim();
      if (baseCity) {
        return {
          city: formatCityDisplay(baseCity, addr?.state, countryCode).slice(0, 80),
          country: country.slice(0, 40),
          lat,
          lon,
        };
      }
    }
  } catch {
    // Fall through to coarse coordinate label.
  }

  return {
    city: formatCoarseCoords(lat, lon),
    country: 'Coarse grid',
    lat,
    lon,
  };
}

export type GeolocationFailureReason = 'denied' | 'timeout' | 'unavailable';

export class GeolocationLookupError extends Error {
  reason: GeolocationFailureReason;

  constructor(message: string, reason: GeolocationFailureReason) {
    super(message);
    this.name = 'GeolocationLookupError';
    this.reason = reason;
  }
}

export async function getGeolocationPermissionState(): Promise<
  'granted' | 'prompt' | 'denied' | 'unknown'
> {
  if (!('geolocation' in navigator)) return 'denied';
  try {
    if ('permissions' in navigator && typeof navigator.permissions?.query === 'function') {
      const status = await navigator.permissions.query({ name: 'geolocation' });
      if (status.state === 'granted' || status.state === 'prompt' || status.state === 'denied') {
        return status.state;
      }
    }
  } catch {
    // Some browsers (including older Safari) reject permissions.query for geolocation.
  }
  return 'unknown';
}

export function requestForegroundCity(): Promise<CoarseLocation> {
  return new Promise((resolve, reject) => {
    if (!('geolocation' in navigator)) {
      reject(
        new GeolocationLookupError(
          'Location is unavailable in this browser. Search for your city instead.',
          'unavailable',
        ),
      );
      return;
    }

    navigator.geolocation.getCurrentPosition(
      async (position) => {
        try {
          const coarse = await reverseGeocodeCoarse(
            position.coords.latitude,
            position.coords.longitude,
          );
          resolve(coarse);
        } catch {
          const lat = roundCoord(position.coords.latitude);
          const lon = roundCoord(position.coords.longitude);
          resolve({
            city: formatCoarseCoords(lat, lon),
            country: 'Coarse grid',
            lat,
            lon,
          });
        }
      },
      (error) => {
        if (error.code === error.PERMISSION_DENIED) {
          reject(
            new GeolocationLookupError(
              'Location access was declined. You can search for your city below.',
              'denied',
            ),
          );
        } else if (error.code === error.TIMEOUT) {
          reject(
            new GeolocationLookupError(
              'Location lookup timed out. Try again or search manually.',
              'timeout',
            ),
          );
        } else {
          reject(
            new GeolocationLookupError(
              'Could not determine location. Search for your city below.',
              'unavailable',
            ),
          );
        }
      },
      {
        enableHighAccuracy: false,
        timeout: 10_000,
        maximumAge: 180_000,
      },
    );
  });
}
