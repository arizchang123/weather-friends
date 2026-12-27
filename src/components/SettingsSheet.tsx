import { useState } from 'react';
import { Loader2, LogOut } from 'lucide-react';
import type { TempUnit } from '../types';
import { BottomSheet } from './BottomSheet';

interface SettingsSheetProps {
  open: boolean;
  onClose: () => void;
  tempUnit: TempUnit;
  onChangeUnit: (unit: TempUnit) => void;
  isSignedIn: boolean;
  userEmail?: string | null;
  onSignOut: () => Promise<void>;
}

function SettingsSheetBody({
  onClose,
  tempUnit,
  onChangeUnit,
  isSignedIn,
  userEmail,
  onSignOut,
}: Omit<SettingsSheetProps, 'open'>) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSignOut = async () => {
    setBusy(true);
    setError(null);
    try {
      await onSignOut();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not sign out.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="sheet-stack">
      <div className="toggle-row toggle-row-control">
        <span>Temperature unit</span>
        <div className="unit-toggle" role="group" aria-label="Temperature unit">
          <button
            type="button"
            id="btn-unit-f"
            className={`unit-btn ${tempUnit === 'F' ? 'active' : ''}`}
            aria-pressed={tempUnit === 'F'}
            onClick={() => onChangeUnit('F')}
          >
            °F
          </button>
          <button
            type="button"
            id="btn-unit-c"
            className={`unit-btn ${tempUnit === 'C' ? 'active' : ''}`}
            aria-pressed={tempUnit === 'C'}
            onClick={() => onChangeUnit('C')}
          >
            °C
          </button>
        </div>
      </div>

      {isSignedIn && (
        <button
          type="button"
          id="btn-sign-out"
          className="action-btn secondary"
          onClick={handleSignOut}
          disabled={busy}
        >
          {busy ? <Loader2 size={15} className="spin" /> : <LogOut size={15} />}
          <span>Sign out{userEmail ? ` (${userEmail})` : ''}</span>
        </button>
      )}

      {error && (
        <div className="sheet-error" role="alert">
          {error}
        </div>
      )}
    </div>
  );
}

export function SettingsSheet(props: SettingsSheetProps) {
  return (
    <BottomSheet open={props.open} title="Settings" onClose={props.onClose}>
      {props.open && <SettingsSheetBody {...props} />}
    </BottomSheet>
  );
}
