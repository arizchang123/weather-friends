import { useState } from 'react';
import { Check, ChevronLeft, ExternalLink, Loader2, Plus, UserPlus, Users } from 'lucide-react';
import type { FriendGroup } from '../types';
import { getStandaloneUrl, isFirebaseConfigured } from '../lib/firebase';
import {
  formatInviteCodeDisplay,
  MAX_GROUPS_PER_USER,
  normalizeInviteCode,
} from '../lib/groupStore';
import { dismissActiveInput } from '../lib/viewportGuard';
import { BottomSheet } from './BottomSheet';

export type GroupsDrawerInitialView = 'list' | 'join' | 'create';
type GroupsDrawerView = GroupsDrawerInitialView;

interface GroupsDrawerProps {
  open: boolean;
  initialView: GroupsDrawerInitialView;
  onClose: () => void;
  isPreviewMode: boolean;
  isSignedIn: boolean;
  groups: FriendGroup[];
  memberCountsByGroupId: Record<string, number>;
  activeGroupId: string;
  pendingJoinCode: string;
  onSelectGroup: (groupId: string) => void;
  onSignIn: () => Promise<{ needsStandaloneBrowser?: boolean; errorMessage?: string }>;
  onCreateGroup: (groupName: string) => Promise<void>;
  onJoinGroup: (code: string) => Promise<void>;
}

interface GroupsDrawerBodyProps extends Omit<GroupsDrawerProps, 'open' | 'initialView'> {
  view: GroupsDrawerView;
  initialResolvedView: GroupsDrawerView;
  onChangeView: (view: GroupsDrawerView) => void;
}

function GroupsDrawerBody({
  view,
  initialResolvedView,
  onChangeView,
  onClose,
  isPreviewMode,
  isSignedIn,
  groups,
  memberCountsByGroupId,
  activeGroupId,
  pendingJoinCode,
  onSelectGroup,
  onSignIn,
  onCreateGroup,
  onJoinGroup,
}: GroupsDrawerBodyProps) {
  const canAddMore = groups.length < MAX_GROUPS_PER_USER;
  const requiresSignInToMutate = isPreviewMode && isFirebaseConfigured;
  const showBackButton = groups.length > 0 || initialResolvedView === 'list';

  const [joinCode, setJoinCode] = useState(pendingJoinCode);
  const [groupName, setGroupName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(
    pendingJoinCode && !canAddMore && !requiresSignInToMutate
      ? `You’re already in ${MAX_GROUPS_PER_USER} groups. Leave a group before joining ${formatInviteCodeDisplay(pendingJoinCode)}.`
      : null,
  );
  const [needsStandalone, setNeedsStandalone] = useState(false);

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
      setError('Enter a 6–8 character invite code.');
      return;
    }
    dismissActiveInput();
    setBusy(true);
    setError(null);
    try {
      await onJoinGroup(cleaned);
      setJoinCode('');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not join that group.');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    dismissActiveInput();
    setBusy(true);
    setError(null);
    try {
      await onCreateGroup(groupName.trim() || 'Weather Friends');
      setGroupName('');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create group.');
    } finally {
      setBusy(false);
    }
  };

  const canCreateOrJoinLocally = isSignedIn || (!isFirebaseConfigured && isPreviewMode);

  return (
    <div className="sheet-stack">
      {view === 'list' ? (
        <>
          {groups.length > 0 ? (
            <div className="groups-list" role="list" aria-label="Your groups">
              {groups.map((group) => {
                const isActive = group.id === activeGroupId;
                const memberCount = memberCountsByGroupId[group.id];
                const countLabel =
                  typeof memberCount === 'number'
                    ? `${memberCount} ${memberCount === 1 ? 'friend' : 'friends'}`
                    : null;
                return (
                  <button
                    key={group.id}
                    type="button"
                    role="listitem"
                    className={`group-row ${isActive ? 'active' : ''}`}
                    aria-current={isActive ? 'true' : undefined}
                    onClick={() => {
                      onSelectGroup(group.id);
                      onClose();
                    }}
                  >
                    <span className="group-row-main">
                      <span className="group-row-name">{group.name}</span>
                      {countLabel && <span className="group-row-meta">{countLabel}</span>}
                    </span>
                    {isActive && (
                      <span className="group-row-check" aria-hidden="true">
                        <Check size={13} />
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          ) : (
            !requiresSignInToMutate && (
              <p className="sheet-note">
                Create a private group for your circle or join one with a shared invite code.
              </p>
            )
          )}

          {requiresSignInToMutate ? (
            <>
              <p className="sheet-note">
                {pendingJoinCode
                  ? `Sign in with Google to join invite code ${formatInviteCodeDisplay(pendingJoinCode)}.`
                  : 'Sign in with Google to create up to 5 private groups or join with an invite code.'}
              </p>
              <button
                type="button"
                id="btn-groups-google-signin"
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
          ) : canCreateOrJoinLocally ? (
            canAddMore ? (
              <>
                <div className="btn-row">
                  <button
                    type="button"
                    id="btn-drawer-create-group"
                    className="action-btn primary"
                    onClick={() => {
                      setError(null);
                      onChangeView('create');
                    }}
                  >
                    <Plus size={15} />
                    <span>Create group</span>
                  </button>
                  <button
                    type="button"
                    id="btn-drawer-join-group"
                    className="action-btn secondary"
                    onClick={() => {
                      setError(null);
                      onChangeView('join');
                    }}
                  >
                    <UserPlus size={15} />
                    <span>Join with code</span>
                  </button>
                </div>
                {groups.length > 0 && (
                  <p className="groups-limit-note">
                    {groups.length} of {MAX_GROUPS_PER_USER} groups
                  </p>
                )}
              </>
            ) : (
              <p className="groups-limit-note">
                {groups.length} of {MAX_GROUPS_PER_USER} groups · Leave a group to create or join
                another.
              </p>
            )
          ) : null}
        </>
      ) : view === 'join' ? (
        <>
          {showBackButton && (
            <button
              type="button"
              className="sheet-back-btn"
              onClick={() => {
                setError(null);
                onChangeView('list');
              }}
              disabled={busy}
            >
              <ChevronLeft size={15} aria-hidden="true" />
              <span>{groups.length > 0 ? 'Back to groups' : 'Back'}</span>
            </button>
          )}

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
        </>
      ) : (
        <>
          {showBackButton && (
            <button
              type="button"
              className="sheet-back-btn"
              onClick={() => {
                setError(null);
                onChangeView('list');
              }}
              disabled={busy}
            >
              <ChevronLeft size={15} aria-hidden="true" />
              <span>{groups.length > 0 ? 'Back to groups' : 'Back'}</span>
            </button>
          )}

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

export function GroupsDrawer(props: GroupsDrawerProps) {
  const { open, initialView, onClose, isPreviewMode, groups } = props;
  const canAddMore = groups.length < MAX_GROUPS_PER_USER;
  const requiresSignInToMutate = isPreviewMode && isFirebaseConfigured;

  const [prevOpen, setPrevOpen] = useState(open);
  const [viewOverride, setViewOverride] = useState<GroupsDrawerView | null>(null);

  if (open !== prevOpen) {
    setPrevOpen(open);
    setViewOverride(null);
  }

  const resolvedInitialView: GroupsDrawerView =
    requiresSignInToMutate || !canAddMore ? 'list' : initialView;
  const view: GroupsDrawerView =
    requiresSignInToMutate || !canAddMore ? 'list' : (viewOverride ?? resolvedInitialView);

  const handleClose = () => {
    setViewOverride(null);
    onClose();
  };

  const title =
    view === 'create'
      ? 'Create group'
      : view === 'join'
        ? 'Join with code'
        : groups.length === 0
          ? 'Friend group'
          : 'Groups';

  return (
    <BottomSheet open={open} title={title} onClose={handleClose}>
      {open && (
        <GroupsDrawerBody
          {...props}
          onClose={handleClose}
          view={view}
          initialResolvedView={resolvedInitialView}
          onChangeView={setViewOverride}
        />
      )}
    </BottomSheet>
  );
}
