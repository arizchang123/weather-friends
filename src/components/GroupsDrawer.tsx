import { useState } from 'react';
import { Check, ChevronLeft, ExternalLink, Loader2, Plus, UserPlus, Users } from 'lucide-react';
import { LayoutGroup } from 'motion/react';
import * as m from 'motion/react-m';
import type { FriendGroup } from '../types';
import { getStandaloneUrl, isFirebaseConfigured } from '../lib/firebase';
import {
  formatInviteCodeDisplay,
  MAX_GROUPS_PER_USER,
  normalizeInviteCode,
} from '../lib/groupStore';
import { PILL_SPRING } from '../lib/motion';
import { BottomSheet } from './BottomSheet';

export type GroupsDrawerInitialView = 'list' | 'join' | 'create';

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

function GroupsDrawerBody({
  initialView,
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
}: Omit<GroupsDrawerProps, 'open'>) {
  const canAddMore = groups.length < MAX_GROUPS_PER_USER;
  const requiresSignInToMutate = isPreviewMode && isFirebaseConfigured;
  const startInForm =
    !requiresSignInToMutate &&
    canAddMore &&
    (groups.length === 0 || initialView === 'join' || initialView === 'create');

  const [view, setView] = useState<'list' | 'add'>(startInForm ? 'add' : 'list');
  const [tab, setTab] = useState<'join' | 'create'>(
    initialView === 'create' ? 'create' : 'join',
  );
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
      setError('Enter a 6-character invite code.');
      return;
    }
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
          {groups.length > 0 && (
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
                      setTab('create');
                      setError(null);
                      setView('add');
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
                      setTab('join');
                      setError(null);
                      setView('add');
                    }}
                  >
                    <UserPlus size={15} />
                    <span>Join with code</span>
                  </button>
                </div>
                <p className="groups-limit-note">
                  {groups.length} of {MAX_GROUPS_PER_USER} groups
                </p>
              </>
            ) : (
              <p className="groups-limit-note">
                {groups.length} of {MAX_GROUPS_PER_USER} groups · Leave a group to create or join
                another.
              </p>
            )
          ) : null}
        </>
      ) : (
        <>
          {groups.length > 0 && (
            <button
              type="button"
              className="sheet-back-btn"
              onClick={() => {
                setView('list');
                setError(null);
              }}
            >
              <ChevronLeft size={15} aria-hidden="true" />
              <span>Back to groups</span>
            </button>
          )}

          <LayoutGroup id="groups-drawer-tabs">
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
                    layoutId="groups-drawer-tab-indicator"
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
                    layoutId="groups-drawer-tab-indicator"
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

export function GroupsDrawer(props: GroupsDrawerProps) {
  const { open, onClose, groups } = props;
  const title = groups.length === 0 ? 'Friend group' : 'Groups';

  return (
    <BottomSheet open={open} title={title} onClose={onClose}>
      {open && <GroupsDrawerBody {...props} />}
    </BottomSheet>
  );
}
