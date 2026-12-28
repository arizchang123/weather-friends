import type { User } from 'firebase/auth';
import {
  collection,
  doc,
  getCountFromServer,
  getDoc,
  getDocs,
  onSnapshot,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import type {
  CoarseLocation,
  FriendGroup,
  FriendMember,
  LocationSource,
  TempUnit,
  UserProfile,
} from '../types';
import { db, handleFirestoreError, OperationType } from './firebase';
import { roundCoord } from './geo';

export const MAX_GROUPS_PER_USER = 5;

const INVITE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const TRUSTED_PHOTO_HOST_RE = /^lh[0-9]+\.googleusercontent\.com$/;
const TRUSTED_PHOTO_URL_RE =
  /^https:\/\/lh[0-9]+\.googleusercontent\.com\/[A-Za-z0-9_.~/%+:=?-]+$/;

export function generateInviteCode(length = 8): string {
  const alphabetLen = INVITE_ALPHABET.length;
  const maxUnbiased = 256 - (256 % alphabetLen);
  let code = '';
  while (code.length < length) {
    const bytes = new Uint8Array(Math.max(16, (length - code.length) * 2));
    crypto.getRandomValues(bytes);
    for (let i = 0; i < bytes.length && code.length < length; i += 1) {
      if (bytes[i] < maxUnbiased) {
        code += INVITE_ALPHABET[bytes[i] % alphabetLen];
      }
    }
  }
  return code;
}

export function normalizeInviteCode(raw: string): string {
  return raw
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 8);
}

export function formatInviteCodeDisplay(code: string): string {
  const clean = normalizeInviteCode(code);
  if (clean.length === 6) {
    return `${clean.slice(0, 3)}-${clean.slice(3)}`;
  }
  if (clean.length === 8) {
    return `${clean.slice(0, 4)}-${clean.slice(4)}`;
  }
  return clean;
}

/**
 * Normalizes a user's group membership list (deduped, capped at MAX_GROUPS_PER_USER),
 * folding in a legacy single `groupId` if the profile hasn't been upgraded to `groupIds` yet.
 */
export function normalizeGroupIds(rawGroupIds: unknown, rawGroupId?: unknown): string[] {
  const ids: string[] = [];
  if (Array.isArray(rawGroupIds)) {
    for (const item of rawGroupIds) {
      if (typeof item === 'string') {
        const trimmed = item.trim();
        if (trimmed && !ids.includes(trimmed) && ids.length < MAX_GROUPS_PER_USER) {
          ids.push(trimmed);
        }
      }
    }
  }
  if (typeof rawGroupId === 'string') {
    const legacy = rawGroupId.trim();
    if (legacy && !ids.includes(legacy) && ids.length < MAX_GROUPS_PER_USER) {
      ids.unshift(legacy);
    }
  }
  return ids;
}

export function resolveActiveGroupId(
  confirmedGroupIds: string[],
  preferredGroupId: string,
  fallbackGroupId = '',
): string {
  if (preferredGroupId && confirmedGroupIds.includes(preferredGroupId)) {
    return preferredGroupId;
  }
  if (fallbackGroupId && confirmedGroupIds.includes(fallbackGroupId)) {
    return fallbackGroupId;
  }
  return confirmedGroupIds[0] || '';
}

export function removeGroupIdsFromList(
  currentGroupIds: string[],
  removeIds: string[],
  currentGroupId = '',
): { remainingGroupIds: string[]; nextGroupId: string } {
  const removeSet = new Set(removeIds);
  const remainingGroupIds = normalizeGroupIds(currentGroupIds, currentGroupId).filter(
    (id) => !removeSet.has(id),
  );
  const nextGroupId =
    currentGroupId && !removeSet.has(currentGroupId) && remainingGroupIds.includes(currentGroupId)
      ? currentGroupId
      : remainingGroupIds[0] || '';
  return { remainingGroupIds, nextGroupId };
}

function toMillis(value: unknown): number {
  if (value instanceof Timestamp) return value.toMillis();
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  return Date.now();
}

function defaultDisplayName(user: User): string {
  const name = (user.displayName || user.email?.split('@')[0] || 'Friend').trim();
  return name.slice(0, 40) || 'Friend';
}

export function sanitizePhotoUrl(raw?: string | null): string {
  if (!raw) return '';
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 512) return '';
  try {
    const parsed = new URL(trimmed);
    if (
      parsed.protocol !== 'https:' ||
      parsed.username ||
      parsed.password ||
      parsed.port ||
      !TRUSTED_PHOTO_HOST_RE.test(parsed.hostname)
    ) {
      return '';
    }
    const normalized = parsed.toString();
    if (normalized.length > 512 || !TRUSTED_PHOTO_URL_RE.test(normalized)) {
      return '';
    }
    return normalized;
  } catch {
    return '';
  }
}

export async function ensureUserProfile(
  user: User,
  fallbackTempUnit: TempUnit,
): Promise<UserProfile> {
  if (!db) {
    throw new Error('Firebase is not configured.');
  }
  const ref = doc(db, 'users', user.uid);
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      const data = snap.data();
      const rawGroupId = typeof data.groupId === 'string' ? data.groupId.trim() : '';
      const groupIds = normalizeGroupIds(data.groupIds, rawGroupId);
      const groupId = groupIds.includes(rawGroupId) ? rawGroupId : groupIds[0] || '';
      return {
        uid: user.uid,
        displayName: String(data.displayName || defaultDisplayName(user)),
        avatarEmoji: String(data.avatarEmoji || '☀️'),
        photoURL: sanitizePhotoUrl(typeof data.photoURL === 'string' ? data.photoURL : ''),
        groupId,
        groupIds,
        tempUnit: data.tempUnit === 'C' ? 'C' : 'F',
        updatedAtMs: toMillis(data.updatedAt),
      };
    }

    const fresh: UserProfile = {
      uid: user.uid,
      displayName: defaultDisplayName(user),
      avatarEmoji: '☀️',
      photoURL: sanitizePhotoUrl(user.photoURL),
      groupId: '',
      groupIds: [],
      tempUnit: fallbackTempUnit,
      updatedAtMs: Date.now(),
    };

    await setDoc(ref, {
      uid: fresh.uid,
      displayName: fresh.displayName,
      avatarEmoji: fresh.avatarEmoji,
      photoURL: fresh.photoURL || '',
      groupId: '',
      groupIds: [],
      tempUnit: fresh.tempUnit,
      updatedAt: serverTimestamp(),
    });
    return fresh;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${user.uid}`);
  }
}

export interface ProfileSnapshotMeta {
  hasPendingWrites: boolean;
  fromCache: boolean;
}

export interface GroupMutationOptions {
  initialLocation?: CoarseLocation & { source: LocationSource };
  onBeforeCommit?: () => void;
}

/**
 * Computes the server-safe list of group IDs to subscribe to when `users/{uid}` updates.
 *
 * Firestore emits local optimistic snapshots (`hasPendingWrites: true`) synchronously
 * as soon as `writeBatch().commit()` starts, before the server commits
 * `groups/{groupId}/members/{uid}`. Subscribing to a newly added group during that window
 * hits `PERMISSION_DENIED` on the server and permanently terminates the listener.
 * Conversely, removed groups must be dropped immediately so member deletion does not
 * trip a `PERMISSION_DENIED` on an active listener.
 */
export function resolveConfirmedGroupIds(
  currentConfirmedGroupIds: string[],
  nextProfileGroupIds: string[],
  hasPendingWrites: boolean,
): string[] {
  const normalizedNext = normalizeGroupIds(nextProfileGroupIds);
  if (!hasPendingWrites) {
    return normalizedNext;
  }
  return currentConfirmedGroupIds.filter((id) => normalizedNext.includes(id));
}

export function subscribeToUserProfile(
  uid: string,
  onProfile: (profile: UserProfile | null, meta: ProfileSnapshotMeta) => void,
  onError?: (error: Error) => void,
): Unsubscribe {
  if (!db) return () => {};
  const ref = doc(db, 'users', uid);
  return onSnapshot(
    ref,
    { includeMetadataChanges: true },
    (snap) => {
      const meta: ProfileSnapshotMeta = {
        hasPendingWrites: snap.metadata.hasPendingWrites,
        fromCache: snap.metadata.fromCache,
      };
      if (!snap.exists()) {
        onProfile(null, meta);
        return;
      }
      const data = snap.data();
      const rawGroupId = typeof data.groupId === 'string' ? data.groupId.trim() : '';
      const groupIds = normalizeGroupIds(data.groupIds, rawGroupId);
      const groupId = groupIds.includes(rawGroupId) ? rawGroupId : groupIds[0] || '';
      onProfile(
        {
          uid,
          displayName: String(data.displayName || 'Friend'),
          avatarEmoji: String(data.avatarEmoji || '☀️'),
          photoURL: sanitizePhotoUrl(typeof data.photoURL === 'string' ? data.photoURL : ''),
          groupId,
          groupIds,
          tempUnit: data.tempUnit === 'C' ? 'C' : 'F',
          updatedAtMs: toMillis(data.updatedAt),
        },
        meta,
      );
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.GET, `users/${uid}`);
      } catch (wrapped) {
        onError?.(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    },
  );
}

export async function createFriendGroup(
  user: User,
  profile: UserProfile,
  rawGroupName: string,
  options?: GroupMutationOptions,
): Promise<{ groupId: string; groupName: string; inviteCode: string; groupIds: string[] }> {
  if (!db) throw new Error('Firebase is not configured.');

  const currentGroupIds = normalizeGroupIds(profile.groupIds, profile.groupId);
  if (currentGroupIds.length >= MAX_GROUPS_PER_USER) {
    throw new Error(
      `You can belong to up to ${MAX_GROUPS_PER_USER} groups. Leave a group before creating another.`,
    );
  }

  const initialLocation = options?.initialLocation;
  const groupName = rawGroupName.trim().slice(0, 40) || 'Weather Friends';
  const groupRef = doc(collection(db, 'groups'));
  const groupId = groupRef.id;
  const inviteCode = generateInviteCode(8);
  const nextGroupIds = [...currentGroupIds, groupId];

  const inviteRef = doc(db, 'invites', inviteCode);
  const memberRef = doc(db, 'groups', groupId, 'members', user.uid);
  const userRef = doc(db, 'users', user.uid);

  const hasInitialLoc = Boolean(initialLocation && initialLocation.source !== 'unset');
  const lat = hasInitialLoc && initialLocation ? roundCoord(initialLocation.lat) : 0;
  const lon = hasInitialLoc && initialLocation ? roundCoord(initialLocation.lon) : 0;
  const city = hasInitialLoc && initialLocation ? initialLocation.city.trim().slice(0, 80) : '';
  const country =
    hasInitialLoc && initialLocation ? initialLocation.country.trim().slice(0, 40) : '';
  const locationSource: LocationSource =
    hasInitialLoc && initialLocation ? initialLocation.source : 'unset';
  const photoURL = sanitizePhotoUrl(profile.photoURL || user.photoURL);

  const batch = writeBatch(db);
  batch.set(groupRef, {
    name: groupName,
    inviteCode,
    createdBy: user.uid,
    createdAt: serverTimestamp(),
  });
  batch.set(inviteRef, {
    code: inviteCode,
    groupId,
    groupName,
    createdBy: user.uid,
    createdAt: serverTimestamp(),
  });
  batch.set(memberRef, {
    uid: user.uid,
    displayName: profile.displayName.trim().slice(0, 40) || defaultDisplayName(user),
    avatarEmoji: profile.avatarEmoji.trim().slice(0, 16) || '☀️',
    photoURL,
    role: 'owner',
    inviteCode,
    city,
    country,
    lat,
    lon,
    locationSource,
    joinedAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  batch.set(
    userRef,
    {
      uid: user.uid,
      displayName: profile.displayName.trim().slice(0, 40) || defaultDisplayName(user),
      avatarEmoji: profile.avatarEmoji.trim().slice(0, 16) || '☀️',
      photoURL,
      groupId,
      groupIds: nextGroupIds,
      tempUnit: profile.tempUnit,
      updatedAt: serverTimestamp(),
    },
    { merge: true },
  );

  options?.onBeforeCommit?.();

  try {
    await batch.commit();
    return { groupId, groupName, inviteCode, groupIds: nextGroupIds };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `groups/${groupId}`);
  }
}

export async function joinFriendGroupByCode(
  user: User,
  profile: UserProfile,
  rawCode: string,
  options?: GroupMutationOptions,
): Promise<{ groupId: string; groupName: string; alreadyMember: boolean; groupIds: string[] }> {
  if (!db) throw new Error('Firebase is not configured.');

  const initialLocation = options?.initialLocation;
  const code = normalizeInviteCode(rawCode);
  if (!/^[A-Z0-9]{6,8}$/.test(code)) {
    throw new Error('Enter a valid 6–8 character invite code.');
  }

  let inviteSnap;
  try {
    inviteSnap = await getDoc(doc(db, 'invites', code));
  } catch (error) {
    const errCode =
      typeof error === 'object' && error !== null && 'code' in error
        ? String((error as { code?: unknown }).code)
        : '';
    if (errCode === 'permission-denied') {
      throw new Error('Invite code not found. Double-check the code with your friend.');
    }
    handleFirestoreError(error, OperationType.GET, `invites/${code}`);
  }

  if (!inviteSnap.exists() || inviteSnap.data().deletedAt != null) {
    throw new Error('Invite code not found. Double-check the code with your friend.');
  }

  const inviteData = inviteSnap.data();
  const groupId = String(inviteData.groupId || '');
  const groupName = String(inviteData.groupName || 'Weather Friends');
  if (!groupId) {
    throw new Error('This invite code is no longer valid.');
  }

  const currentGroupIds = normalizeGroupIds(profile.groupIds, profile.groupId);
  if (currentGroupIds.includes(groupId)) {
    return { groupId, groupName, alreadyMember: true, groupIds: currentGroupIds };
  }

  if (currentGroupIds.length >= MAX_GROUPS_PER_USER) {
    throw new Error(
      `You can belong to up to ${MAX_GROUPS_PER_USER} groups. Leave a group before joining another.`,
    );
  }

  const nextGroupIds = [...currentGroupIds, groupId];
  const memberRef = doc(db, 'groups', groupId, 'members', user.uid);
  const userRef = doc(db, 'users', user.uid);
  const hasInitialLoc = Boolean(initialLocation && initialLocation.source !== 'unset');
  const lat = hasInitialLoc && initialLocation ? roundCoord(initialLocation.lat) : 0;
  const lon = hasInitialLoc && initialLocation ? roundCoord(initialLocation.lon) : 0;
  const city = hasInitialLoc && initialLocation ? initialLocation.city.trim().slice(0, 80) : '';
  const country =
    hasInitialLoc && initialLocation ? initialLocation.country.trim().slice(0, 40) : '';
  const locationSource: LocationSource =
    hasInitialLoc && initialLocation ? initialLocation.source : 'unset';
  const photoURL = sanitizePhotoUrl(profile.photoURL || user.photoURL);

  const batch = writeBatch(db);
  batch.set(memberRef, {
    uid: user.uid,
    displayName: profile.displayName.trim().slice(0, 40) || defaultDisplayName(user),
    avatarEmoji: profile.avatarEmoji.trim().slice(0, 16) || '☀️',
    photoURL,
    role: 'member',
    inviteCode: code,
    city,
    country,
    lat,
    lon,
    locationSource,
    joinedAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  batch.set(
    userRef,
    {
      uid: user.uid,
      displayName: profile.displayName.trim().slice(0, 40) || defaultDisplayName(user),
      avatarEmoji: profile.avatarEmoji.trim().slice(0, 16) || '☀️',
      photoURL,
      groupId,
      groupIds: nextGroupIds,
      tempUnit: profile.tempUnit,
      updatedAt: serverTimestamp(),
    },
    { merge: true },
  );

  options?.onBeforeCommit?.();

  try {
    await batch.commit();
    return { groupId, groupName, alreadyMember: false, groupIds: nextGroupIds };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `groups/${groupId}/members/${user.uid}`);
  }
}

export async function updateMemberLocation(
  groupId: string,
  uid: string,
  location: CoarseLocation,
  source: 'gps' | 'manual',
): Promise<void> {
  if (!db) throw new Error('Firebase is not configured.');

  const lat = roundCoord(location.lat);
  const lon = roundCoord(location.lon);
  const ref = doc(db, 'groups', groupId, 'members', uid);

  try {
    await updateDoc(ref, {
      city: location.city.trim().slice(0, 80),
      country: location.country.trim().slice(0, 40),
      lat,
      lon,
      locationSource: source,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `groups/${groupId}/members/${uid}`);
  }
}

export async function updateMemberLocationAcrossGroups(
  groupIds: string[],
  uid: string,
  location: CoarseLocation,
  source: 'gps' | 'manual',
): Promise<{ succeeded: string[]; failed: string[] }> {
  const uniqueIds = normalizeGroupIds(groupIds);
  if (uniqueIds.length === 0) {
    return { succeeded: [], failed: [] };
  }

  const results = await Promise.allSettled(
    uniqueIds.map((gid) => updateMemberLocation(gid, uid, location, source)),
  );

  const succeeded: string[] = [];
  const failed: string[] = [];
  let firstError: unknown = null;

  results.forEach((result, index) => {
    const gid = uniqueIds[index];
    if (result.status === 'fulfilled') {
      succeeded.push(gid);
    } else {
      failed.push(gid);
      if (firstError === null) {
        firstError = result.reason;
      }
    }
  });

  if (succeeded.length === 0 && firstError !== null) {
    throw firstError;
  }

  return { succeeded, failed };
}

export async function updateUserTempUnit(uid: string, tempUnit: TempUnit): Promise<void> {
  if (!db) return;
  try {
    await updateDoc(doc(db, 'users', uid), {
      tempUnit,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${uid}`);
  }
}

const MEMBER_DELETE_BATCH_SIZE = 5;

export async function leaveFriendGroup(
  uid: string,
  groupId: string,
  currentGroupIds: string[],
  currentGroupId = '',
): Promise<{ remainingGroupIds: string[]; nextGroupId: string }> {
  if (!db) throw new Error('Firebase is not configured.');
  const { remainingGroupIds, nextGroupId } = removeGroupIdsFromList(
    currentGroupIds,
    [groupId],
    currentGroupId,
  );

  const batch = writeBatch(db);
  batch.delete(doc(db, 'groups', groupId, 'members', uid));
  batch.update(doc(db, 'users', uid), {
    groupId: nextGroupId,
    groupIds: remainingGroupIds,
    updatedAt: serverTimestamp(),
  });
  try {
    await batch.commit();
    return { remainingGroupIds, nextGroupId };
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `groups/${groupId}/members/${uid}`);
  }
}

export async function deleteFriendGroup(
  uid: string,
  group: Pick<FriendGroup, 'id' | 'inviteCode' | 'createdBy'>,
  currentGroupIds: string[],
  currentGroupId = '',
): Promise<{ remainingGroupIds: string[]; nextGroupId: string }> {
  if (!db) throw new Error('Firebase is not configured.');
  if (group.createdBy !== uid) {
    throw new Error('Only the group owner can delete this group.');
  }

  const groupId = group.id;
  const { remainingGroupIds, nextGroupId } = removeGroupIdsFromList(
    currentGroupIds,
    [groupId],
    currentGroupId,
  );

  // Step 1: While still an active owner, check whether an active invite document exists and
  // capture the list of other member UIDs to clean up after tombstoning.
  const inviteCode = normalizeInviteCode(group.inviteCode);
  const inviteRef = inviteCode ? doc(db, 'invites', inviteCode) : null;
  let activeInviteExists = false;
  if (inviteRef) {
    try {
      const inviteSnap = await getDoc(inviteRef);
      activeInviteExists =
        inviteSnap.exists() &&
        inviteSnap.data().groupId === groupId &&
        inviteSnap.data().deletedAt == null;
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, `invites/${inviteCode}`);
    }
  }

  const membersRef = collection(db, 'groups', groupId, 'members');
  let otherMemberIds: string[] = [];
  try {
    const membersSnap = await getDocs(membersRef);
    otherMemberIds = membersSnap.docs
      .map((memberDoc) => memberDoc.id)
      .filter((memberUid) => memberUid !== uid);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, `groups/${groupId}/members`);
  }

  // Step 2: Atomically deactivate the group in a single batch — tombstone /invites/{code}
  // (if active, locking the code permanently against squatting), delete the owner's member doc,
  // set immutable deletedAt tombstone on /groups/{groupId}, and remove groupId from the owner's profile.
  // Because deletedAt is written atomically before removing other members, online members
  // immediately receive the tombstone without a PERMISSION_DENIED race window and can
  // always self-prune cleanly even if Step 3 is interrupted.
  const tombstoneBatch = writeBatch(db);
  if (inviteRef && activeInviteExists) {
    tombstoneBatch.update(inviteRef, {
      deletedAt: serverTimestamp(),
    });
  }
  tombstoneBatch.delete(doc(db, 'groups', groupId, 'members', uid));
  tombstoneBatch.update(doc(db, 'groups', groupId), {
    deletedAt: serverTimestamp(),
  });
  tombstoneBatch.update(doc(db, 'users', uid), {
    groupId: nextGroupId,
    groupIds: remainingGroupIds,
    updatedAt: serverTimestamp(),
  });

  try {
    await tombstoneBatch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `groups/${groupId}`);
  }

  // Step 3: Hard-delete all remaining non-owner member documents in small chunks
  // (allowed for group.createdBy once deletedAt is set). Best-effort after Step 2 so
  // a transient network error here never leaves the owner's UI out of sync with the
  // already-tombstoned group; any remaining member also self-deletes when pruning.
  for (let i = 0; i < otherMemberIds.length; i += MEMBER_DELETE_BATCH_SIZE) {
    const chunk = otherMemberIds.slice(i, i + MEMBER_DELETE_BATCH_SIZE);
    const chunkBatch = writeBatch(db);
    for (const memberUid of chunk) {
      chunkBatch.delete(doc(db, 'groups', groupId, 'members', memberUid));
    }
    try {
      await chunkBatch.commit();
    } catch (error) {
      console.warn('Could not finish cleaning up all member docs after group tombstone:', error);
      break;
    }
  }

  return { remainingGroupIds, nextGroupId };
}

export async function pruneDeletedGroups(
  uid: string,
  deletedGroupIds: string[],
  currentGroupIds: string[],
  currentGroupId = '',
): Promise<{ remainingGroupIds: string[]; nextGroupId: string }> {
  if (!db) throw new Error('Firebase is not configured.');
  const uniqueDeleted = normalizeGroupIds(deletedGroupIds);
  const { remainingGroupIds, nextGroupId } = removeGroupIdsFromList(
    currentGroupIds,
    uniqueDeleted,
    currentGroupId,
  );
  if (uniqueDeleted.length === 0) {
    return { remainingGroupIds, nextGroupId };
  }

  const batch = writeBatch(db);
  for (const groupId of uniqueDeleted) {
    // Idempotent self-delete ensures cleanup passes rules even if a member doc remained.
    batch.delete(doc(db, 'groups', groupId, 'members', uid));
  }
  batch.update(doc(db, 'users', uid), {
    groupId: nextGroupId,
    groupIds: remainingGroupIds,
    updatedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
    return { remainingGroupIds, nextGroupId };
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${uid}`);
  }
}

export function subscribeToGroup(
  groupId: string,
  onGroup: (group: FriendGroup | null) => void,
  onError?: (error: Error) => void,
): Unsubscribe {
  if (!db) return () => {};
  const ref = doc(db, 'groups', groupId);
  return onSnapshot(
    ref,
    (snap) => {
      if (!snap.exists()) {
        onGroup(null);
        return;
      }
      const data = snap.data();
      const deletedAtMs = data.deletedAt != null ? toMillis(data.deletedAt) : undefined;
      onGroup({
        id: snap.id,
        name: String(data.name || 'Weather Friends'),
        inviteCode: String(data.inviteCode || ''),
        createdBy: String(data.createdBy || ''),
        createdAtMs: toMillis(data.createdAt),
        ...(deletedAtMs !== undefined ? { deletedAtMs } : {}),
      });
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.GET, `groups/${groupId}`);
      } catch (wrapped) {
        onError?.(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    },
  );
}

export function subscribeToMembers(
  groupId: string,
  onMembers: (members: FriendMember[]) => void,
  onError?: (error: Error) => void,
): Unsubscribe {
  if (!db) return () => {};
  const ref = collection(db, 'groups', groupId, 'members');
  return onSnapshot(
    ref,
    (snap) => {
      const members: FriendMember[] = snap.docs.map((d) => {
        const data = d.data();
        const source =
          data.locationSource === 'gps' || data.locationSource === 'manual'
            ? data.locationSource
            : 'unset';
        return {
          uid: String(data.uid || d.id),
          displayName: String(data.displayName || 'Friend'),
          avatarEmoji: String(data.avatarEmoji || '☀️'),
          photoURL: sanitizePhotoUrl(typeof data.photoURL === 'string' ? data.photoURL : ''),
          role: data.role === 'owner' ? 'owner' : 'member',
          inviteCode: String(data.inviteCode || ''),
          city: String(data.city || ''),
          country: String(data.country || ''),
          lat: typeof data.lat === 'number' ? roundCoord(data.lat) : 0,
          lon: typeof data.lon === 'number' ? roundCoord(data.lon) : 0,
          locationSource: source,
          joinedAtMs: toMillis(data.joinedAt),
          updatedAtMs: toMillis(data.updatedAt),
        };
      });
      onMembers(members);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, `groups/${groupId}/members`);
      } catch (wrapped) {
        onError?.(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    },
  );
}

export async function fetchGroupMemberCount(groupId: string): Promise<number> {
  if (!db) return 0;
  const ref = collection(db, 'groups', groupId, 'members');
  try {
    const snap = await getCountFromServer(ref);
    return snap.data().count;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, `groups/${groupId}/members`);
  }
}

export async function fetchGroupMemberCounts(
  groupIds: string[],
): Promise<Record<string, number>> {
  const uniqueIds = normalizeGroupIds(groupIds);
  if (!db || uniqueIds.length === 0) return {};

  const results = await Promise.allSettled(
    uniqueIds.map((gid) => fetchGroupMemberCount(gid)),
  );
  const counts: Record<string, number> = {};
  results.forEach((result, index) => {
    if (result.status === 'fulfilled') {
      counts[uniqueIds[index]] = result.value;
    }
  });
  return counts;
}
