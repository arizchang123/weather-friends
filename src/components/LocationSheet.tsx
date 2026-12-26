import { useEffect, useState } from 'react';
import { Loader2, MapPin, Navigation, Search, X } from 'lucide-react';
import type { CitySuggestion, CoarseLocation } from '../types';
import { formatCoarseCoords, requestForegroundCity, searchCities } from '../lib/geo';
import { BottomSheet } from './BottomSheet';

const QUICK_CITIES: CoarseLocation[] = [
  { city: 'San Francisco, CA', country: 'United States', lat: 37.8, lon: -122.4 },
  { city: 'New York, NY', country: 'United States', lat: 40.7, lon: -74.0 },
  { city: 'London, GB', country: 'United Kingdom', lat: 51.5, lon: -0.1 },
  { city: 'Tokyo, JP', country: 'Japan', lat: 35.7, lon: 139.7 },
  { city: 'Copenhagen, DK', country: 'Denmark', lat: 55.7, lon: 12.6 },
  { city: 'Seoul, KR', country: 'South Korea', lat: 37.6, lon: 127.0 },
];

interface LocationSheetProps {
  open: boolean;
  currentCity: string;
  onClose: () => void;
  onSelectLocation: (location: CoarseLocation, source: 'gps' | 'manual') => Promise<void> | void;
}

function LocationSheetBody({
  currentCity,
  onClose,
  onSelectLocation,
}: Omit<LocationSheetProps, 'open'>) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<CitySuggestion[]>([]);
  const [searching, setSearching] = useState(false);
  const [locating, setLocating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const trimmedQuery = query.trim();

  useEffect(() => {
    if (trimmedQuery.length < 2) return;

    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setSearching(true);
      setError(null);
      try {
        const matches = await searchCities(trimmedQuery, controller.signal);
        setResults(matches);
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setError(err instanceof Error ? err.message : 'City search failed.');
      } finally {
        setSearching(false);
      }
    }, 260);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [trimmedQuery]);

  const handleQueryChange = (next: string) => {
    setQuery(next);
    if (next.trim().length < 2) {
      setResults([]);
      setSearching(false);
    }
  };

  const handleUseGps = async () => {
    setLocating(true);
    setError(null);
    try {
      const coarse = await requestForegroundCity();
      setSaving(true);
      await onSelectLocation(coarse, 'gps');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not sync your city.');
    } finally {
      setLocating(false);
      setSaving(false);
    }
  };

  const handlePickManual = async (location: CoarseLocation) => {
    setSaving(true);
    setError(null);
    try {
      await onSelectLocation(location, 'manual');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save your city.');
    } finally {
      setSaving(false);
    }
  };

  const visibleResults = trimmedQuery.length >= 2 ? results : [];

  return (
    <div className="sheet-stack">
      <p className="sheet-note">
        City-level only. Coordinates are rounded to ~11 km on your device before saving
        {currentCity ? ` · Currently ${currentCity}` : ''}.
      </p>

      <button
        type="button"
        id="btn-use-current-location"
        className="action-btn primary"
        onClick={handleUseGps}
        disabled={locating || saving}
      >
        {locating ? (
          <>
            <Loader2 size={16} className="spin" />
            <span>Finding your city…</span>
          </>
        ) : (
          <>
            <Navigation size={16} />
            <span>Use my current city</span>
          </>
        )}
      </button>

      <div className="field-group">
        <label className="field-label" htmlFor="city-search-input">
          Or search / travel check-in
        </label>
        <div className="input-wrap">
          <Search size={16} className="input-icon" aria-hidden="true" />
          <input
            id="city-search-input"
            type="text"
            className="text-input with-icon"
            placeholder="Search any city…"
            value={query}
            onChange={(e) => handleQueryChange(e.target.value)}
            autoComplete="off"
            autoCorrect="off"
          />
          {query && (
            <button
              type="button"
              className="input-clear"
              onClick={() => handleQueryChange('')}
              aria-label="Clear search"
            >
              <X size={14} />
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="sheet-error" role="alert">
          {error}
        </div>
      )}

      {searching && trimmedQuery.length >= 2 && (
        <p className="sheet-note" style={{ textAlign: 'center' }}>
          Searching cities…
        </p>
      )}

      {!searching && visibleResults.length > 0 && (
        <div className="city-list" role="listbox" aria-label="Matching cities">
          {visibleResults.map((city) => (
            <button
              key={city.id}
              type="button"
              className="city-row"
              disabled={saving}
              onClick={() =>
                handlePickManual({
                  city: city.displayCity,
                  country: city.country,
                  lat: city.lat,
                  lon: city.lon,
                })
              }
            >
              <div className="city-row-main">
                <span className="city-row-name">{city.displayCity}</span>
                <span className="city-row-sub">
                  {[city.admin1, city.country].filter(Boolean).join(', ')}
                </span>
              </div>
              <span className="city-row-coords">{formatCoarseCoords(city.lat, city.lon)}</span>
            </button>
          ))}
        </div>
      )}

      {!searching && trimmedQuery.length >= 2 && visibleResults.length === 0 && !error && (
        <p className="sheet-note" style={{ textAlign: 'center' }}>
          No matching cities found for “{trimmedQuery}”.
        </p>
      )}

      {trimmedQuery.length < 2 && (
        <div className="field-group">
          <span className="field-label">Quick pick</span>
          <div className="quick-cities">
            {QUICK_CITIES.map((city) => (
              <button
                key={city.city}
                type="button"
                className="quick-chip"
                disabled={saving}
                onClick={() => handlePickManual(city)}
              >
                <MapPin size={11} style={{ marginRight: 5, verticalAlign: '-1px' }} />
                {city.city.split(',')[0]}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export function LocationSheet({
  open,
  currentCity,
  onClose,
  onSelectLocation,
}: LocationSheetProps) {
  return (
    <BottomSheet open={open} title="Check in" onClose={onClose}>
      {open && (
        <LocationSheetBody
          currentCity={currentCity}
          onClose={onClose}
          onSelectLocation={onSelectLocation}
        />
      )}
    </BottomSheet>
  );
}
