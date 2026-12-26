import { useState } from 'react';
import { Download, ExternalLink, Loader2, LogIn, LogOut } from 'lucide-react';
import type { TempUnit } from '../types';
import { AVATAR_EMOJIS } from '../lib/demoData';
import { getStandaloneUrl, isFirebaseConfigured } from '../lib/firebase';
import { BottomSheet } from './BottomSheet';

interface ProfileSheetProps {
  open: boolean;
  onClose: () => void;
  displayName: string;
  avatarEmoji: string;
  tempUnit: TempUnit;
  isSignedIn: boolean;
  userEmail?: string | null;
  canInstallPwa: boolean;
  isIosSafari: boolean;
  isStandalonePwa: boolean;
  onSaveProfile: (patch: { displayName: string; avatarEmoji: string }) => Promise<void> | void;
  onChangeUnit: (unit: TempUnit) => void;
  onSignIn: () => Promise<{ needsStandaloneBrowser?: boolean; errorMessage?: string }>;
  onSignOut: () => Promise<void>;
  onInstallPwa: () => Promise<void>;
}

function ProfileSheetBody({
  onClose,
  displayName,
  avatarEmoji,
  tempUnit,
  isSignedIn,
  userEmail,
  canInstallPwa,
  isIosSafari,
  isStandalonePwa,
  onSaveProfile,
  onChangeUnit,
  onSignIn,
  onSignOut,
  onInstallPwa,
}: Omit<ProfileSheetProps, 'open'>) {
  const [nameInput, setNameInput] = useState(displayName);
  const [emojiInput, setEmojiInput] = useState(avatarEmoji);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [needsStandalone, setNeedsStandalone] = useState(false);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await onSaveProfile({
        displayName: nameInput.trim().slice(0, 40) || 'You',
        avatarEmoji: emojiInput || '☀️',
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update profile.');
    } finally {
      setBusy(false);
    }
  };

  const handleSignIn = async () => {
    setBusy(true);
    setError(null);
    try {
      const outcome = await onSignIn();
      if (outcome.needsStandaloneBrowser) setNeedsStandalone(true);
      if (outcome.errorMessage) setError(outcome.errorMessage);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="sheet-stack">
      <form className="sheet-stack" onSubmit={handleSave}>
        <div className="field-group">
          <label className="field-label" htmlFor="profile-name-input">
            Name
          </label>
          <input
            id="profile-name-input"
            type="text"
            className="text-input"
            maxLength={40}
            value={nameInput}
            onChange={(e) => setNameInput(e.target.value)}
            placeholder="Your name"
          />
        </div>

        <div className="field-group">
          <span className="field-label">Avatar</span>
          <div className="emoji-grid" role="radiogroup" aria-label="Choose avatar emoji">
            {AVATAR_EMOJIS.map((emoji) => (
              <button
                key={emoji}
                type="button"
                role="radio"
                aria-checked={emojiInput === emoji}
                className={`emoji-option ${emojiInput === emoji ? 'active' : ''}`}
                onClick={() => setEmojiInput(emoji)}
              >
                {emoji}
              </button>
            ))}
          </div>
        </div>

        <div className="toggle-row">
          <span>Temperature unit</span>
          <div className="unit-toggle" role="group" aria-label="Temperature unit">
            <button
              type="button"
              className={`unit-btn ${tempUnit === 'F' ? 'active' : ''}`}
              onClick={() => onChangeUnit('F')}
            >
              °F
            </button>
            <button
              type="button"
              className={`unit-btn ${tempUnit === 'C' ? 'active' : ''}`}
              onClick={() => onChangeUnit('C')}
            >
              °C
            </button>
          </div>
        </div>

        <button type="submit" id="btn-save-profile" className="action-btn primary" disabled={busy}>
          {busy ? <Loader2 size={16} className="spin" /> : null}
          <span>Save</span>
        </button>
      </form>

      {!isStandalonePwa && canInstallPwa && (
        <button type="button" className="action-btn secondary" onClick={onInstallPwa}>
          <Download size={15} />
          <span>Install on Home Screen</span>
        </button>
      )}

      {!isStandalonePwa && !canInstallPwa && isIosSafari && (
        <p className="sheet-note">
          Install on iPhone: tap Share in Safari, then choose Add to Home Screen.
        </p>
      )}

      {isFirebaseConfigured &&
        (isSignedIn ? (
          <button
            type="button"
            id="btn-sign-out"
            className="action-btn secondary"
            onClick={async () => {
              await onSignOut();
              onClose();
            }}
          >
            <LogOut size={15} />
            <span>Sign out{userEmail ? ` (${userEmail})` : ''}</span>
          </button>
        ) : (
          <>
            <button
              type="button"
              id="btn-profile-google-signin"
              className="action-btn secondary"
              onClick={handleSignIn}
              disabled={busy}
            >
              <LogIn size={15} />
              <span>Sign in with Google</span>
            </button>
            {needsStandalone && (
              <a
                href={getStandaloneUrl()}
                target="_blank"
                rel="noopener noreferrer"
                className="standalone-link"
              >
                <ExternalLink size={15} />
                <span>Open in Browser to Sign In</span>
              </a>
            )}
          </>
        ))}

      {error && (
        <div className="sheet-error" role="alert">
          {error}
        </div>
      )}
    </div>
  );
}

export function ProfileSheet(props: ProfileSheetProps) {
  return (
    <BottomSheet open={props.open} title="You" onClose={props.onClose}>
      {props.open && <ProfileSheetBody {...props} />}
    </BottomSheet>
  );
}
