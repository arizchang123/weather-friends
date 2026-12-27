import { useState, type FormEvent, type KeyboardEvent } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Loader2,
  LogIn,
  LogOut,
  MessageSquare,
  Send,
} from 'lucide-react';
import { LayoutGroup } from 'motion/react';
import * as m from 'motion/react-m';
import type { FeedbackCategory, TempUnit } from '../types';
import {
  isFeedbackConfigured,
  MAX_FEEDBACK_LENGTH,
  submitFeedback,
} from '../lib/feedback';
import { getStandaloneUrl, isFirebaseConfigured } from '../lib/firebase';
import { PILL_SPRING } from '../lib/motion';
import { dismissActiveInput } from '../lib/viewportGuard';
import { BottomSheet } from './BottomSheet';

type SettingsView = 'main' | 'feedback';

const FEEDBACK_CATEGORIES: Array<{ id: FeedbackCategory; label: string }> = [
  { id: 'general', label: 'General' },
  { id: 'idea', label: 'Idea' },
  { id: 'bug', label: 'Bug' },
];

interface SettingsSheetProps {
  open: boolean;
  onClose: () => void;
  tempUnit: TempUnit;
  onChangeUnit: (unit: TempUnit) => void;
  isSignedIn: boolean;
  userEmail?: string | null;
  onSignIn: () => Promise<{ needsStandaloneBrowser?: boolean; errorMessage?: string }>;
  onSignOut: () => Promise<void>;
  onNotify: (message: string) => void;
}

interface SettingsSheetBodyProps extends Omit<SettingsSheetProps, 'open'> {
  view: SettingsView;
  onChangeView: (view: SettingsView) => void;
}

function SettingsSheetBody({
  onClose,
  tempUnit,
  onChangeUnit,
  isSignedIn,
  userEmail,
  onSignIn,
  onSignOut,
  onNotify,
  view,
  onChangeView,
}: SettingsSheetBodyProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [needsStandalone, setNeedsStandalone] = useState(false);
  const [category, setCategory] = useState<FeedbackCategory>('general');
  const [message, setMessage] = useState('');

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

  const handleSignIn = async () => {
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

  const sendCurrentFeedback = async () => {
    if (!message.trim() || busy) return;
    dismissActiveInput();
    setBusy(true);
    setError(null);
    try {
      await submitFeedback({
        message,
        category,
        tempUnit,
      });
      setMessage('');
      setCategory('general');
      onNotify('Feedback sent — thanks!');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send feedback.');
    } finally {
      setBusy(false);
    }
  };

  const handleFeedbackSubmit = (event: FormEvent) => {
    event.preventDefault();
    void sendCurrentFeedback();
  };

  const handleTextareaKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
      event.preventDefault();
      void sendCurrentFeedback();
    }
  };

  if (view === 'feedback') {
    return (
      <div className="sheet-stack">
        <button
          type="button"
          className="sheet-back-btn"
          onClick={() => {
            setError(null);
            onChangeView('main');
          }}
          disabled={busy}
        >
          <ChevronLeft size={15} aria-hidden="true" />
          <span>Back to settings</span>
        </button>

        {!isSignedIn ? (
          isFirebaseConfigured ? (
            <>
              <p className="sheet-note">
                Sign in with Google to send feedback directly from Weather Friends.
              </p>
              <button
                type="button"
                id="btn-feedback-google-signin"
                className="action-btn primary"
                onClick={handleSignIn}
                disabled={busy}
              >
                {busy ? <Loader2 size={15} className="spin" /> : <LogIn size={15} />}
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
          ) : (
            <p className="sheet-note">
              Feedback is available once Firebase sign-in is connected.
            </p>
          )
        ) : !isFeedbackConfigured ? (
          <p className="sheet-note">Feedback delivery is not configured for this build.</p>
        ) : (
          <form className="sheet-stack" onSubmit={handleFeedbackSubmit}>
            <LayoutGroup id="feedback-category-tabs">
              <div className="sheet-tabs sheet-tabs-3" role="tablist" aria-label="Feedback topic">
                {FEEDBACK_CATEGORIES.map((item) => {
                  const active = category === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      className={`sheet-tab ${active ? 'active' : ''}`}
                      onClick={() => {
                        setCategory(item.id);
                        setError(null);
                      }}
                      disabled={busy}
                    >
                      {active && (
                        <m.span
                          layoutId="feedback-category-indicator"
                          className="sheet-tab-indicator"
                          style={{ borderRadius: 9 }}
                          transition={PILL_SPRING}
                          aria-hidden="true"
                        />
                      )}
                      <span className="sheet-tab-label">{item.label}</span>
                    </button>
                  );
                })}
              </div>
            </LayoutGroup>

            <div className="field-group">
              <div className="field-label-row">
                <label className="field-label" htmlFor="feedback-message-input">
                  Message
                </label>
                {message.length > 0 && (
                  <span className="field-count">
                    {message.length} / {MAX_FEEDBACK_LENGTH}
                  </span>
                )}
              </div>
              <textarea
                id="feedback-message-input"
                className="text-input text-area"
                rows={4}
                maxLength={MAX_FEEDBACK_LENGTH}
                placeholder="Share a bug, idea, or note…"
                value={message}
                onChange={(e) => {
                  setMessage(e.target.value);
                  if (error) setError(null);
                }}
                onKeyDown={handleTextareaKeyDown}
                disabled={busy}
                autoFocus
              />
            </div>

            <p className="sheet-note">
              Sent from {userEmail || 'your account'} so we can reply if needed. Doesn’t include
              your location or invite codes.
            </p>

            <button
              type="submit"
              id="btn-submit-feedback"
              className="action-btn primary"
              disabled={busy || !message.trim()}
            >
              {busy ? <Loader2 size={15} className="spin" /> : <Send size={15} />}
              <span>{busy ? 'Sending…' : 'Send feedback'}</span>
            </button>
          </form>
        )}

        {error && (
          <div className="sheet-error" role="alert">
            {error}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="sheet-stack">
      <div className="toggle-row toggle-row-control">
        <span>Temperature unit</span>
        <LayoutGroup id="unit-toggle">
          <div className="unit-toggle" role="group" aria-label="Temperature unit">
            <button
              type="button"
              id="btn-unit-f"
              className={`unit-btn ${tempUnit === 'F' ? 'active' : ''}`}
              aria-pressed={tempUnit === 'F'}
              onClick={() => onChangeUnit('F')}
            >
              {tempUnit === 'F' && (
                <m.span
                  layoutId="unit-pill-indicator"
                  className="unit-btn-indicator"
                  style={{ borderRadius: 999 }}
                  transition={PILL_SPRING}
                  aria-hidden="true"
                />
              )}
              <span className="unit-btn-label">°F</span>
            </button>
            <button
              type="button"
              id="btn-unit-c"
              className={`unit-btn ${tempUnit === 'C' ? 'active' : ''}`}
              aria-pressed={tempUnit === 'C'}
              onClick={() => onChangeUnit('C')}
            >
              {tempUnit === 'C' && (
                <m.span
                  layoutId="unit-pill-indicator"
                  className="unit-btn-indicator"
                  style={{ borderRadius: 999 }}
                  transition={PILL_SPRING}
                  aria-hidden="true"
                />
              )}
              <span className="unit-btn-label">°C</span>
            </button>
          </div>
        </LayoutGroup>
      </div>

      <button
        type="button"
        id="btn-open-feedback"
        className="settings-nav-row"
        onClick={() => {
          setError(null);
          onChangeView('feedback');
        }}
        disabled={busy}
      >
        <span className="settings-nav-label">
          <MessageSquare size={15} aria-hidden="true" />
          <span>Send feedback</span>
        </span>
        <ChevronRight size={15} className="settings-nav-chevron" aria-hidden="true" />
      </button>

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
  const [view, setView] = useState<SettingsView>('main');

  const handleClose = () => {
    setView('main');
    props.onClose();
  };

  return (
    <BottomSheet
      open={props.open}
      title={view === 'feedback' ? 'Send feedback' : 'Settings'}
      onClose={handleClose}
    >
      {props.open && (
        <SettingsSheetBody
          {...props}
          onClose={handleClose}
          view={view}
          onChangeView={setView}
        />
      )}
    </BottomSheet>
  );
}
