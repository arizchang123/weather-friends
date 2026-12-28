import type { CoarseLocation } from '../types';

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
export type GeolocationPermissionState = 'granted' | 'prompt' | 'denied' | 'unknown';
export type LocationIssueReason = GeolocationFailureReason | 'prompt_needed';

export class GeolocationLookupError extends Error {
  reason: GeolocationFailureReason;

  constructor(message: string, reason: GeolocationFailureReason) {
    super(message);
    this.name = 'GeolocationLookupError';
    this.reason = reason;
  }
}

function normalizePermissionState(state: string | undefined): GeolocationPermissionState {
  if (state === 'granted' || state === 'prompt' || state === 'denied') {
    return state;
  }
  return 'unknown';
}

export async function getGeolocationPermissionState(): Promise<GeolocationPermissionState> {
  if (typeof navigator === 'undefined' || !('geolocation' in navigator)) return 'denied';
  try {
    if ('permissions' in navigator && typeof navigator.permissions?.query === 'function') {
      const status = await navigator.permissions.query({ name: 'geolocation' });
      return normalizePermissionState(status.state);
    }
  } catch {
    // Some browsers (including older Safari) reject permissions.query for geolocation.
  }
  return 'unknown';
}

export function subscribeGeolocationPermission(
  onChange: (state: GeolocationPermissionState) => void,
): () => void {
  if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
    onChange('denied');
    return () => {};
  }

  if (!('permissions' in navigator) || typeof navigator.permissions?.query !== 'function') {
    return () => {};
  }

  let cancelled = false;
  let permissionStatus: PermissionStatus | null = null;
  let detachListener: (() => void) | null = null;

  void navigator.permissions
    .query({ name: 'geolocation' })
    .then((status) => {
      if (cancelled) return;
      permissionStatus = status;
      onChange(normalizePermissionState(status.state));

      const handleChange = () => {
        if (!cancelled) {
          onChange(normalizePermissionState(status.state));
        }
      };

      if (typeof status.addEventListener === 'function') {
        status.addEventListener('change', handleChange);
        detachListener = () => {
          status.removeEventListener('change', handleChange);
        };
      } else {
        const previousOnChange = status.onchange;
        status.onchange = (event) => {
          handleChange();
          previousOnChange?.call(status, event);
        };
        detachListener = () => {
          if (permissionStatus) {
            permissionStatus.onchange = previousOnChange;
          }
        };
      }
    })
    .catch(() => {
      // Ignore browsers where permissions.query rejects for geolocation.
    });

  return () => {
    cancelled = true;
    detachListener?.();
    detachListener = null;
    permissionStatus = null;
  };
}

export interface LocationDisabledPillInput {
  showBoard: boolean;
  hasActiveGroup: boolean;
  isPreviewMode: boolean;
  autoLocationSyncing: boolean;
  permissionState: GeolocationPermissionState;
  geoPermissionDenied: boolean;
  autoLocationFailedReason: LocationIssueReason | null;
}

export interface LocationDisabledPillState {
  visible: boolean;
  label: string;
  actionLabel: string;
}

export function resolveLocationDisabledPillState({
  showBoard,
  hasActiveGroup,
  isPreviewMode,
  autoLocationSyncing,
  permissionState,
  geoPermissionDenied,
  autoLocationFailedReason,
}: LocationDisabledPillInput): LocationDisabledPillState {
  if (!showBoard || !hasActiveGroup) {
    return { visible: false, label: '', actionLabel: '' };
  }

  if (permissionState === 'denied' || geoPermissionDenied) {
    return { visible: true, label: 'Location off', actionLabel: 'Enable' };
  }

  if (isPreviewMode || autoLocationSyncing || !autoLocationFailedReason) {
    return { visible: false, label: '', actionLabel: '' };
  }

  if (autoLocationFailedReason === 'unavailable') {
    return { visible: true, label: 'Location unavailable', actionLabel: 'Retry' };
  }

  return { visible: true, label: 'Location off', actionLabel: 'Enable' };
}

export interface LocationHelpStep {
  title: string;
  detail: string;
}

export function getLocationHelpSteps(
  userAgent = typeof navigator !== 'undefined' ? navigator.userAgent : '',
  maxTouchPoints = typeof navigator !== 'undefined' ? navigator.maxTouchPoints : 0,
): LocationHelpStep[] {
  const ua = userAgent || '';
  const isIOS =
    /iPhone|iPad|iPod/i.test(ua) || (/Macintosh/i.test(ua) && maxTouchPoints > 1);
  if (isIOS) {
    return [
      {
        title: 'Allow Safari Websites',
        detail: 'Open Settings → Privacy & Security → Location Services → Safari Websites → While Using.',
      },
      {
        title: 'Allow for this site',
        detail: 'In Safari, tap aA → Website Settings → Location → Allow, then reopen Weather Friends.',
      },
    ];
  }

  const isFirefox = /Firefox|FxiOS/i.test(ua);
  if (isFirefox) {
    return [
      {
        title: 'Unblock in Firefox',
        detail: 'Click the permissions icon on the left side of the address bar and clear the blocked Location setting.',
      },
      {
        title: 'Check system settings',
        detail: 'Make sure Location Services is turned on for Firefox in macOS or Windows settings.',
      },
    ];
  }

  const isDesktopSafari = /Safari/i.test(ua) && !/Chrome|Chromium|Edg|CriOS|OPR|Arc/i.test(ua);
  if (isDesktopSafari) {
    return [
      {
        title: 'Allow in Safari',
        detail: 'Open Safari → Settings for This Website and set Location to Allow.',
      },
      {
        title: 'Check system settings',
        detail: 'Make sure Location Services is turned on for Safari in System Settings → Privacy & Security.',
      },
    ];
  }

  return [
    {
      title: 'Allow in browser',
      detail: 'Click the site settings icon to the left of the address bar and turn on Location.',
    },
    {
      title: 'Check system settings',
      detail: 'On macOS or Windows, make sure Location Services is enabled for your browser.',
    },
  ];
}

export function requestForegroundCity(): Promise<CoarseLocation> {
  return new Promise((resolve, reject) => {
    if (!('geolocation' in navigator)) {
      reject(
        new GeolocationLookupError(
          'Location is unavailable in this browser.',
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
              'Location access was declined. Allow location access in your browser settings and try again.',
              'denied',
            ),
          );
        } else if (error.code === error.TIMEOUT) {
          reject(
            new GeolocationLookupError(
              'Location lookup timed out. Please try again.',
              'timeout',
            ),
          );
        } else {
          reject(
            new GeolocationLookupError(
              'Could not determine your location. Please try again.',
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
