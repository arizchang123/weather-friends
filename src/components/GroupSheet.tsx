import { useState } from 'react';
import {
  Check,
  ChevronLeft,
  Copy,
  ExternalLink,
  Loader2,
  LogOut,
  Share2,
  Trash2,
  Users,
} from 'lucide-react';
import type { FriendGroup } from '../types';
import { getStandaloneUrl, isFirebaseConfigured } from '../lib/firebase';
import { formatInviteCodeDisplay } from '../lib/groupStore';
import { BottomSheet } from './BottomSheet';

type GroupSheetView = 'main' | 'confirm-delete';

interface GroupSheetProps {
  open: boolean;
  onClose: () => void;
  isPreviewMode: boolean;
  isSignedIn: boolean;
  activeGroup: FriendGroup | null;
  isGroupOwner: boolean;
  memberCount: number;
  pendingJoinCode: string;
  showSampleWithLive: boolean;
  onToggleSampleWithLive: (next: boolean) => void;
  onSignIn: () => Promise<{ needsStandaloneBrowser?: boolean; errorMessage?: string }>;
  onLeaveGroup: () => Promise<void>;
  onDeleteGroup: () => Promise<void>;
  onNotify: (message: string) => void;
}

interface GroupSheetBodyProps extends Omit<GroupSheetProps, 'open'> {
  view: GroupSheetView;
  onChangeView: (view: GroupSheetView) => void;
}

function formatGroupActionError(err: unknown, fallback: string): string {
  if (!(err instanceof Error)) return fallback;
  const trimmed = err.message.trim();
  if (!trimmed || trimmed.startsWith('{')) {
    return fallback;
  }
  return trimmed;
}

function GroupSheetBody({
  onClose,
  isPreviewMode,
  isSignedIn,
  activeGroup,
  isGroupOwner,
  memberCount,
  pendingJoinCode,
  showSampleWithLive,
  onToggleSampleWithLive,
  onSignIn,
  onLeaveGroup,
  onDeleteGroup,
  onNotify,
  view,
  onChangeView,
}: GroupSheetBodyProps) {
  const [copied, setCopied] = useState(false);
  const [busyAction, setBusyAction] = useState<'signin' | 'leave' | 'delete' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [needsStandalone, setNeedsStandalone] = useState(false);

  const busy = busyAction !== null;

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
    setBusyAction('signin');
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
      setBusyAction(null);
    }
  };

  const handleLeave = async () => {
    setBusyAction('leave');
    setError(null);
    try {
      await onLeaveGroup();
      onClose();
    } catch (err) {
      setError(formatGroupActionError(err, 'Could not leave group. Please try again.'));
    } finally {
      setBusyAction(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!activeGroup || !isGroupOwner) return;
    setBusyAction('delete');
    setError(null);
    try {
      await onDeleteGroup();
      onClose();
    } catch (err) {
      setError(formatGroupActionError(err, 'Could not delete group. Please try again.'));
    } finally {
      setBusyAction(null);
    }
  };

  const renderGroupExitActions = () => {
    if (!activeGroup) return null;
    if (isGroupOwner) {
      return (
        <>
          {memberCount > 1 && (
            <button
              type="button"
              id="btn-leave-group"
              className="action-btn secondary"
              onClick={handleLeave}
              disabled={busy}
            >
              {busyAction === 'leave' ? (
                <Loader2 size={15} className="spin" />
              ) : (
                <LogOut size={15} />
              )}
              <span>{busyAction === 'leave' ? 'Leaving…' : 'Leave group'}</span>
            </button>
          )}
          <button
            type="button"
            id="btn-delete-group"
            className="action-btn danger"
            onClick={() => {
              setError(null);
              onChangeView('confirm-delete');
            }}
            disabled={busy}
          >
            <Trash2 size={15} />
            <span>Delete group</span>
          </button>
        </>
      );
    }

    return (
      <button
        type="button"
        id="btn-leave-group"
        className="action-btn danger"
        onClick={handleLeave}
        disabled={busy}
      >
        {busyAction === 'leave' ? <Loader2 size={15} className="spin" /> : <LogOut size={15} />}
        <span>{busyAction === 'leave' ? 'Leaving…' : 'Leave group'}</span>
      </button>
    );
  };

  if (view === 'confirm-delete' && activeGroup && isGroupOwner) {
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
          <span>Back</span>
        </button>

        <div className="danger-confirm-box" role="region" aria-label="Confirm group deletion">
          <p className="danger-confirm-title">Delete “{activeGroup.name}”?</p>
          <p className="danger-confirm-copy">
            {memberCount > 1
              ? `This permanently deletes the group, disables invite code ${formatInviteCodeDisplay(activeGroup.inviteCode)}, and removes all ${memberCount} friends from it. This can’t be undone.`
              : `This permanently deletes the group and disables invite code ${formatInviteCodeDisplay(activeGroup.inviteCode)}. This can’t be undone.`}
          </p>
        </div>

        <div className="btn-row">
          <button
            type="button"
            id="btn-cancel-delete-group"
            className="action-btn secondary"
            onClick={() => {
              setError(null);
              onChangeView('main');
            }}
            disabled={busy}
          >
            <span>Cancel</span>
          </button>
          <button
            type="button"
            id="btn-confirm-delete-group"
            className="action-btn danger-solid"
            onClick={handleConfirmDelete}
            disabled={busy}
          >
            {busyAction === 'delete' ? (
              <Loader2 size={15} className="spin" />
            ) : (
              <Trash2 size={15} />
            )}
            <span>{busyAction === 'delete' ? 'Deleting…' : 'Delete group'}</span>
          </button>
        </div>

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
                {busyAction === 'signin' ? (
                  <Loader2 size={16} className="spin" />
                ) : (
                  <Users size={16} />
                )}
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
              {renderGroupExitActions()}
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

          {renderGroupExitActions()}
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
  const { open, onClose, activeGroup, isGroupOwner } = props;
  const [confirmGroupId, setConfirmGroupId] = useState<string | null>(null);

  const handleClose = () => {
    setConfirmGroupId(null);
    onClose();
  };

  const view: GroupSheetView =
    open && isGroupOwner && activeGroup && confirmGroupId === activeGroup.id
      ? 'confirm-delete'
      : 'main';

  const title = view === 'confirm-delete' ? 'Delete group' : activeGroup?.name || 'Invite friends';

  return (
    <BottomSheet open={open} title={title} onClose={handleClose}>
      {open && (
        <GroupSheetBody
          {...props}
          onClose={handleClose}
          view={view}
          onChangeView={(nextView) =>
            setConfirmGroupId(nextView === 'confirm-delete' && activeGroup ? activeGroup.id : null)
          }
        />
      )}
    </BottomSheet>
  );
}
