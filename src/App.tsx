import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  ChevronDown,
  Loader2,
  LogIn,
  MapPinOff,
  Navigation,
  Plus,
  RefreshCw,
  Settings,
  UserPlus,
  X,
} from 'lucide-react';
import { AnimatePresence, LayoutGroup } from 'motion/react';
import * as m from 'motion/react-m';
import type {
  CoarseLocation,
  FriendGroup,
  FriendMember,
  SortMode,
  TempUnit,
  UserProfile,
  WeatherSnapshot,
} from './types';
import { auth, isFirebaseConfigured, signInWithGoogle, signOutUser } from './lib/firebase';
import {
  applyGeolocationPermissionEvent,
  applyLocationLookupFailure,
  applyLocationLookupSuccess,
  cellKeyFor,
  GeolocationLookupError,
  getGeolocationPermissionState,
  INITIAL_LOCATION_PERMISSION_STATUS,
  requestForegroundCity,
  resolveLocationDisabledPillState,
  shouldProbeLocationOnReturn,
  subscribeGeolocationPermission,
  type GeolocationFailureReason,
  type LocationPermissionStatusState,
} from './lib/geo';
import {
  createFriendGroup,
  deleteFriendGroup,
  ensureUserProfile,
  fetchGroupMemberCounts,
  formatInviteCodeDisplay,
  generateInviteCode,
  joinFriendGroupByCode,
  leaveFriendGroup,
  MAX_GROUPS_PER_USER,
  normalizeInviteCode,
  pruneDeletedGroups,
  resolveActiveGroupId,
  resolveConfirmedGroupIds,
  subscribeToGroup,
  subscribeToMembers,
  subscribeToUserProfile,
  updateMemberLocationAcrossGroups,
  updateUserTempUnit,
} from './lib/groupStore';
import {
  createDemoMembers,
  createInitialDemoMembersByGroup,
  DEMO_GROUPS,
  DEMO_SELF_UID,
} from './lib/demoData';
import {
  getIsTwoColumnLayout,
  splitIntoColumns,
  subscribeTwoColumnLayout,
} from './lib/cardColumns';
import {
  groupMembersByCity,
  resolveGroupWeather,
  sortCityGroups,
  type CityWeatherGroup,
} from './lib/cityCards';
import {
  BANNER_TRANSITION,
  CARD_LAYOUT_SPRING,
  PILL_SPRING,
  TOAST_ENTER_TRANSITION,
  TOAST_EXIT_TRANSITION,
} from './lib/motion';
import {
  fetchBatchedWeather,
  getAllCachedWeatherSnapshots,
  WEATHER_CACHE_TTL_MS,
} from './lib/weather';
import { installViewportGuard } from './lib/viewportGuard';
import { FriendCard } from './components/FriendCard';
import { GroupsDrawer, type GroupsDrawerInitialView } from './components/GroupsDrawer';
import { GroupSheet } from './components/GroupSheet';
import { LocationHelpSheet } from './components/LocationHelpSheet';
import { SettingsSheet } from './components/SettingsSheet';
import { SignInPrompt } from './components/SignInPrompt';

const UNIT_STORAGE_KEY = 'weather_friends_unit_v1';
const SORT_STORAGE_KEY = 'weather_friends_sort_v1';
const ACTIVE_GROUP_STORAGE_KEY = 'weather_friends_active_group_v1';
const DEMO_SELF_STORAGE_KEY = 'weather_friends_demo_self_v1';
const SYNC_DISMISSED_KEY = 'weather_friends_sync_dismissed_v1';
const GROUP_SYNC_RETRY_DELAYS_MS = [400, 1200] as const;
const RESUME_SYNC_COOLDOWN_MS = 60 * 1000;
const SAME_CITY_TOUCH_MS = 10 * 60 * 1000;

const SORT_OPTIONS: Array<{ id: SortMode; label: string }> = [
  { id: 'warmest', label: 'Warmest' },
  { id: 'coldest', label: 'Coldest' },
];

function loadSavedUnit(): TempUnit {
  try {
    return window.localStorage.getItem(UNIT_STORAGE_KEY) === 'C' ? 'C' : 'F';
  } catch {
    return 'F';
  }
}

function loadSavedSort(): SortMode {
  try {
    const val = window.localStorage.getItem(SORT_STORAGE_KEY);
    if (val === 'warmest' || val === 'coldest') {
      return val;
    }
  } catch {
    // ignore
  }
  return 'warmest';
}

function loadSavedActiveGroupId(): string {
  try {
    return window.localStorage.getItem(ACTIVE_GROUP_STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

function saveActiveGroupId(groupId: string): void {
  try {
    if (groupId) {
      window.localStorage.setItem(ACTIVE_GROUP_STORAGE_KEY, groupId);
    } else {
      window.localStorage.removeItem(ACTIVE_GROUP_STORAGE_KEY);
    }
  } catch {
    // ignore
  }
}

function applySavedDemoSelf(members: FriendMember[]): FriendMember[] {
  try {
    const raw = window.localStorage.getItem(DEMO_SELF_STORAGE_KEY);
    if (!raw) return members;
    const saved = JSON.parse(raw) as Partial<FriendMember>;
    return members.map((member) =>
      member.uid === DEMO_SELF_UID
        ? {
            ...member,
            displayName:
              typeof saved.displayName === 'string' && saved.displayName.trim()
                ? saved.displayName.slice(0, 40)
                : member.displayName,
            avatarEmoji:
              typeof saved.avatarEmoji === 'string' && saved.avatarEmoji.trim()
                ? saved.avatarEmoji.slice(0, 16)
                : member.avatarEmoji,
            city: typeof saved.city === 'string' && saved.city ? saved.city : member.city,
            country:
              typeof saved.country === 'string' && saved.country ? saved.country : member.country,
            lat: typeof saved.lat === 'number' ? saved.lat : member.lat,
            lon: typeof saved.lon === 'number' ? saved.lon : member.lon,
            locationSource:
              saved.locationSource === 'gps' || saved.locationSource === 'manual'
                ? saved.locationSource
                : member.locationSource,
            updatedAtMs:
              typeof saved.updatedAtMs === 'number' ? saved.updatedAtMs : member.updatedAtMs,
          }
        : member,
    );
  } catch {
    return members;
  }
}

function loadInitialDemoMembersByGroup(): Record<string, FriendMember[]> {
  const base = createInitialDemoMembersByGroup();
  const next: Record<string, FriendMember[]> = {};
  for (const [groupId, members] of Object.entries(base)) {
    next[groupId] = applySavedDemoSelf(members);
  }
  return next;
}

function readInviteCodeFromUrl(): string {
  const params = new URLSearchParams(window.location.search);
  const raw = params.get('join') || params.get('code') || '';
  const clean = normalizeInviteCode(raw);
  return clean.length >= 6 ? clean : '';
}

function clearInviteCodeFromUrl(): void {
  const url = new URL(window.location.href);
  if (url.searchParams.has('join') || url.searchParams.has('code')) {
    url.searchParams.delete('join');
    url.searchParams.delete('code');
    window.history.replaceState({}, '', url.pathname + url.search + url.hash);
  }
}

function parseCoordsFromSignature(signature: string): Array<{ lat: number; lon: number }> {
  if (!signature) return [];
  return signature.split('|').map((key) => {
    const [latStr, lonStr] = key.split(',');
    return { lat: Number(latStr), lon: Number(lonStr) };
  });
}

function areStringArraysEqual(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function omitKeys<T>(record: Record<string, T>, keys: string[]): Record<string, T> {
  let changed = false;
  for (const key of keys) {
    if (key in record) {
      changed = true;
      break;
    }
  }
  if (!changed) return record;
  const next = { ...record };
  for (const key of keys) {
    delete next[key];
  }
  return next;
}

export function App() {
  const [unit, setUnit] = useState<TempUnit>(loadSavedUnit);
  const [sortMode, setSortMode] = useState<SortMode>(loadSavedSort);
  const [now, setNow] = useState<Date>(() => new Date());

  // Auth & live Firestore state
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(!isFirebaseConfigured);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [confirmedGroupIds, setConfirmedGroupIds] = useState<string[]>([]);
  const [selectedGroupId, setSelectedGroupId] = useState<string>(loadSavedActiveGroupId);
  const [profileLoadedForUid, setProfileLoadedForUid] = useState('');
  const [liveGroupsById, setLiveGroupsById] = useState<Record<string, FriendGroup>>({});
  const [liveGroupErrorsById, setLiveGroupErrorsById] = useState<Record<string, string>>({});
  const [liveGroupLoadedIds, setLiveGroupLoadedIds] = useState<Record<string, true>>({});
  const [deletedLiveGroupsById, setDeletedLiveGroupsById] = useState<Record<string, string>>({});
  const [liveMembersByGroupId, setLiveMembersByGroupId] = useState<Record<string, FriendMember[]>>(
    {},
  );
  const [liveMemberCountsByGroupId, setLiveMemberCountsByGroupId] = useState<
    Record<string, number>
  >({});
  const [groupSyncAttempt, setGroupSyncAttempt] = useState(0);
  const [isGroupMutating, setIsGroupMutating] = useState(false);
  const [showSampleWithLive, setShowSampleWithLive] = useState(false);

  const activeProfileUnsubRef = useRef<(() => void) | null>(null);
  const activeGroupUnsubsRef = useRef<Map<string, () => void>>(new Map());
  const activeMembersUnsubRef = useRef<(() => void) | null>(null);
  const pendingGroupMutationRef = useRef(false);
  const pruningDeletedGroupsRef = useRef(false);

  // Preview state (used automatically when Firebase is unconfigured, or on explicit preview opt-in)
  const [previewOverride, setPreviewOverride] = useState(false);
  const [demoGroups, setDemoGroups] = useState<FriendGroup[]>(() => DEMO_GROUPS);
  const [demoActiveGroupId, setDemoActiveGroupId] = useState<string>(() => DEMO_GROUPS[0].id);
  const [demoMembersByGroup, setDemoMembersByGroup] = useState<Record<string, FriendMember[]>>(
    loadInitialDemoMembersByGroup,
  );

  // Weather snapshots keyed by rounded coordinate cell ("37.8,-122.4"), hydrated immediately from cache
  const [weatherByCell, setWeatherByCell] = useState<Record<string, WeatherSnapshot>>(
    getAllCachedWeatherSnapshots,
  );
  const [completedWeatherRequestKey, setCompletedWeatherRequestKey] = useState('');
  const [weatherStats, setWeatherStats] = useState<{
    uniqueCells: number;
    usedStaleFallback: boolean;
  } | null>(null);

  // Automatic app-open & foreground-resume sync state
  const [openSyncEpoch, setOpenSyncEpoch] = useState(1);
  const lastOpenTriggerAtRef = useRef<number>(0);
  const completedWeatherEpochRef = useRef<number>(0);
  const lastWeatherFreshAtRef = useRef<number>(0);
  const attemptedLocationKeyRef = useRef<string>('');
  const hasGroupSyncErrorRef = useRef<boolean>(false);
  const recoveringLocationRef = useRef<boolean>(false);
  const quickLocatingRef = useRef<boolean>(false);
  const locationLookupSeqRef = useRef<number>(0);
  const [settledLocationKey, setSettledLocationKey] = useState('');
  const [locationStatus, setLocationStatus] = useState<LocationPermissionStatusState>(
    INITIAL_LOCATION_PERMISSION_STATUS,
  );
  const locationStatusRef = useRef<LocationPermissionStatusState>(
    INITIAL_LOCATION_PERMISSION_STATUS,
  );
  const [geoAutoFailedKey, setGeoAutoFailedKey] = useState('');

  // Sheets, prompts, and subtle feedback
  const [pendingJoinCode, setPendingJoinCode] = useState<string>(readInviteCodeFromUrl);
  const [dismissedUrlJoin, setDismissedUrlJoin] = useState(false);
  const [groupsDrawerState, setGroupsDrawerState] = useState<{
    open: boolean;
    initialView: GroupsDrawerInitialView;
  }>(() => ({
    open: Boolean(readInviteCodeFromUrl() && !isFirebaseConfigured),
    initialView: readInviteCodeFromUrl() ? 'join' : 'list',
  }));
  const [groupSheetOpen, setGroupSheetOpen] = useState(false);
  const [settingsSheetOpen, setSettingsSheetOpen] = useState(false);
  const [locationHelpOpen, setLocationHelpOpen] = useState(false);
  const locationHelpOpenRef = useRef(false);
  const [locationHelpError, setLocationHelpError] = useState<string | null>(null);
  const [syncPromptDismissed, setSyncPromptDismissed] = useState<boolean>(() => {
    try {
      return window.sessionStorage.getItem(SYNC_DISMISSED_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [quickLocating, setQuickLocating] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const notify = useCallback((message: string) => {
    setToast(message);
    if (toastTimerRef.current) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
    }, 2600);
  }, []);

  const detachProfileListener = useCallback(() => {
    activeProfileUnsubRef.current?.();
    activeProfileUnsubRef.current = null;
  }, []);

  const detachMembersListener = useCallback(() => {
    activeMembersUnsubRef.current?.();
    activeMembersUnsubRef.current = null;
  }, []);

  const detachAllGroupListeners = useCallback(() => {
    for (const unsub of activeGroupUnsubsRef.current.values()) {
      unsub();
    }
    activeGroupUnsubsRef.current.clear();
  }, []);

  const detachGroupListener = useCallback((groupId: string) => {
    const unsub = activeGroupUnsubsRef.current.get(groupId);
    if (unsub) {
      unsub();
      activeGroupUnsubsRef.current.delete(groupId);
    }
  }, []);

  const openGroupsDrawer = useCallback((initialView: GroupsDrawerInitialView = 'list') => {
    setGroupsDrawerState({ open: true, initialView });
  }, []);

  const triggerOpenSync = useCallback((options?: { bypassCooldown?: boolean }) => {
    const nowMs = Date.now();
    setNow(new Date(nowMs));
    if (
      !options?.bypassCooldown &&
      lastOpenTriggerAtRef.current > 0 &&
      nowMs - lastOpenTriggerAtRef.current < RESUME_SYNC_COOLDOWN_MS
    ) {
      return;
    }
    lastOpenTriggerAtRef.current = nowMs;
    setOpenSyncEpoch((prev) => prev + 1);
    if (hasGroupSyncErrorRef.current) {
      setLiveGroupErrorsById({});
      setGroupSyncAttempt((n) => n + 1);
    }
  }, []);

  // Automatically re-sync when the app/PWA returns to foreground, restores from bfcache, or reconnects
  useEffect(() => {
    lastOpenTriggerAtRef.current = Date.now();
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        triggerOpenSync();
      }
    };
    const handlePageShow = (event: PageTransitionEvent) => {
      if (event.persisted) {
        triggerOpenSync();
      }
    };
    const handleOnline = () => {
      triggerOpenSync({ bypassCooldown: true });
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pageshow', handlePageShow);
    window.addEventListener('online', handleOnline);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pageshow', handlePageShow);
      window.removeEventListener('online', handleOnline);
    };
  }, [triggerOpenSync]);

  // Recover cleanly from iOS WebKit horizontal viewport drift after keyboard blur or orientation change
  useEffect(() => installViewportGuard(), []);

  // Keep local clocks fresh every 30s and auto-refresh weather if left open past cache TTL
  useEffect(() => {
    const timer = window.setInterval(() => {
      const nowDate = new Date();
      const nowMs = nowDate.getTime();
      setNow(nowDate);
      if (
        document.visibilityState === 'visible' &&
        navigator.onLine !== false &&
        lastWeatherFreshAtRef.current > 0 &&
        nowMs - lastWeatherFreshAtRef.current >= WEATHER_CACHE_TTL_MS &&
        nowMs - lastOpenTriggerAtRef.current >= WEATHER_CACHE_TTL_MS
      ) {
        triggerOpenSync({ bypassCooldown: true });
      }
    }, 30_000);
    return () => window.clearInterval(timer);
  }, [triggerOpenSync]);

  // Auth listener (only when Firebase Spark config is present)
  useEffect(() => {
    if (!auth) return;

    let cancelled = false;
    let currentAuthUid = '';

    const authUnsub = onAuthStateChanged(auth, async (nextUser) => {
      detachProfileListener();
      detachAllGroupListeners();
      detachMembersListener();
      pendingGroupMutationRef.current = false;
      pruningDeletedGroupsRef.current = false;
      setIsGroupMutating(false);
      currentAuthUid = nextUser?.uid ?? '';
      setUser(nextUser);

      if (!nextUser) {
        setProfile(null);
        setConfirmedGroupIds([]);
        setProfileLoadedForUid('');
        setPreviewOverride(false);
        setLiveGroupsById({});
        setLiveGroupErrorsById({});
        setLiveGroupLoadedIds({});
        setDeletedLiveGroupsById({});
        setLiveMembersByGroupId({});
        setLiveMemberCountsByGroupId({});
        attemptedLocationKeyRef.current = '';
        setSettledLocationKey('');
        setGeoAutoFailedKey('');
        locationLookupSeqRef.current += 1;
        const currentLocationStatus = locationStatusRef.current;
        const nextLocationStatus: LocationPermissionStatusState =
          currentLocationStatus.verifiedGranted
            ? currentLocationStatus
            : currentLocationStatus.permissionState === 'denied'
              ? {
                  permissionState: 'denied',
                  geoPermissionDenied: currentLocationStatus.geoPermissionDenied,
                  autoLocationFailedReason: 'denied',
                  verifiedGranted: false,
                }
              : {
                  ...currentLocationStatus,
                  geoPermissionDenied: false,
                  autoLocationFailedReason: null,
                };
        locationStatusRef.current = nextLocationStatus;
        setLocationStatus(nextLocationStatus);
        locationHelpOpenRef.current = false;
        setLocationHelpOpen(false);
        setLocationHelpError(null);
        setAuthReady(true);
        return;
      }

      setPreviewOverride(false);

      try {
        const ensured = await ensureUserProfile(nextUser, loadSavedUnit());
        if (cancelled || currentAuthUid !== nextUser.uid) return;
        setProfile(ensured);
        setConfirmedGroupIds(ensured.groupIds);
        setUnit(ensured.tempUnit);
        activeProfileUnsubRef.current = subscribeToUserProfile(
          nextUser.uid,
          (updated, meta) => {
            if (!updated) return;
            setProfile(updated);
            if (pendingGroupMutationRef.current) return;
            setConfirmedGroupIds((prev) => {
              const next = resolveConfirmedGroupIds(prev, updated.groupIds, meta.hasPendingWrites);
              return areStringArraysEqual(prev, next) ? prev : next;
            });
          },
          () => {
            notify('Could not sync your profile.');
          },
        );
      } catch {
        if (!cancelled && currentAuthUid === nextUser.uid) {
          notify('Signed in, but could not load profile.');
        }
      } finally {
        if (!cancelled && currentAuthUid === nextUser.uid) {
          setProfileLoadedForUid(nextUser.uid);
          setAuthReady(true);
        }
      }
    });

    return () => {
      cancelled = true;
      detachProfileListener();
      detachAllGroupListeners();
      detachMembersListener();
      authUnsub();
    };
  }, [detachAllGroupListeners, detachMembersListener, detachProfileListener, notify]);

  const activeGroupId = useMemo(
    () =>
      user
        ? resolveActiveGroupId(confirmedGroupIds, selectedGroupId, profile?.groupId || '')
        : '',
    [user, confirmedGroupIds, selectedGroupId, profile?.groupId],
  );

  const activeGroupIdRef = useRef(activeGroupId);
  const confirmedGroupIdsRef = useRef(confirmedGroupIds);
  const pendingJoinCodeRef = useRef(pendingJoinCode);
  const handledUrlJoinRef = useRef(false);

  // Realtime metadata listeners for all server-confirmed groups (up to 5 tiny docs)
  const confirmedGroupIdsKey = confirmedGroupIds.join('|');
  useEffect(() => {
    detachAllGroupListeners();
    if (!user || !confirmedGroupIdsKey) return;

    const ids = confirmedGroupIdsKey.split('|').filter(Boolean);
    let cancelled = false;

    for (const gid of ids) {
      let retryTimer: number | null = null;
      let retryCount = 0;
      let unsub: (() => void) | null = null;

      const cleanupGroup = () => {
        if (retryTimer !== null) {
          window.clearTimeout(retryTimer);
          retryTimer = null;
        }
        unsub?.();
        unsub = null;
      };

      const attach = () => {
        if (cancelled) return;
        unsub?.();
        unsub = subscribeToGroup(
          gid,
          (group) => {
            if (cancelled) return;
            retryCount = 0;
            if (group?.deletedAtMs) {
              cleanupGroup();
              activeGroupUnsubsRef.current.delete(gid);
              if (activeGroupIdRef.current === gid) {
                detachMembersListener();
              }
              setDeletedLiveGroupsById((prev) =>
                prev[gid] === group.name ? prev : { ...prev, [gid]: group.name },
              );
              setLiveGroupsById((prev) => omitKeys(prev, [gid]));
              setLiveGroupErrorsById((prev) => omitKeys(prev, [gid]));
              return;
            }
            setLiveGroupsById((prev) => {
              if (group) {
                return { ...prev, [gid]: group };
              }
              return omitKeys(prev, [gid]);
            });
            setLiveGroupErrorsById((prev) => omitKeys(prev, [gid]));
            setLiveGroupLoadedIds((prev) => (prev[gid] ? prev : { ...prev, [gid]: true }));
            if (
              group &&
              pendingJoinCodeRef.current &&
              group.inviteCode === pendingJoinCodeRef.current &&
              !handledUrlJoinRef.current
            ) {
              handledUrlJoinRef.current = true;
              clearInviteCodeFromUrl();
              setPendingJoinCode('');
              setDismissedUrlJoin(true);
              if (gid !== activeGroupIdRef.current) {
                setSelectedGroupId(gid);
                saveActiveGroupId(gid);
                setShowSampleWithLive(false);
                notify(`Switched to ${group.name}`);
              }
            }
          },
          () => {
            if (cancelled) return;
            unsub?.();
            unsub = null;
            if (retryCount < GROUP_SYNC_RETRY_DELAYS_MS.length) {
              const delay = GROUP_SYNC_RETRY_DELAYS_MS[retryCount];
              retryCount += 1;
              retryTimer = window.setTimeout(attach, delay);
              return;
            }
            setLiveGroupErrorsById((prev) => ({
              ...prev,
              [gid]: 'Could not sync group details.',
            }));
            setLiveGroupLoadedIds((prev) => (prev[gid] ? prev : { ...prev, [gid]: true }));
            if (activeGroupIdRef.current === gid) {
              notify('Could not sync group details.');
            }
          },
        );
      };

      activeGroupUnsubsRef.current.set(gid, cleanupGroup);
      attach();
    }

    return () => {
      cancelled = true;
      detachAllGroupListeners();
    };
  }, [
    user,
    confirmedGroupIdsKey,
    groupSyncAttempt,
    detachAllGroupListeners,
    detachMembersListener,
    notify,
  ]);

  const isActiveGroupDeleted = Boolean(activeGroupId && deletedLiveGroupsById[activeGroupId]);

  const pendingDeletedGroupIds = useMemo(
    () => confirmedGroupIds.filter((id) => Boolean(deletedLiveGroupsById[id])),
    [confirmedGroupIds, deletedLiveGroupsById],
  );
  const pendingDeletedGroupIdsKey = pendingDeletedGroupIds.join('|');

  // Automatically remove owner-deleted groups from this user's profile so stale slots clear cleanly
  useEffect(() => {
    if (!user || !pendingDeletedGroupIdsKey) return;
    if (isGroupMutating || pendingGroupMutationRef.current || pruningDeletedGroupsRef.current) {
      return;
    }

    const deletedIds = pendingDeletedGroupIdsKey.split('|').filter(Boolean);
    if (deletedIds.length === 0) return;

    const deletedNames = deletedIds
      .map((id) => deletedLiveGroupsById[id])
      .filter((name): name is string => Boolean(name));
    const previousConfirmedIds = confirmedGroupIdsRef.current;
    const activeWasDeleted = deletedIds.includes(activeGroupIdRef.current);

    pruningDeletedGroupsRef.current = true;
    pendingGroupMutationRef.current = true;
    for (const gid of deletedIds) {
      detachGroupListener(gid);
    }
    if (activeWasDeleted) {
      detachMembersListener();
      setGroupSheetOpen(false);
    }

    void pruneDeletedGroups(user.uid, deletedIds, previousConfirmedIds, profile?.groupId || '')
      .then((result) => {
        setLiveGroupsById((prev) => omitKeys(prev, deletedIds));
        setLiveGroupErrorsById((prev) => omitKeys(prev, deletedIds));
        setLiveGroupLoadedIds((prev) => omitKeys(prev, deletedIds));
        setLiveMembersByGroupId((prev) => omitKeys(prev, deletedIds));
        setLiveMemberCountsByGroupId((prev) => omitKeys(prev, deletedIds));
        setDeletedLiveGroupsById((prev) => omitKeys(prev, deletedIds));
        setConfirmedGroupIds(result.remainingGroupIds);
        if (activeWasDeleted) {
          setSelectedGroupId(result.nextGroupId);
          saveActiveGroupId(result.nextGroupId);
          setShowSampleWithLive(false);
        }
        if (deletedNames.length === 1) {
          notify(`${deletedNames[0]} was deleted by its owner`);
        } else if (deletedNames.length > 1) {
          notify(`${deletedNames.length} groups were deleted by their owners`);
        }
      })
      .catch(() => {
        setDeletedLiveGroupsById((prev) => omitKeys(prev, deletedIds));
        setLiveGroupErrorsById((prev) => {
          const next = { ...prev };
          for (const gid of deletedIds) {
            next[gid] = 'This group was deleted, but we could not finish removing it.';
          }
          return next;
        });
        setLiveGroupLoadedIds((prev) => {
          const next = { ...prev };
          for (const gid of deletedIds) {
            next[gid] = true;
          }
          return next;
        });
      })
      .finally(() => {
        pruningDeletedGroupsRef.current = false;
        pendingGroupMutationRef.current = false;
      });
  }, [
    user,
    pendingDeletedGroupIdsKey,
    deletedLiveGroupsById,
    isGroupMutating,
    profile?.groupId,
    detachGroupListener,
    detachMembersListener,
    notify,
  ]);

  // Members realtime listener (strictly for the currently active group to keep Spark reads minimal)
  useEffect(() => {
    detachMembersListener();
    if (!user || !activeGroupId || isActiveGroupDeleted) return;

    let cancelled = false;
    let membersRetryTimer: number | null = null;
    let membersRetryCount = 0;
    let unsubMembers: (() => void) | null = null;

    const cleanup = () => {
      cancelled = true;
      if (membersRetryTimer !== null) {
        window.clearTimeout(membersRetryTimer);
        membersRetryTimer = null;
      }
      unsubMembers?.();
      unsubMembers = null;
    };

    activeMembersUnsubRef.current = cleanup;

    const attachMembers = () => {
      if (cancelled) return;
      unsubMembers?.();
      unsubMembers = subscribeToMembers(
        activeGroupId,
        (members) => {
          if (cancelled) return;
          membersRetryCount = 0;
          setLiveMembersByGroupId((prev) => ({ ...prev, [activeGroupId]: members }));
          setLiveMemberCountsByGroupId((prev) =>
            prev[activeGroupId] === members.length
              ? prev
              : { ...prev, [activeGroupId]: members.length },
          );
        },
        () => {
          if (cancelled) return;
          unsubMembers?.();
          unsubMembers = null;
          if (membersRetryCount < GROUP_SYNC_RETRY_DELAYS_MS.length) {
            const delay = GROUP_SYNC_RETRY_DELAYS_MS[membersRetryCount];
            membersRetryCount += 1;
            membersRetryTimer = window.setTimeout(attachMembers, delay);
            return;
          }
          notify('Could not sync friend locations.');
        },
      );
    };

    attachMembers();

    return () => {
      if (activeMembersUnsubRef.current === cleanup) {
        activeMembersUnsubRef.current = null;
      }
      cleanup();
    };
  }, [user, activeGroupId, isActiveGroupDeleted, groupSyncAttempt, detachMembersListener, notify]);

  const liveGroups = useMemo<FriendGroup[]>(
    () =>
      confirmedGroupIds
        .map((id) => liveGroupsById[id])
        .filter((group): group is FriendGroup => Boolean(group)),
    [confirmedGroupIds, liveGroupsById],
  );
  const liveGroup = activeGroupId ? (liveGroupsById[activeGroupId] ?? null) : null;
  const groupSyncError = activeGroupId ? (liveGroupErrorsById[activeGroupId] ?? null) : null;
  const liveMembers = useMemo(
    () => (activeGroupId ? (liveMembersByGroupId[activeGroupId] ?? []) : []),
    [activeGroupId, liveMembersByGroupId],
  );

  const isAuthChecking = isFirebaseConfigured && !authReady;
  const isLiveSignedIn = Boolean(isFirebaseConfigured && user);
  const isProfileLoading = Boolean(isLiveSignedIn && profileLoadedForUid !== user?.uid);
  const isGroupLoading = Boolean(
    isLiveSignedIn &&
      !isProfileLoading &&
      activeGroupId &&
      (!liveGroupLoadedIds[activeGroupId] || isActiveGroupDeleted),
  );
  const allConfirmedGroupsLoaded = useMemo(
    () => confirmedGroupIds.every((id) => Boolean(liveGroupLoadedIds[id])),
    [confirmedGroupIds, liveGroupLoadedIds],
  );
  const isSessionLoading = isAuthChecking || isProfileLoading || isGroupLoading;
  const showSignInGate = Boolean(isFirebaseConfigured && authReady && !user && !previewOverride);
  const isPreviewMode = Boolean(!isLiveSignedIn && (!isFirebaseConfigured || previewOverride));

  const inactiveConfirmedGroupIdsKey = useMemo(
    () => confirmedGroupIds.filter((id) => id !== activeGroupId).join('|'),
    [confirmedGroupIds, activeGroupId],
  );
  const loadedCountsKeyRef = useRef('');

  const existingPendingGroup = useMemo(() => {
    if (!isLiveSignedIn || !pendingJoinCode) return null;
    return liveGroups.find((g) => g.inviteCode === pendingJoinCode) ?? null;
  }, [isLiveSignedIn, pendingJoinCode, liveGroups]);
  const alreadyInPendingGroup = Boolean(existingPendingGroup);
  const effectivePendingJoinCode = alreadyInPendingGroup ? '' : pendingJoinCode;

  const autoOpenUrlJoinDrawer = Boolean(
    isLiveSignedIn &&
      !isProfileLoading &&
      !isGroupLoading &&
      allConfirmedGroupsLoaded &&
      effectivePendingJoinCode &&
      !dismissedUrlJoin,
  );
  const isGroupsDrawerOpen = groupsDrawerState.open || autoOpenUrlJoinDrawer;
  const groupsDrawerInitialView: GroupsDrawerInitialView = groupsDrawerState.open
    ? groupsDrawerState.initialView
    : confirmedGroupIds.length >= MAX_GROUPS_PER_USER
      ? 'list'
      : 'join';

  // Fetch server-side member counts for inactive groups (1 aggregation read per group)
  // when memberships change and whenever the Groups drawer opens.
  useEffect(() => {
    if (!isLiveSignedIn || !inactiveConfirmedGroupIdsKey) {
      loadedCountsKeyRef.current = '';
      return;
    }
    if (!isGroupsDrawerOpen && loadedCountsKeyRef.current === inactiveConfirmedGroupIdsKey) {
      return;
    }
    const ids = inactiveConfirmedGroupIdsKey.split('|').filter(Boolean);
    let cancelled = false;
    void fetchGroupMemberCounts(ids).then((counts) => {
      if (cancelled) return;
      loadedCountsKeyRef.current = inactiveConfirmedGroupIdsKey;
      if (Object.keys(counts).length === 0) return;
      setLiveMemberCountsByGroupId((prev) => ({ ...prev, ...counts }));
    });
    return () => {
      cancelled = true;
    };
  }, [isLiveSignedIn, inactiveConfirmedGroupIdsKey, isGroupsDrawerOpen]);

  // Clean up redundant ?join= param if the signed-in user is already in that group.
  useEffect(() => {
    if (alreadyInPendingGroup) {
      clearInviteCodeFromUrl();
    }
  }, [alreadyInPendingGroup]);

  const demoActiveGroup = useMemo(
    () => demoGroups.find((g) => g.id === demoActiveGroupId) ?? demoGroups[0] ?? null,
    [demoGroups, demoActiveGroupId],
  );
  const demoMembers = useMemo(
    () => (demoActiveGroup ? (demoMembersByGroup[demoActiveGroup.id] ?? []) : []),
    [demoActiveGroup, demoMembersByGroup],
  );

  const availableGroups = isPreviewMode ? demoGroups : liveGroups;
  const activeGroup = isPreviewMode ? demoActiveGroup : liveGroup;
  const effectiveActiveGroupId = activeGroup?.id ?? '';

  const memberCountsByGroupId = useMemo<Record<string, number>>(() => {
    if (isPreviewMode) {
      const counts: Record<string, number> = {};
      for (const group of demoGroups) {
        counts[group.id] = (demoMembersByGroup[group.id] ?? []).length;
      }
      return counts;
    }
    const counts: Record<string, number> = { ...liveMemberCountsByGroupId };
    for (const [gid, members] of Object.entries(liveMembersByGroupId)) {
      counts[gid] = members.length;
    }
    return counts;
  }, [isPreviewMode, demoGroups, demoMembersByGroup, liveMemberCountsByGroupId, liveMembersByGroupId]);

  const displayedMembers = useMemo<FriendMember[]>(() => {
    if (isSessionLoading || showSignInGate) return [];
    if (isPreviewMode) return demoMembers;
    if (showSampleWithLive && liveMembers.length <= 1) {
      const sampleFriends = createDemoMembers().filter((m) => m.uid !== DEMO_SELF_UID);
      return [...liveMembers, ...sampleFriends];
    }
    return liveMembers;
  }, [isSessionLoading, showSignInGate, isPreviewMode, demoMembers, liveMembers, showSampleWithLive]);

  const selfUid = isPreviewMode ? DEMO_SELF_UID : user?.uid || '';
  const selfMember = useMemo(
    () => displayedMembers.find((m) => m.uid === selfUid) ?? null,
    [displayedMembers, selfUid],
  );
  const showGroupErrorCard = Boolean(
    !isSessionLoading && isLiveSignedIn && !activeGroup && groupSyncError,
  );
  const showJoinPromptCard = Boolean(
    !isSessionLoading && !showSignInGate && !activeGroup && !groupSyncError,
  );
  const showBoard =
    !isSessionLoading && !showSignInGate && !showJoinPromptCard && !showGroupErrorCard;

  const selfLocationSource = selfMember?.locationSource ?? null;
  const locationSyncKey =
    showBoard && selfMember
      ? `${openSyncEpoch}:${selfUid}:${effectiveActiveGroupId || 'preview'}`
      : '';

  const selfMemberRef = useRef<FriendMember | null>(selfMember);
  const selfUidRef = useRef(selfUid);
  const showBoardRef = useRef(showBoard);
  const isPreviewModeRef = useRef(isPreviewMode);
  const locationSyncKeyRef = useRef(locationSyncKey);
  useEffect(() => {
    selfMemberRef.current = selfMember;
    selfUidRef.current = selfUid;
    activeGroupIdRef.current = activeGroupId;
    confirmedGroupIdsRef.current = confirmedGroupIds;
    pendingJoinCodeRef.current = pendingJoinCode;
    hasGroupSyncErrorRef.current = Boolean(groupSyncError);
    showBoardRef.current = showBoard;
    isPreviewModeRef.current = isPreviewMode;
    locationSyncKeyRef.current = locationSyncKey;
    locationHelpOpenRef.current = locationHelpOpen;
  }, [
    selfMember,
    selfUid,
    activeGroupId,
    confirmedGroupIds,
    pendingJoinCode,
    groupSyncError,
    showBoard,
    isPreviewMode,
    locationSyncKey,
    locationHelpOpen,
  ]);

  // Deduplicated coordinate key signature for fetching Open-Meteo
  const cellSignature = useMemo(() => {
    const keys = new Set<string>();
    for (const member of displayedMembers) {
      if (member.locationSource !== 'unset' && member.city) {
        keys.add(cellKeyFor(member.lat, member.lon));
      }
    }
    return Array.from(keys).sort().join('|');
  }, [displayedMembers]);

  const weatherRequestKey = cellSignature ? `${openSyncEpoch}:${cellSignature}` : '';
  const weatherLoading = Boolean(
    weatherRequestKey && completedWeatherRequestKey !== weatherRequestKey,
  );

  // Automatic batched weather sync on app open, foreground resume, and when friend cells change
  useEffect(() => {
    if (!cellSignature || !weatherRequestKey) return;
    const controller = new AbortController();
    const coords = parseCoordsFromSignature(cellSignature);
    const shouldForceRefresh = completedWeatherEpochRef.current < openSyncEpoch;

    let active = true;
    void fetchBatchedWeather(coords, {
      forceRefresh: shouldForceRefresh,
      signal: controller.signal,
    })
      .then((result) => {
        if (!active) return;
        setWeatherByCell((prev) => ({ ...prev, ...result.snapshots }));
        setWeatherStats({
          uniqueCells: result.uniqueCells,
          usedStaleFallback: result.usedStaleFallback,
        });
        if (!result.hadFetchError) {
          completedWeatherEpochRef.current = openSyncEpoch;
          lastWeatherFreshAtRef.current = Date.now();
        }
      })
      .catch((err) => {
        if (!active || (err instanceof DOMException && err.name === 'AbortError')) return;
        notify('Could not update weather right now');
      })
      .finally(() => {
        if (active) {
          setCompletedWeatherRequestKey(weatherRequestKey);
        }
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [cellSignature, openSyncEpoch, weatherRequestKey, notify]);

  const applySelfLocation = useCallback(
    async (
      location: CoarseLocation,
      options?: { silent?: boolean },
    ) => {
      if (isPreviewMode) {
        const updatedAtMs = Date.now();
        setDemoMembersByGroup((prev) => {
          const nextMap: Record<string, FriendMember[]> = {};
          let savedSelf: FriendMember | null = null;
          for (const [gid, members] of Object.entries(prev)) {
            nextMap[gid] = members.map((member) => {
              if (member.uid !== DEMO_SELF_UID) return member;
              const nextSelf: FriendMember = {
                ...member,
                city: location.city,
                country: location.country,
                lat: location.lat,
                lon: location.lon,
                locationSource: 'gps',
                updatedAtMs,
              };
              savedSelf = nextSelf;
              return nextSelf;
            });
          }
          if (savedSelf) {
            try {
              window.localStorage.setItem(DEMO_SELF_STORAGE_KEY, JSON.stringify(savedSelf));
            } catch {
              // ignore
            }
          }
          return nextMap;
        });
        setSyncPromptDismissed(true);
        try {
          window.sessionStorage.setItem(SYNC_DISMISSED_KEY, '1');
        } catch {
          // ignore
        }
        if (!options?.silent) {
          notify(`Synced to ${location.city}`);
        }
        return;
      }

      const targetGroupIds =
        confirmedGroupIdsRef.current.length > 0
          ? confirmedGroupIdsRef.current
          : activeGroupId
            ? [activeGroupId]
            : [];
      if (!user || targetGroupIds.length === 0) {
        if (!options?.silent) {
          openGroupsDrawer('list');
          notify('Join or create a group first');
        }
        return;
      }

      await updateMemberLocationAcrossGroups(targetGroupIds, user.uid, location, 'gps');
      setSyncPromptDismissed(true);
      if (!options?.silent) {
        notify(`Synced to ${location.city}`);
      }
    },
    [isPreviewMode, notify, activeGroupId, user, openGroupsDrawer],
  );

  const commitLocationLookupSuccess = useCallback((syncKeyOverride?: string) => {
    locationLookupSeqRef.current += 1;
    const nextStatus = applyLocationLookupSuccess();
    locationStatusRef.current = nextStatus;
    setLocationStatus(nextStatus);
    setGeoAutoFailedKey('');
    locationHelpOpenRef.current = false;
    setLocationHelpOpen(false);
    setLocationHelpError(null);
    const keyToSettle = syncKeyOverride ?? locationSyncKeyRef.current;
    if (keyToSettle) {
      attemptedLocationKeyRef.current = keyToSettle;
      setSettledLocationKey(keyToSettle);
    }
  }, []);

  const commitLocationLookupFailure = useCallback(
    (reason: GeolocationFailureReason, failedKey?: string) => {
      const nextStatus = applyLocationLookupFailure(locationStatusRef.current, reason);
      locationStatusRef.current = nextStatus;
      setLocationStatus(nextStatus);
      if (failedKey) {
        setGeoAutoFailedKey(failedKey);
      }
    },
    [],
  );

  const handleSelectLocation = useCallback(
    async (location: CoarseLocation) => {
      commitLocationLookupSuccess();
      await applySelfLocation(location);
    },
    [commitLocationLookupSuccess, applySelfLocation],
  );

  const recoverLocationAfterGrant = useCallback(
    async (options?: { silentError?: boolean }) => {
      if (recoveringLocationRef.current || quickLocatingRef.current || !showBoardRef.current) {
        return;
      }
      recoveringLocationRef.current = true;
      const startedUid = selfUidRef.current;
      const startedGroupId = activeGroupIdRef.current;
      const seqAtStart = locationLookupSeqRef.current;
      try {
        const coarse = await requestForegroundCity();
        if (
          locationLookupSeqRef.current !== seqAtStart ||
          selfUidRef.current !== startedUid ||
          activeGroupIdRef.current !== startedGroupId
        ) {
          return;
        }
        await handleSelectLocation(coarse);
      } catch (err) {
        if (locationLookupSeqRef.current !== seqAtStart) {
          return;
        }
        if (err instanceof GeolocationLookupError) {
          commitLocationLookupFailure(err.reason);
          if (!options?.silentError) {
            notify(err.message);
          }
        }
      } finally {
        recoveringLocationRef.current = false;
      }
    },
    [commitLocationLookupFailure, handleSelectLocation, notify],
  );

  const recoverLocationAfterGrantRef = useRef(recoverLocationAfterGrant);
  useEffect(() => {
    recoverLocationAfterGrantRef.current = recoverLocationAfterGrant;
  }, [recoverLocationAfterGrant]);

  // Watch live browser geolocation permission changes (e.g. toggling Location in Chrome's address bar)
  useEffect(() => {
    return subscribeGeolocationPermission((nextState, meta) => {
      if (meta.source === 'change' && nextState === 'denied') {
        locationLookupSeqRef.current += 1;
      }
      const wasHelpSheetOpen = locationHelpOpenRef.current;
      const transition = applyGeolocationPermissionEvent(
        locationStatusRef.current,
        nextState,
        meta.source,
      );
      locationStatusRef.current = transition.nextState;
      setLocationStatus(transition.nextState);
      if (transition.clearAutoFailedKey) {
        setGeoAutoFailedKey('');
      }
      if (transition.clearHelpError) {
        setLocationHelpError(null);
      }
      if (transition.closeHelpSheet && wasHelpSheetOpen) {
        locationHelpOpenRef.current = false;
        setLocationHelpOpen(false);
      }
      const allowAutoRecover =
        !isPreviewModeRef.current ||
        selfMemberRef.current?.locationSource === 'gps' ||
        wasHelpSheetOpen;
      if (
        transition.shouldRecover &&
        allowAutoRecover &&
        showBoardRef.current &&
        !quickLocatingRef.current &&
        !recoveringLocationRef.current
      ) {
        void recoverLocationAfterGrantRef.current({ silentError: true });
      }
    });
  }, []);

  // Re-check when returning from OS/browser settings while location was blocked or the help sheet is open
  useEffect(() => {
    let wasHidden = document.visibilityState === 'hidden';

    const handleSettingsReturn = (event: Event) => {
      if (event.type === 'visibilitychange' && document.visibilityState === 'hidden') {
        wasHidden = true;
        return;
      }
      if (document.visibilityState !== 'visible' || !showBoardRef.current) return;

      const returnedFromBackground = event.type === 'visibilitychange' && wasHidden;
      if (event.type === 'visibilitychange') {
        wasHidden = false;
      }

      if (quickLocatingRef.current || recoveringLocationRef.current) return;
      const currentStatus = locationStatusRef.current;
      const isBlocked =
        currentStatus.permissionState === 'denied' || currentStatus.geoPermissionDenied;
      const wasHelpSheetOpen = locationHelpOpenRef.current;
      if (!isBlocked && !wasHelpSheetOpen) return;

      const seqAtStart = locationLookupSeqRef.current;
      void getGeolocationPermissionState().then((permState) => {
        if (
          locationLookupSeqRef.current !== seqAtStart ||
          quickLocatingRef.current ||
          recoveringLocationRef.current
        ) {
          return;
        }
        const transition = applyGeolocationPermissionEvent(
          locationStatusRef.current,
          permState,
          'query',
        );
        locationStatusRef.current = transition.nextState;
        setLocationStatus(transition.nextState);
        if (transition.clearAutoFailedKey) {
          setGeoAutoFailedKey('');
        }
        if (transition.clearHelpError) {
          setLocationHelpError(null);
        }
        if (transition.closeHelpSheet && locationHelpOpenRef.current) {
          locationHelpOpenRef.current = false;
          setLocationHelpOpen(false);
        }
        const allowAutoRecover =
          !isPreviewModeRef.current ||
          selfMemberRef.current?.locationSource === 'gps' ||
          wasHelpSheetOpen;
        if (
          shouldProbeLocationOnReturn({
            allowAutoRecover,
            transitionShouldRecover: transition.shouldRecover,
            returnedFromBackground,
            queriedPermissionState: permState,
            locationHelpOpen: wasHelpSheetOpen,
          })
        ) {
          void recoverLocationAfterGrantRef.current({ silentError: true });
        }
      });
    };

    document.addEventListener('visibilitychange', handleSettingsReturn);
    window.addEventListener('focus', handleSettingsReturn);
    return () => {
      document.removeEventListener('visibilitychange', handleSettingsReturn);
      window.removeEventListener('focus', handleSettingsReturn);
    };
  }, []);

  const shouldAutoSyncLocation = Boolean(
    showBoard &&
      locationSyncKey &&
      selfLocationSource &&
      (!isPreviewMode || selfLocationSource === 'gps') &&
      !locationStatus.geoPermissionDenied &&
      locationStatus.autoLocationFailedReason !== 'prompt_needed' &&
      geoAutoFailedKey !== locationSyncKey,
  );
  const autoLocationSyncing = Boolean(
    shouldAutoSyncLocation && settledLocationKey !== locationSyncKey,
  );

  // Automatically sync coarse foreground city on app open and resume
  useEffect(() => {
    if (!shouldAutoSyncLocation || !locationSyncKey || !selfLocationSource) return;
    if (attemptedLocationKeyRef.current === locationSyncKey) return;

    attemptedLocationKeyRef.current = locationSyncKey;
    const startedUid = selfUid;
    const startedGroupId = activeGroupId;
    const seqAtStart = locationLookupSeqRef.current;
    let cancelled = false;
    let completed = false;

    void (async () => {
      try {
        const coarse = await requestForegroundCity();
        if (cancelled || locationLookupSeqRef.current !== seqAtStart) return;

        // Guard against sign-out or group switch while locating
        if (selfUidRef.current !== startedUid || activeGroupIdRef.current !== startedGroupId) {
          return;
        }
        const latestSelf = selfMemberRef.current;
        if (!latestSelf) {
          return;
        }

        completed = true;
        commitLocationLookupSuccess(locationSyncKey);

        const prevCell = latestSelf.city ? cellKeyFor(latestSelf.lat, latestSelf.lon) : '';
        const nextCell = cellKeyFor(coarse.lat, coarse.lon);
        const locationChanged =
          latestSelf.locationSource !== 'gps' ||
          prevCell !== nextCell ||
          latestSelf.city !== coarse.city;
        const timestampStale = Date.now() - latestSelf.updatedAtMs >= SAME_CITY_TOUCH_MS;

        if (locationChanged || timestampStale) {
          await applySelfLocation(coarse, { silent: !locationChanged });
        }
      } catch (err) {
        if (cancelled || locationLookupSeqRef.current !== seqAtStart) return;
        const reason: GeolocationFailureReason =
          err instanceof GeolocationLookupError ? err.reason : 'unavailable';
        commitLocationLookupFailure(reason, locationSyncKey);
      } finally {
        if (!cancelled) {
          completed = true;
          if (attemptedLocationKeyRef.current === locationSyncKey) {
            setSettledLocationKey(locationSyncKey);
          }
        }
      }
    })();

    return () => {
      cancelled = true;
      if (!completed && attemptedLocationKeyRef.current === locationSyncKey) {
        attemptedLocationKeyRef.current = '';
      }
    };
  }, [
    shouldAutoSyncLocation,
    locationSyncKey,
    selfLocationSource,
    selfUid,
    activeGroupId,
    applySelfLocation,
    commitLocationLookupSuccess,
    commitLocationLookupFailure,
  ]);

  // Grouped & sorted city cards
  const sortedCityGroups = useMemo(() => {
    const groups = groupMembersByCity(displayedMembers, selfUid, weatherByCell);
    return sortCityGroups(groups, weatherByCell, sortMode);
  }, [displayedMembers, selfUid, weatherByCell, sortMode]);

  const isTwoColumn = useSyncExternalStore(
    subscribeTwoColumnLayout,
    getIsTwoColumnLayout,
    () => false,
  );
  const [expandedCardStore] = useState(() => new Set<string>());

  useEffect(() => {
    const prefix = `${effectiveActiveGroupId}:`;
    for (const key of expandedCardStore) {
      if (!key.startsWith(prefix)) {
        expandedCardStore.delete(key);
      }
    }
  }, [effectiveActiveGroupId, expandedCardStore]);

  const cardColumns = useMemo(
    () => (isTwoColumn ? splitIntoColumns(sortedCityGroups, 2) : null),
    [isTwoColumn, sortedCityGroups],
  );

  const syncedCityCount = useMemo(
    () => sortedCityGroups.filter((group) => group.hasLocation).length,
    [sortedCityGroups],
  );

  const currentInitialLocation = useMemo(() => {
    if (!selfMember || selfMember.locationSource === 'unset' || !selfMember.city) {
      return undefined;
    }
    return {
      city: selfMember.city,
      country: selfMember.country,
      lat: selfMember.lat,
      lon: selfMember.lon,
      source: selfMember.locationSource,
    };
  }, [selfMember]);

  const handleChangeUnit = (nextUnit: TempUnit) => {
    setUnit(nextUnit);
    try {
      window.localStorage.setItem(UNIT_STORAGE_KEY, nextUnit);
    } catch {
      // ignore
    }
    if (isLiveSignedIn && user) {
      void updateUserTempUnit(user.uid, nextUnit).catch(() => {});
    }
  };

  const handleChangeSort = (nextSort: SortMode) => {
    setSortMode(nextSort);
    try {
      window.localStorage.setItem(SORT_STORAGE_KEY, nextSort);
    } catch {
      // ignore
    }
  };

  const handleSelectGroup = (nextGroupId: string) => {
    if (isPreviewMode) {
      setDemoActiveGroupId(nextGroupId);
      return;
    }
    if (nextGroupId === activeGroupId) return;
    setSelectedGroupId(nextGroupId);
    saveActiveGroupId(nextGroupId);
    setShowSampleWithLive(false);
  };

  const handleQuickGpsSync = async () => {
    if (quickLocatingRef.current) return;
    quickLocatingRef.current = true;
    setQuickLocating(true);
    setLocationHelpError(null);
    locationLookupSeqRef.current += 1;
    const seqAtStart = locationLookupSeqRef.current;
    try {
      let coarse: CoarseLocation;
      try {
        coarse = await requestForegroundCity();
      } catch (err) {
        if (locationLookupSeqRef.current !== seqAtStart) return;
        if (err instanceof GeolocationLookupError && err.reason === 'denied') {
          commitLocationLookupFailure('denied');
          locationHelpOpenRef.current = true;
          setLocationHelpOpen(true);
        } else {
          notify(err instanceof Error ? err.message : 'Could not sync your current city');
        }
        return;
      }
      try {
        await handleSelectLocation(coarse);
      } catch (err) {
        notify(err instanceof Error ? err.message : 'Could not sync your current city');
      }
    } finally {
      quickLocatingRef.current = false;
      setQuickLocating(false);
    }
  };

  const handleEnableLocationPillClick = async () => {
    if (quickLocatingRef.current) return;
    quickLocatingRef.current = true;
    setQuickLocating(true);
    setLocationHelpError(null);
    locationLookupSeqRef.current += 1;
    const seqAtStart = locationLookupSeqRef.current;
    try {
      let coarse: CoarseLocation;
      try {
        coarse = await requestForegroundCity();
      } catch (err) {
        if (locationLookupSeqRef.current !== seqAtStart) return;
        if (err instanceof GeolocationLookupError) {
          commitLocationLookupFailure(err.reason);
          if (err.reason === 'denied' || err.reason === 'unavailable') {
            locationHelpOpenRef.current = true;
            setLocationHelpOpen(true);
          } else {
            notify(err.message);
          }
        } else {
          notify('Could not sync your current city');
        }
        return;
      }
      try {
        await handleSelectLocation(coarse);
      } catch {
        notify('Could not sync your current city');
      }
    } finally {
      quickLocatingRef.current = false;
      setQuickLocating(false);
    }
  };

  const handleRetryLocationFromHelp = async () => {
    if (quickLocatingRef.current) return;
    quickLocatingRef.current = true;
    setQuickLocating(true);
    setLocationHelpError(null);
    locationLookupSeqRef.current += 1;
    const seqAtStart = locationLookupSeqRef.current;
    try {
      let coarse: CoarseLocation;
      try {
        coarse = await requestForegroundCity();
      } catch (err) {
        if (locationLookupSeqRef.current !== seqAtStart) return;
        if (err instanceof GeolocationLookupError) {
          commitLocationLookupFailure(err.reason);
          if (err.reason === 'denied') {
            setLocationHelpError(
              'Location is still blocked by your browser. Allow it above, then try again.',
            );
          } else {
            setLocationHelpError(err.message);
          }
        } else {
          setLocationHelpError('Could not determine your location. Please try again.');
        }
        return;
      }
      try {
        await handleSelectLocation(coarse);
      } catch {
        notify('Could not sync your current city');
      }
    } finally {
      quickLocatingRef.current = false;
      setQuickLocating(false);
    }
  };

  const handleSignIn = async () => {
    const outcome = await signInWithGoogle();
    if (outcome.user) {
      setPreviewOverride(false);
      notify(`Signed in as ${outcome.user.displayName || 'Friend'}`);
    }
    return outcome;
  };

  const handleHeaderSignIn = async () => {
    const outcome = await handleSignIn();
    if (outcome.needsStandaloneBrowser || outcome.errorMessage) {
      setGroupSheetOpen(true);
      if (outcome.errorMessage) {
        notify(outcome.errorMessage);
      }
    }
  };

  const handleCreateGroup = async (groupName: string) => {
    if (isPreviewMode && !isFirebaseConfigured) {
      if (demoGroups.length >= MAX_GROUPS_PER_USER) {
        throw new Error(`You can belong to up to ${MAX_GROUPS_PER_USER} groups.`);
      }
      const cleanName = groupName.trim().slice(0, 40) || 'Weather Friends';
      const code = generateInviteCode(8);
      const id = `demo-${Date.now()}`;
      const nowMs = Date.now();
      const newGroup: FriendGroup = {
        id,
        name: cleanName,
        inviteCode: code,
        createdBy: DEMO_SELF_UID,
        createdAtMs: nowMs,
      };
      const baseSelf = selfMember ?? createDemoMembers(nowMs)[0];
      const selfEntry: FriendMember = {
        ...baseSelf,
        uid: DEMO_SELF_UID,
        role: 'owner',
        inviteCode: code,
        joinedAtMs: nowMs,
        updatedAtMs: nowMs,
      };
      setDemoGroups((prev) => [...prev, newGroup]);
      setDemoMembersByGroup((prev) => ({ ...prev, [id]: [selfEntry] }));
      setDemoActiveGroupId(id);
      setGroupSheetOpen(true);
      notify(`Group created · Code ${formatInviteCodeDisplay(code)}`);
      return;
    }

    if (!user || !profile) return;
    try {
      const created = await createFriendGroup(user, profile, groupName, {
        initialLocation: currentInitialLocation,
        onBeforeCommit: () => {
          pendingGroupMutationRef.current = true;
          setIsGroupMutating(true);
        },
      });
      pendingGroupMutationRef.current = false;
      setIsGroupMutating(false);
      const createdGroup: FriendGroup = {
        id: created.groupId,
        name: created.groupName,
        inviteCode: created.inviteCode,
        createdBy: user.uid,
        createdAtMs: Date.now(),
      };
      setLiveGroupsById((prev) => ({ ...prev, [created.groupId]: createdGroup }));
      setLiveGroupLoadedIds((prev) => ({ ...prev, [created.groupId]: true }));
      setLiveMemberCountsByGroupId((prev) => ({ ...prev, [created.groupId]: 1 }));
      setConfirmedGroupIds(created.groupIds);
      setSelectedGroupId(created.groupId);
      saveActiveGroupId(created.groupId);
      setShowSampleWithLive(false);
      setGroupSheetOpen(true);
      setPendingJoinCode('');
      clearInviteCodeFromUrl();
      notify(`Group created · Code ${formatInviteCodeDisplay(created.inviteCode)}`);
    } catch (error) {
      pendingGroupMutationRef.current = false;
      setIsGroupMutating(false);
      throw error;
    }
  };

  const handleJoinGroup = async (code: string) => {
    if (isPreviewMode && !isFirebaseConfigured) {
      const cleaned = normalizeInviteCode(code);
      const existing = demoGroups.find((g) => g.inviteCode === cleaned);
      if (existing) {
        setDemoActiveGroupId(existing.id);
        notify(`Switched to ${existing.name}`);
        return;
      }
      throw new Error('Sign in with Firebase configured to join live invite codes.');
    }

    if (!user || !profile) return;
    try {
      const joined = await joinFriendGroupByCode(user, profile, code, {
        initialLocation: currentInitialLocation,
        onBeforeCommit: () => {
          pendingGroupMutationRef.current = true;
          setIsGroupMutating(true);
        },
      });
      pendingGroupMutationRef.current = false;
      setIsGroupMutating(false);
      setConfirmedGroupIds(joined.groupIds);
      setSelectedGroupId(joined.groupId);
      saveActiveGroupId(joined.groupId);
      setShowSampleWithLive(false);
      setPendingJoinCode('');
      setDismissedUrlJoin(true);
      clearInviteCodeFromUrl();
      notify(joined.alreadyMember ? `Switched to ${joined.groupName}` : `Joined ${joined.groupName}`);
    } catch (error) {
      pendingGroupMutationRef.current = false;
      setIsGroupMutating(false);
      throw error;
    }
  };

  const handleLeaveGroup = async () => {
    if (isPreviewMode && !isFirebaseConfigured) {
      if (!demoActiveGroup) return;
      const leavingId = demoActiveGroup.id;
      const leavingName = demoActiveGroup.name;
      const remaining = demoGroups.filter((g) => g.id !== leavingId);
      setDemoGroups(remaining);
      setDemoMembersByGroup((prev) => omitKeys(prev, [leavingId]));
      setDemoActiveGroupId(remaining[0]?.id ?? '');
      notify(`Left ${leavingName}`);
      return;
    }

    if (!user || !activeGroupId) return;
    const targetGroupId = activeGroupId;
    const leavingName = liveGroupsById[targetGroupId]?.name || 'group';
    const previousConfirmedIds = confirmedGroupIds;

    pendingGroupMutationRef.current = true;
    setIsGroupMutating(true);
    detachMembersListener();
    detachGroupListener(targetGroupId);
    setConfirmedGroupIds((prev) => prev.filter((id) => id !== targetGroupId));

    try {
      const result = await leaveFriendGroup(
        user.uid,
        targetGroupId,
        previousConfirmedIds,
        profile?.groupId || '',
      );
      pendingGroupMutationRef.current = false;
      setIsGroupMutating(false);
      setLiveGroupsById((prev) => omitKeys(prev, [targetGroupId]));
      setLiveGroupErrorsById((prev) => omitKeys(prev, [targetGroupId]));
      setLiveGroupLoadedIds((prev) => omitKeys(prev, [targetGroupId]));
      setLiveMembersByGroupId((prev) => omitKeys(prev, [targetGroupId]));
      setLiveMemberCountsByGroupId((prev) => omitKeys(prev, [targetGroupId]));
      setDeletedLiveGroupsById((prev) => omitKeys(prev, [targetGroupId]));
      setConfirmedGroupIds(result.remainingGroupIds);
      setSelectedGroupId(result.nextGroupId);
      saveActiveGroupId(result.nextGroupId);
      setShowSampleWithLive(false);
      notify(`Left ${leavingName}`);
    } catch (error) {
      pendingGroupMutationRef.current = false;
      setIsGroupMutating(false);
      setConfirmedGroupIds(previousConfirmedIds);
      setGroupSyncAttempt((n) => n + 1);
      throw error;
    }
  };

  const handleDeleteGroup = async () => {
    if (isPreviewMode && !isFirebaseConfigured) {
      if (!demoActiveGroup || demoActiveGroup.createdBy !== DEMO_SELF_UID) return;
      const deletingId = demoActiveGroup.id;
      const deletingName = demoActiveGroup.name;
      const remaining = demoGroups.filter((g) => g.id !== deletingId);
      setDemoGroups(remaining);
      setDemoMembersByGroup((prev) => omitKeys(prev, [deletingId]));
      setDemoActiveGroupId(remaining[0]?.id ?? '');
      notify(`Deleted ${deletingName}`);
      return;
    }

    if (!user || !activeGroup || activeGroup.createdBy !== user.uid) return;
    const targetGroup = activeGroup;
    const targetGroupId = targetGroup.id;
    const previousConfirmedIds = confirmedGroupIds;

    pendingGroupMutationRef.current = true;
    setIsGroupMutating(true);
    detachMembersListener();
    detachGroupListener(targetGroupId);
    setConfirmedGroupIds((prev) => prev.filter((id) => id !== targetGroupId));

    try {
      const result = await deleteFriendGroup(
        user.uid,
        targetGroup,
        previousConfirmedIds,
        profile?.groupId || '',
      );
      pendingGroupMutationRef.current = false;
      setIsGroupMutating(false);
      setLiveGroupsById((prev) => omitKeys(prev, [targetGroupId]));
      setLiveGroupErrorsById((prev) => omitKeys(prev, [targetGroupId]));
      setLiveGroupLoadedIds((prev) => omitKeys(prev, [targetGroupId]));
      setLiveMembersByGroupId((prev) => omitKeys(prev, [targetGroupId]));
      setLiveMemberCountsByGroupId((prev) => omitKeys(prev, [targetGroupId]));
      setDeletedLiveGroupsById((prev) => omitKeys(prev, [targetGroupId]));
      setConfirmedGroupIds(result.remainingGroupIds);
      setSelectedGroupId(result.nextGroupId);
      saveActiveGroupId(result.nextGroupId);
      setShowSampleWithLive(false);
      notify(`Deleted ${targetGroup.name}`);
    } catch (error) {
      pendingGroupMutationRef.current = false;
      setIsGroupMutating(false);
      setConfirmedGroupIds(previousConfirmedIds);
      setGroupSyncAttempt((n) => n + 1);
      throw error;
    }
  };

  const handleRetryGroupSync = () => {
    setLiveGroupErrorsById({});
    setGroupSyncAttempt((n) => n + 1);
  };

  const locationDisabledPill = useMemo(
    () =>
      resolveLocationDisabledPillState({
        showBoard,
        hasActiveGroup: Boolean(activeGroup),
        isPreviewMode,
        autoLocationSyncing,
        permissionState: locationStatus.permissionState,
        geoPermissionDenied: locationStatus.geoPermissionDenied,
        autoLocationFailedReason: locationStatus.autoLocationFailedReason,
        verifiedGranted: locationStatus.verifiedGranted,
      }),
    [showBoard, activeGroup, isPreviewMode, autoLocationSyncing, locationStatus],
  );

  const liveGeoFallbackPrompt = Boolean(
    isLiveSignedIn &&
      Boolean(activeGroup) &&
      selfLocationSource === 'unset' &&
      !locationDisabledPill.visible &&
      (locationStatus.geoPermissionDenied || geoAutoFailedKey === locationSyncKey),
  );
  const needsCityPrompt =
    showBoard &&
    !syncPromptDismissed &&
    !autoLocationSyncing &&
    !locationDisabledPill.visible &&
    (liveGeoFallbackPrompt || (isPreviewMode && selfMember?.locationSource !== 'gps'));

  const anyMissingWeather = displayedMembers.some(
    (m) =>
      m.locationSource !== 'unset' &&
      Boolean(m.city) &&
      !weatherByCell[cellKeyFor(m.lat, m.lon)],
  );

  const canOpenGroupsSwitcher = Boolean(
    !showSignInGate &&
      !isSessionLoading &&
      ((showBoard && activeGroup) || (isLiveSignedIn && liveGroups.length > 0)),
  );
  const headerTitle = showBoard && activeGroup ? activeGroup.name : 'Weather Friends';
  const cityCountSuffix =
    syncedCityCount > 0
      ? ` · ${syncedCityCount} ${syncedCityCount === 1 ? 'city' : 'cities'}`
      : '';
  const headerSubtitle = isSessionLoading
    ? 'Syncing…'
    : showSignInGate
      ? 'Sign in to sync'
      : isPreviewMode
        ? activeGroup
          ? `Preview · ${displayedMembers.length} ${displayedMembers.length === 1 ? 'friend' : 'friends'}${syncedCityCount < displayedMembers.length ? cityCountSuffix : ''}`
          : 'Preview · No groups'
        : showGroupErrorCard
          ? 'Sync issue'
          : activeGroup
            ? `${liveMembers.length} ${liveMembers.length === 1 ? 'friend' : 'friends'}${liveMembers.length > 1 && syncedCityCount < liveMembers.length ? cityCountSuffix : ''}`
            : 'No group yet';

  const renderCityCardSlot = (group: CityWeatherGroup) => {
    const cardKey = `${effectiveActiveGroupId}:${group.id}`;
    const weather = resolveGroupWeather(group, weatherByCell);
    return (
      <m.div
        key={cardKey}
        layoutId={`city-card:${cardKey}`}
        layout="position"
        transition={CARD_LAYOUT_SPRING}
        className="friend-card-slot"
      >
        <FriendCard
          group={group}
          weather={weather}
          unit={unit}
          selfUid={selfUid}
          isLoading={weatherLoading || (!weatherStats && anyMissingWeather)}
          isSyncingSelf={quickLocating}
          now={now}
          initialExpanded={expandedCardStore.has(cardKey)}
          onExpandedChange={(nextExpanded) => {
            if (nextExpanded) {
              expandedCardStore.add(cardKey);
            } else {
              expandedCardStore.delete(cardKey);
            }
          }}
          onSetSelfCity={() => void handleQuickGpsSync()}
        />
      </m.div>
    );
  };

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="header-inner">
          {canOpenGroupsSwitcher ? (
            <button
              type="button"
              id="btn-switch-group"
              className="brand group-switcher-trigger"
              onClick={() => openGroupsDrawer('list')}
              aria-label={`Switch or manage groups, current group ${headerTitle}`}
              aria-haspopup="dialog"
              aria-expanded={isGroupsDrawerOpen}
            >
              <span className="group-switcher-title-row">
                <span className="brand-title" role="heading" aria-level={1}>
                  {headerTitle}
                </span>
                <span className="group-switcher-chevron" aria-hidden="true">
                  <ChevronDown size={16} />
                </span>
              </span>
              <span className="brand-subtitle">
                <span
                  className={`brand-dot ${isPreviewMode || showSignInGate || isSessionLoading || showGroupErrorCard ? 'preview' : ''}`}
                  aria-hidden="true"
                />
                <span>{headerSubtitle}</span>
              </span>
            </button>
          ) : (
            <div className="brand">
              <h1 className="brand-title">{headerTitle}</h1>
              <div className="brand-subtitle">
                <span
                  className={`brand-dot ${isPreviewMode || showSignInGate || isSessionLoading || showGroupErrorCard ? 'preview' : ''}`}
                  aria-hidden="true"
                />
                <span>{headerSubtitle}</span>
              </div>
            </div>
          )}

          {!showSignInGate && !isSessionLoading && (
            <div className="header-actions">
              {isFirebaseConfigured && isPreviewMode && (
                <button
                  type="button"
                  id="btn-header-signin"
                  className="pill-btn primary"
                  onClick={() => void handleHeaderSignIn()}
                >
                  <LogIn size={13} />
                  <span>Sign in</span>
                </button>
              )}

              <button
                type="button"
                id="btn-open-group"
                className="icon-btn"
                onClick={() => {
                  if (activeGroup) {
                    setGroupSheetOpen(true);
                  } else {
                    openGroupsDrawer('list');
                  }
                }}
                aria-label={activeGroup ? 'Invite friends to this group' : 'Join or create a group'}
                title={activeGroup ? 'Invite friends' : 'Join or create a group'}
              >
                <UserPlus size={16} />
              </button>

              <button
                type="button"
                id="btn-open-settings"
                className="icon-btn"
                onClick={() => setSettingsSheetOpen(true)}
                aria-label="Settings"
                title="Settings"
              >
                <Settings size={16} />
              </button>
            </div>
          )}
        </div>
      </header>

      <main className="main-content">
        <AnimatePresence initial={false}>
          {needsCityPrompt && (
            <m.div
              key="sync-banner"
              className="sync-banner-motion"
              initial={{ height: 0, opacity: 0, marginBottom: -12 }}
              animate={{ height: 'auto', opacity: 1, marginBottom: 0 }}
              exit={{ height: 0, opacity: 0, marginBottom: -12 }}
              transition={BANNER_TRANSITION}
            >
              <section className="sync-banner" aria-label="Sync your city">
                <div className="sync-banner-copy">
                  <span className="sync-banner-title">
                    {liveGeoFallbackPrompt ? 'Sync your city' : 'Share your current city?'}
                  </span>
                  <span className="sync-banner-sub">Rounded to ~11 km · never tracks in background</span>
                </div>
                <div className="sync-banner-actions">
                  <button
                    type="button"
                    id="btn-banner-sync"
                    className="pill-btn primary"
                    onClick={handleQuickGpsSync}
                    disabled={quickLocating}
                  >
                    <Navigation size={13} />
                    <span>{quickLocating ? 'Locating…' : 'Sync'}</span>
                  </button>
                  <button
                    type="button"
                    className="pill-btn ghost"
                    aria-label="Dismiss location prompt"
                    onClick={() => {
                      setSyncPromptDismissed(true);
                      try {
                        window.sessionStorage.setItem(SYNC_DISMISSED_KEY, '1');
                      } catch {
                        // ignore
                      }
                    }}
                  >
                    <X size={15} />
                  </button>
                </div>
              </section>
            </m.div>
          )}
        </AnimatePresence>

        {isSessionLoading ? (
          <div className="session-loading" role="status" aria-live="polite">
            <Loader2 size={16} className="spin" aria-hidden="true" />
            <span>Loading your circle…</span>
          </div>
        ) : showSignInGate ? (
          <SignInPrompt
            pendingJoinCode={pendingJoinCode}
            onSignIn={handleSignIn}
            onExplorePreview={() => setPreviewOverride(true)}
          />
        ) : showGroupErrorCard ? (
          <section className="empty-state" role="alert">
            <h2>Couldn’t sync group details</h2>
            <p>
              We couldn’t reach this friend group right now. Try syncing again, or switch to another
              group.
            </p>
            <div
              style={{
                display: 'flex',
                gap: 8,
                marginTop: 6,
                flexWrap: 'wrap',
                justifyContent: 'center',
              }}
            >
              <button
                type="button"
                className="pill-btn primary"
                style={{ height: 40, padding: '0 18px' }}
                onClick={handleRetryGroupSync}
              >
                <RefreshCw size={15} />
                <span>Try again</span>
              </button>
              <button
                type="button"
                className="pill-btn ghost"
                style={{ height: 40, padding: '0 14px' }}
                onClick={() => openGroupsDrawer('list')}
              >
                <span>Groups</span>
              </button>
            </div>
          </section>
        ) : showJoinPromptCard ? (
          <section className="empty-state">
            <h2>Start or join your friend group</h2>
            <p>
              Weather Friends uses a single shared invite code so only your circle can see
              everyone’s city and local sky.
            </p>
            <div className="empty-state-actions">
              <button
                type="button"
                id="btn-empty-create-group"
                className="pill-btn primary"
                style={{ height: 40, padding: '0 18px' }}
                onClick={() => openGroupsDrawer('create')}
              >
                <Plus size={15} />
                <span>Create group</span>
              </button>
              <button
                type="button"
                id="btn-empty-join-group"
                className="pill-btn secondary"
                style={{ height: 40, padding: '0 18px' }}
                onClick={() => openGroupsDrawer('join')}
              >
                <UserPlus size={15} />
                <span>Join with code</span>
              </button>
            </div>
          </section>
        ) : (
          <>
            <div className="controls-strip">
              <LayoutGroup id="sort-pills">
                <m.div className="sort-pills" layoutScroll role="tablist" aria-label="Sort friends">
                  {SORT_OPTIONS.map((option) => {
                    const isActive = sortMode === option.id;
                    return (
                      <button
                        key={option.id}
                        type="button"
                        role="tab"
                        id={`sort-${option.id}`}
                        aria-selected={isActive}
                        className={`sort-pill ${isActive ? 'active' : ''}`}
                        onClick={() => handleChangeSort(option.id)}
                      >
                        {isActive && (
                          <m.span
                            layoutId="sort-pill-indicator"
                            className="sort-pill-indicator"
                            style={{ borderRadius: 999 }}
                            transition={PILL_SPRING}
                            aria-hidden="true"
                          />
                        )}
                        <span className="sort-pill-label">{option.label}</span>
                      </button>
                    );
                  })}
                </m.div>
              </LayoutGroup>
            </div>

            <section
              className="cards-grid"
              data-layout={cardColumns ? 'columns' : 'stack'}
              aria-label="Friends weather overview"
            >
              {cardColumns
                ? cardColumns.map((columnGroups, columnIndex) => (
                    <div
                      key={columnIndex}
                      className="cards-column"
                      data-column={columnIndex}
                    >
                      {columnGroups.map(renderCityCardSlot)}
                    </div>
                  ))
                : sortedCityGroups.map(renderCityCardSlot)}
            </section>

            <AnimatePresence initial={false}>
              {locationDisabledPill.visible && (
                <m.div
                  key="location-disabled-pill"
                  className="location-status-motion"
                  initial={{ opacity: 0, y: 6, scale: 0.97 }}
                  animate={{ opacity: 1, y: 0, scale: 1, transition: TOAST_ENTER_TRANSITION }}
                  exit={{ opacity: 0, y: 4, scale: 0.97, transition: TOAST_EXIT_TRANSITION }}
                >
                  <button
                    type="button"
                    id="btn-enable-location-pill"
                    className="location-status-pill"
                    onClick={() => void handleEnableLocationPillClick()}
                    disabled={quickLocating}
                    aria-busy={quickLocating}
                  >
                    <span className="location-status-icon" aria-hidden="true">
                      {quickLocating ? (
                        <Loader2 size={13} className="spin" />
                      ) : (
                        <MapPinOff size={13} />
                      )}
                    </span>
                    <span className="location-status-text">
                      {quickLocating ? 'Enabling location…' : locationDisabledPill.label}
                    </span>
                    {!quickLocating && (
                      <>
                        <span className="location-status-sep" aria-hidden="true">
                          ·
                        </span>
                        <span className="location-status-action">
                          {locationDisabledPill.actionLabel}
                        </span>
                      </>
                    )}
                  </button>
                </m.div>
              )}
            </AnimatePresence>

            <footer className="board-footnote">
              <span>Tap any card for details</span>
              {weatherLoading || autoLocationSyncing ? (
                <>
                  <span>·</span>
                  <span>Syncing…</span>
                </>
              ) : weatherStats?.usedStaleFallback ? (
                <>
                  <span>·</span>
                  <span>Offline · cached weather</span>
                </>
              ) : weatherStats ? (
                <>
                  <span>·</span>
                  <span>
                    {syncedCityCount || weatherStats.uniqueCells}{' '}
                    {(syncedCityCount || weatherStats.uniqueCells) === 1 ? 'city' : 'cities'} synced
                  </span>
                </>
              ) : null}
              {isPreviewMode && activeGroup && (
                <>
                  <span>·</span>
                  <button
                    type="button"
                    className="footnote-link"
                    onClick={() => setGroupSheetOpen(true)}
                  >
                    Invite code
                  </button>
                </>
              )}
            </footer>
          </>
        )}
      </main>

      <div className="toast-viewport" aria-live="polite" aria-atomic="true">
        <AnimatePresence>
          {toast && (
            <m.div
              key="app-toast"
              className="toast"
              role="status"
              initial={{ opacity: 0, y: 12, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1, transition: TOAST_ENTER_TRANSITION }}
              exit={{ opacity: 0, y: 8, scale: 0.96, transition: TOAST_EXIT_TRANSITION }}
            >
              {toast}
            </m.div>
          )}
        </AnimatePresence>
      </div>

      <GroupsDrawer
        open={isGroupsDrawerOpen}
        initialView={groupsDrawerInitialView}
        onClose={() => {
          setGroupsDrawerState((prev) => ({ ...prev, open: false }));
          if (pendingJoinCode) {
            setDismissedUrlJoin(true);
            setPendingJoinCode('');
            clearInviteCodeFromUrl();
          }
        }}
        isPreviewMode={isPreviewMode}
        isSignedIn={isLiveSignedIn}
        groups={availableGroups}
        memberCountsByGroupId={memberCountsByGroupId}
        activeGroupId={effectiveActiveGroupId}
        pendingJoinCode={effectivePendingJoinCode}
        onSelectGroup={handleSelectGroup}
        onSignIn={handleSignIn}
        onCreateGroup={handleCreateGroup}
        onJoinGroup={handleJoinGroup}
      />

      <GroupSheet
        open={groupSheetOpen}
        onClose={() => setGroupSheetOpen(false)}
        isPreviewMode={isPreviewMode}
        isSignedIn={isLiveSignedIn}
        activeGroup={activeGroup}
        isGroupOwner={Boolean(activeGroup && selfUid && activeGroup.createdBy === selfUid)}
        memberCount={isPreviewMode ? demoMembers.length : liveMembers.length}
        pendingJoinCode={effectivePendingJoinCode}
        showSampleWithLive={showSampleWithLive}
        onToggleSampleWithLive={setShowSampleWithLive}
        onSignIn={handleSignIn}
        onLeaveGroup={handleLeaveGroup}
        onDeleteGroup={handleDeleteGroup}
        onNotify={notify}
      />

      <LocationHelpSheet
        open={locationHelpOpen}
        onClose={() => {
          locationHelpOpenRef.current = false;
          setLocationHelpOpen(false);
          setLocationHelpError(null);
        }}
        issueReason={locationStatus.autoLocationFailedReason}
        isLocating={quickLocating}
        retryError={locationHelpError}
        onRetry={handleRetryLocationFromHelp}
      />

      <SettingsSheet
        open={settingsSheetOpen}
        onClose={() => setSettingsSheetOpen(false)}
        tempUnit={unit}
        onChangeUnit={handleChangeUnit}
        isSignedIn={isLiveSignedIn}
        userEmail={user?.email}
        onSignIn={handleSignIn}
        onNotify={notify}
        onSignOut={async () => {
          detachMembersListener();
          detachAllGroupListeners();
          detachProfileListener();
          pendingGroupMutationRef.current = false;
          pruningDeletedGroupsRef.current = false;
          setIsGroupMutating(false);
          setDeletedLiveGroupsById({});
          setConfirmedGroupIds([]);
          await signOutUser();
          notify('Signed out');
        }}
      />
    </div>
  );
}

export default App;
