import { useState } from 'react';
import { Check, Copy, ExternalLink, Loader2, LogOut, Share2, Users } from 'lucide-react';
import type { FriendGroup } from '../types';
import { getStandaloneUrl, isFirebaseConfigured } from '../lib/firebase';
import { formatInviteCodeDisplay } from '../lib/groupStore';
import { BottomSheet } from './BottomSheet';

interface GroupSheetProps {
  open: boolean;
  onClose: () => void;
  isPreviewMode: boolean;
  isSignedIn: boolean;
  activeGroup: FriendGroup | null;
  memberCount: number;
  pendingJoinCode: string;
  showSampleWithLive: boolean;
  onToggleSampleWithLive: (next: boolean) => void;
  onSignIn: () => Promise<{ needsStandaloneBrowser?: boolean; errorMessage?: string }>;
  onLeaveGroup: () => Promise<void>;
  onNotify: (message: string) => void;
}

function GroupSheetBody({
  onClose,
  isPreviewMode,
  isSignedIn,
  activeGroup,
  memberCount,
  pendingJoinCode,
  showSampleWithLive,
  onToggleSampleWithLive,
  onSignIn,
  onLeaveGroup,
  onNotify,
}: Omit<GroupSheetProps, 'open'>) {
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [needsStandalone, setNeedsStandalone] = useState(false);

  const inviteUrl = activeGroup
    ? `${window.location.origin}${window.location.pathname}?join=${activeGroup.inviteCode}`
    : '';

  const handleCopyCode = async () => {
    if (!activeGroup) return;
    try {
      await navigator.clipboard.writeText(activeGroup.inviteCode);
      setCopied(true);
      onNotify('Invite code copied');
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      onNotify(`Code: ${activeGroup.inviteCode}`);
    }
  };

  const handleShareLink = async () => {
    if (!activeGroup) return;
    const shareText = `Join ${activeGroup.name} on Weather Friends (code: ${activeGroup.inviteCode})`;
    if (navigator.share) {
      try {
        await navigator.share({
          title: activeGroup.name,
          text: shareText,
          url: inviteUrl,
        });
        return;
      } catch {
        // User cancelled or share unsupported; fall back to clipboard copy.
      }
    }
    try {
      await navigator.clipboard.writeText(inviteUrl);
      onNotify('Invite link copied');
    } catch {
      onNotify(`Share code: ${activeGroup.inviteCode}`);
    }
  };

  const handleSignInClick = async () => {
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

  const handleLeave = async () => {
    setBusy(true);
    setError(null);
    try {
      await onLeaveGroup();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not leave group.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="sheet-stack">
      {isPreviewMode && (
        <>
          {activeGroup && (
            <div className="invite-code-box">
              <span className="invite-code-label">Preview invite code</span>
              <span className="invite-code-value">
                {formatInviteCodeDisplay(activeGroup.inviteCode)}
              </span>
            </div>
          )}

          {isFirebaseConfigured ? (
            <>
              <p className="sheet-note">
                {pendingJoinCode
                  ? `Sign in with Google to join invite code ${formatInviteCodeDisplay(pendingJoinCode)}.`
                  : 'Sign in with Google to create private friend groups or join with an invite code.'}
              </p>
              <button
                type="button"
                id="btn-group-google-signin"
                className="action-btn primary"
                onClick={handleSignInClick}
                disabled={busy}
              >
                {busy ? <Loader2 size={16} className="spin" /> : <Users size={16} />}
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
            <>
              <div className="btn-row">
                <button type="button" className="action-btn secondary" onClick={handleCopyCode}>
                  {copied ? <Check size={15} /> : <Copy size={15} />}
                  <span>{copied ? 'Copied' : 'Copy code'}</span>
                </button>
                <button type="button" className="action-btn primary" onClick={handleShareLink}>
                  <Share2 size={15} />
                  <span>Share link</span>
                </button>
              </div>
              {activeGroup && (
                <button
                  type="button"
                  className="action-btn danger"
                  onClick={handleLeave}
                  disabled={busy}
                >
                  <LogOut size={15} />
                  <span>Leave group</span>
                </button>
              )}
              <p className="sheet-note">
                You’re viewing a live-weather preview board. Once your private group sync keys are
                added to the deployment, friends sign in and share cities using one invite code.
              </p>
            </>
          )}
        </>
      )}

      {!isPreviewMode && isSignedIn && activeGroup && (
        <>
          <p className="sheet-note">
            {memberCount} {memberCount === 1 ? 'friend' : 'friends'} in this group. Anyone with the
            code below can join and share their city.
          </p>

          <div className="invite-code-box">
            <span className="invite-code-label">Group invite code</span>
            <span className="invite-code-value" id="invite-code-display">
              {formatInviteCodeDisplay(activeGroup.inviteCode)}
            </span>
          </div>

          <div className="btn-row">
            <button
              type="button"
              id="btn-copy-invite-code"
              className="action-btn secondary"
              onClick={handleCopyCode}
            >
              {copied ? <Check size={15} /> : <Copy size={15} />}
              <span>{copied ? 'Copied' : 'Copy code'}</span>
            </button>
            <button
              type="button"
              id="btn-share-invite-link"
              className="action-btn primary"
              onClick={handleShareLink}
            >
              <Share2 size={15} />
              <span>Share link</span>
            </button>
          </div>

          {memberCount <= 1 && (
            <label className="toggle-row">
              <span>Preview with sample friends</span>
              <input
                type="checkbox"
                checked={showSampleWithLive}
                onChange={(e) => onToggleSampleWithLive(e.target.checked)}
              />
            </label>
          )}

          <button
            type="button"
            className="action-btn danger"
            onClick={handleLeave}
            disabled={busy}
          >
            <LogOut size={15} />
            <span>Leave group</span>
          </button>
        </>
      )}

      {error && (
        <div className="sheet-error" role="alert">
          {error}
        </div>
      )}
    </div>
  );
}

export function GroupSheet(props: GroupSheetProps) {
  const { open, onClose, activeGroup } = props;
  const title = activeGroup?.name || 'Invite friends';

  return (
    <BottomSheet open={open} title={title} onClose={onClose}>
      {open && <GroupSheetBody {...props} />}
    </BottomSheet>
  );
}
