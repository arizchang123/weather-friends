import type { User } from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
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

const INVITE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

export function generateInviteCode(length = 6): string {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let code = '';
  for (let i = 0; i < length; i += 1) {
    code += INVITE_ALPHABET[bytes[i] % INVITE_ALPHABET.length];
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
  return clean;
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

function sanitizePhotoUrl(raw?: string | null): string {
  if (!raw) return '';
  const trimmed = raw.trim().slice(0, 512);
  return trimmed.startsWith('https://') ? trimmed : '';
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
      return {
        uid: user.uid,
        displayName: String(data.displayName || defaultDisplayName(user)),
        avatarEmoji: String(data.avatarEmoji || '☀️'),
        photoURL: sanitizePhotoUrl(typeof data.photoURL === 'string' ? data.photoURL : ''),
        groupId: typeof data.groupId === 'string' ? data.groupId : '',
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
      tempUnit: fallbackTempUnit,
      updatedAtMs: Date.now(),
    };

    await setDoc(ref, {
      uid: fresh.uid,
      displayName: fresh.displayName,
      avatarEmoji: fresh.avatarEmoji,
      photoURL: fresh.photoURL || '',
      groupId: '',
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
 * Computes the server-safe group ID to subscribe to when `users/{uid}` updates.
 *
 * Firestore emits local optimistic snapshots (`hasPendingWrites: true`) synchronously
 * as soon as `writeBatch().commit()` starts, before the server commits
 * `groups/{groupId}/members/{uid}`. Subscribing to a new group during that window
 * hits `PERMISSION_DENIED` on the server and permanently terminates the listener.
 */
export function resolveConfirmedGroupId(
  currentConfirmedGroupId: string,
  nextProfileGroupId: string,
  hasPendingWrites: boolean,
): string {
  if (!hasPendingWrites) {
    return nextProfileGroupId;
  }
  return nextProfileGroupId === currentConfirmedGroupId ? currentConfirmedGroupId : '';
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
      onProfile(
        {
          uid,
          displayName: String(data.displayName || 'Friend'),
          avatarEmoji: String(data.avatarEmoji || '☀️'),
          photoURL: sanitizePhotoUrl(typeof data.photoURL === 'string' ? data.photoURL : ''),
          groupId: typeof data.groupId === 'string' ? data.groupId : '',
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
): Promise<{ groupId: string; groupName: string; inviteCode: string }> {
  if (!db) throw new Error('Firebase is not configured.');

  const initialLocation = options?.initialLocation;
  const groupName = rawGroupName.trim().slice(0, 40) || 'Weather Friends';
  const groupRef = doc(collection(db, 'groups'));
  const groupId = groupRef.id;
  const inviteCode = generateInviteCode(6);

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
  // Clean up previous group membership atomically when switching groups.
  if (profile.groupId && profile.groupId !== groupId) {
    batch.delete(doc(db, 'groups', profile.groupId, 'members', user.uid));
  }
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
      tempUnit: profile.tempUnit,
      updatedAt: serverTimestamp(),
    },
    { merge: true },
  );

  options?.onBeforeCommit?.();

  try {
    await batch.commit();
    return { groupId, groupName, inviteCode };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `groups/${groupId}`);
  }
}

export async function joinFriendGroupByCode(
  user: User,
  profile: UserProfile,
  rawCode: string,
  options?: GroupMutationOptions,
): Promise<{ groupId: string; groupName: string }> {
  if (!db) throw new Error('Firebase is not configured.');

  const initialLocation = options?.initialLocation;
  const code = normalizeInviteCode(rawCode);
  if (!/^[A-Z0-9]{6,8}$/.test(code)) {
    throw new Error('Enter a valid 6-character invite code.');
  }

  let inviteSnap;
  try {
    inviteSnap = await getDoc(doc(db, 'invites', code));
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `invites/${code}`);
  }

  if (!inviteSnap.exists()) {
    throw new Error('Invite code not found. Double-check the code with your friend.');
  }

  const inviteData = inviteSnap.data();
  const groupId = String(inviteData.groupId || '');
  const groupName = String(inviteData.groupName || 'Weather Friends');
  if (!groupId) {
    throw new Error('This invite code is no longer valid.');
  }

  if (profile.groupId === groupId) {
    return { groupId, groupName };
  }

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
  // Remove previous group membership atomically so former group access is revoked and rejoin stays clean.
  if (profile.groupId && profile.groupId !== groupId) {
    batch.delete(doc(db, 'groups', profile.groupId, 'members', user.uid));
  }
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
      tempUnit: profile.tempUnit,
      updatedAt: serverTimestamp(),
    },
    { merge: true },
  );

  options?.onBeforeCommit?.();

  try {
    await batch.commit();
    return { groupId, groupName };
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

export async function updateMemberProfile(
  uid: string,
  groupId: string | null,
  patch: { displayName: string; avatarEmoji: string },
): Promise<void> {
  if (!db) throw new Error('Firebase is not configured.');

  const displayName = patch.displayName.trim().slice(0, 40) || 'Friend';
  const avatarEmoji = patch.avatarEmoji.trim().slice(0, 16) || '☀️';

  const batch = writeBatch(db);
  batch.update(doc(db, 'users', uid), {
    displayName,
    avatarEmoji,
    updatedAt: serverTimestamp(),
  });
  if (groupId) {
    batch.update(doc(db, 'groups', groupId, 'members', uid), {
      displayName,
      avatarEmoji,
      updatedAt: serverTimestamp(),
    });
  }

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${uid}`);
  }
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

export async function leaveFriendGroup(uid: string, groupId: string): Promise<void> {
  if (!db) throw new Error('Firebase is not configured.');
  const batch = writeBatch(db);
  batch.delete(doc(db, 'groups', groupId, 'members', uid));
  batch.update(doc(db, 'users', uid), {
    groupId: '',
    updatedAt: serverTimestamp(),
  });
  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `groups/${groupId}/members/${uid}`);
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
      onGroup({
        id: snap.id,
        name: String(data.name || 'Weather Friends'),
        inviteCode: String(data.inviteCode || ''),
        createdBy: String(data.createdBy || ''),
        createdAtMs: toMillis(data.createdAt),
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
