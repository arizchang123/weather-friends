import { useState } from 'react';
import { Loader2, Navigation } from 'lucide-react';
import type { CoarseLocation } from '../types';
import { requestForegroundCity } from '../lib/geo';
import { BottomSheet } from './BottomSheet';

interface LocationSheetProps {
  open: boolean;
  currentCity: string;
  onClose: () => void;
  onSelectLocation: (location: CoarseLocation) => Promise<void> | void;
}

function LocationSheetBody({
  currentCity,
  onClose,
  onSelectLocation,
}: Omit<LocationSheetProps, 'open'>) {
  const [locating, setLocating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleUseGps = async () => {
    setLocating(true);
    setError(null);
    try {
      const coarse = await requestForegroundCity();
      setLocating(false);
      setSaving(true);
      await onSelectLocation(coarse);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not sync your city.');
    } finally {
      setLocating(false);
      setSaving(false);
    }
  };

  return (
    <div className="sheet-stack">
      <p className="sheet-note">
        City-level only (~11 km). Using your current city auto-syncs on app open
        {currentCity ? ` · Currently ${currentCity}` : ''}.
      </p>

      <button
        type="button"
        id="btn-use-current-location"
        className="action-btn primary"
        onClick={handleUseGps}
        disabled={locating || saving}
      >
        {locating || saving ? (
          <>
            <Loader2 size={16} className="spin" />
            <span>{locating ? 'Finding your city…' : 'Updating your city…'}</span>
          </>
        ) : (
          <>
            <Navigation size={16} />
            <span>Use my current city</span>
          </>
        )}
      </button>

      {error && (
        <div className="sheet-error" role="alert">
          {error}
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
