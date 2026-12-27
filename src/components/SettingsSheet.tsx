import { useState } from 'react';
import { Loader2, LogOut } from 'lucide-react';
import { BottomSheet } from './BottomSheet';

interface SettingsSheetProps {
  open: boolean;
  onClose: () => void;
  isSignedIn: boolean;
  userEmail?: string | null;
  onSignOut: () => Promise<void>;
}

function SettingsSheetBody({
  onClose,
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
      {isSignedIn ? (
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
      ) : (
        <p className="sheet-note">Not signed in.</p>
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
