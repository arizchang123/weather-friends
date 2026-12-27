import { useState } from 'react';
import { Check, Copy, ExternalLink, Loader2, LogOut, Share2, Users } from 'lucide-react';
import { LayoutGroup } from 'motion/react';
import * as m from 'motion/react-m';
import type { FriendGroup } from '../types';
import { getStandaloneUrl, isFirebaseConfigured } from '../lib/firebase';
import { formatInviteCodeDisplay, normalizeInviteCode } from '../lib/groupStore';
import { PILL_SPRING } from '../lib/motion';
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
  onCreateGroup: (groupName: string) => Promise<void>;
  onJoinGroup: (code: string) => Promise<void>;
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
  onCreateGroup,
  onJoinGroup,
  onLeaveGroup,
  onNotify,
}: Omit<GroupSheetProps, 'open'>) {
  const [tab, setTab] = useState<'join' | 'create'>('join');
  const [switchMode, setSwitchMode] = useState(
    Boolean(pendingJoinCode && (!activeGroup || activeGroup.inviteCode !== pendingJoinCode)),
  );
  const [joinCode, setJoinCode] = useState(pendingJoinCode);
  const [groupName, setGroupName] = useState('');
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

  const handleJoinSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = normalizeInviteCode(joinCode);
    if (cleaned.length < 6) {
      setError('Enter a 6-character invite code.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onJoinGroup(cleaned);
      setSwitchMode(false);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not join that group.');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await onCreateGroup(groupName.trim() || 'Weather Friends');
      setGroupName('');
      setSwitchMode(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create group.');
    } finally {
      setBusy(false);
    }
  };

  const handleLeave = async () => {
    setBusy(true);
    setError(null);
    try {
      await onLeaveGroup();
      setSwitchMode(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not leave group.');
    } finally {
      setBusy(false);
    }
  };

  const showOnboardingForm = !isPreviewMode && isSignedIn && (!activeGroup || switchMode);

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
                  : 'Sign in with Google to create a private friend group or join with an invite code.'}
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
              <p className="sheet-note">
                You’re viewing a live-weather preview board. Once your private group sync keys are
                added to the deployment, friends sign in and share cities using one invite code.
              </p>
            </>
          )}
        </>
      )}

      {!isPreviewMode && isSignedIn && activeGroup && !switchMode && (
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

      {showOnboardingForm && (
        <>
          <LayoutGroup id="group-sheet-tabs">
            <div className="sheet-tabs" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'join'}
                className={`sheet-tab ${tab === 'join' ? 'active' : ''}`}
                onClick={() => {
                  setTab('join');
                  setError(null);
                }}
              >
                {tab === 'join' && (
                  <m.span
                    layoutId="group-tab-indicator"
                    className="sheet-tab-indicator"
                    style={{ borderRadius: 9 }}
                    transition={PILL_SPRING}
                    aria-hidden="true"
                  />
                )}
                <span className="sheet-tab-label">Join with code</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'create'}
                className={`sheet-tab ${tab === 'create' ? 'active' : ''}`}
                onClick={() => {
                  setTab('create');
                  setError(null);
                }}
              >
                {tab === 'create' && (
                  <m.span
                    layoutId="group-tab-indicator"
                    className="sheet-tab-indicator"
                    style={{ borderRadius: 9 }}
                    transition={PILL_SPRING}
                    aria-hidden="true"
                  />
                )}
                <span className="sheet-tab-label">Create group</span>
              </button>
            </div>
          </LayoutGroup>

          {tab === 'join' ? (
            <form className="sheet-stack" onSubmit={handleJoinSubmit}>
              <div className="field-group">
                <label className="field-label" htmlFor="invite-code-input">
                  Shared invite code
                </label>
                <input
                  id="invite-code-input"
                  type="text"
                  className="text-input code-input"
                  placeholder="SKY8R4"
                  maxLength={9}
                  value={joinCode}
                  onChange={(e) => setJoinCode(normalizeInviteCode(e.target.value))}
                  autoComplete="off"
                  autoCapitalize="characters"
                />
              </div>
              <button
                type="submit"
                id="btn-join-group-submit"
                className="action-btn primary"
                disabled={busy || normalizeInviteCode(joinCode).length < 6}
              >
                {busy ? <Loader2 size={16} className="spin" /> : null}
                <span>Join friend group</span>
              </button>
            </form>
          ) : (
            <form className="sheet-stack" onSubmit={handleCreateSubmit}>
              <div className="field-group">
                <label className="field-label" htmlFor="group-name-input">
                  Group name
                </label>
                <input
                  id="group-name-input"
                  type="text"
                  className="text-input"
                  placeholder="Weekend Crew"
                  maxLength={40}
                  value={groupName}
                  onChange={(e) => setGroupName(e.target.value)}
                />
              </div>
              <p className="sheet-note">
                We’ll generate a single invite code and link you can text to your friends.
              </p>
              <button
                type="submit"
                id="btn-create-group-submit"
                className="action-btn primary"
                disabled={busy}
              >
                {busy ? <Loader2 size={16} className="spin" /> : null}
                <span>Create &amp; get invite code</span>
              </button>
            </form>
          )}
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
  const { open, onClose, isPreviewMode, isSignedIn, activeGroup } = props;
  const title = !isPreviewMode && isSignedIn && !activeGroup
    ? 'Friend group'
    : activeGroup?.name || 'Invite friends';

  return (
    <BottomSheet open={open} title={title} onClose={onClose}>
      {open && <GroupSheetBody {...props} />}
    </BottomSheet>
  );
}
