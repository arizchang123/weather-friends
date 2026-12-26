import { useState } from 'react';
import { ExternalLink, Loader2 } from 'lucide-react';
import { getStandaloneUrl, type SignInOutcome } from '../lib/firebase';
import { formatInviteCodeDisplay } from '../lib/groupStore';
import { WeatherGlyph } from './WeatherGlyph';

interface SignInPromptProps {
  pendingJoinCode: string;
  onSignIn: () => Promise<SignInOutcome>;
  onExplorePreview: () => void;
}

function GoogleMark() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47a5.53 5.53 0 0 1-2.4 3.63v3h3.88c2.27-2.09 3.54-5.17 3.54-8.87Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.07 7.94-2.86l-3.88-3c-1.07.72-2.45 1.15-4.06 1.15-3.12 0-5.77-2.11-6.72-4.96H1.27v3.09A12 12 0 0 0 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.28 14.33a7.2 7.2 0 0 1 0-4.66V6.58H1.27a12 12 0 0 0 0 10.84l4.01-3.09Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.71c1.76 0 3.34.61 4.59 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0 7.31 0 3.25 2.69 1.27 6.58l4.01 3.09C6.23 6.82 8.88 4.71 12 4.71Z"
      />
    </svg>
  );
}

export function SignInPrompt({
  pendingJoinCode,
  onSignIn,
  onExplorePreview,
}: SignInPromptProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [needsStandalone, setNeedsStandalone] = useState(false);

  const handleClick = async () => {
    setBusy(true);
    setError(null);
    try {
      const outcome = await onSignIn();
      if (outcome.needsStandaloneBrowser) {
        setNeedsStandalone(true);
      }
      if (outcome.errorMessage) {
        setError(outcome.errorMessage);
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="signin-gate" aria-label="Sign in to Weather Friends">
      <div className="signin-card">
        <div className="signin-emblem" aria-hidden="true">
          <WeatherGlyph iconKey="cloud-sun" size={26} />
        </div>

        <h2 className="signin-title">
          {pendingJoinCode ? 'Join your friend group' : 'Sign in to Weather Friends'}
        </h2>

        <p className="signin-copy">
          {pendingJoinCode
            ? `Sign in with Google to join invite code ${formatInviteCodeDisplay(pendingJoinCode)} and share your city’s live weather.`
            : 'See live local weather and time for your close friends with one shared invite code.'}
        </p>

        {pendingJoinCode && (
          <div className="invite-code-box signin-code-box">
            <span className="invite-code-label">Invite code</span>
            <span className="invite-code-value">{formatInviteCodeDisplay(pendingJoinCode)}</span>
          </div>
        )}

        <button
          type="button"
          id="btn-landing-google-signin"
          className="action-btn primary signin-cta"
          onClick={handleClick}
          disabled={busy}
        >
          {busy ? <Loader2 size={16} className="spin" /> : <GoogleMark />}
          <span>{busy ? 'Signing in…' : 'Sign in with Google'}</span>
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

        {error && (
          <div className="sheet-error signin-error" role="alert">
            {error}
          </div>
        )}

        <p className="signin-privacy">City-level only (~11 km) · never tracks in background</p>
      </div>

      <button
        type="button"
        id="btn-explore-preview"
        className="signin-preview-btn"
        onClick={onExplorePreview}
      >
        Explore live preview
      </button>
    </section>
  );
}
