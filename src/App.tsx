import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { Loader2, LogIn, MapPin, Navigation, RefreshCw, UserPlus, X } from 'lucide-react';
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
import { cellKeyFor, requestForegroundCity } from './lib/geo';
import {
  createFriendGroup,
  ensureUserProfile,
  joinFriendGroupByCode,
  leaveFriendGroup,
  normalizeInviteCode,
  resolveConfirmedGroupId,
  subscribeToGroup,
  subscribeToMembers,
  subscribeToUserProfile,
  updateMemberLocation,
  updateMemberProfile,
  updateUserTempUnit,
} from './lib/groupStore';
import { createDemoMembers, DEMO_GROUP, DEMO_SELF_UID } from './lib/demoData';
import { getLocalMinutesOfDay } from './lib/time';
import { fetchBatchedWeather } from './lib/weather';
import { FriendCard } from './components/FriendCard';
import { LocationSheet } from './components/LocationSheet';
import { GroupSheet } from './components/GroupSheet';
import { ProfileSheet } from './components/ProfileSheet';
import { SignInPrompt } from './components/SignInPrompt';

const UNIT_STORAGE_KEY = 'weather_friends_unit_v1';
const SORT_STORAGE_KEY = 'weather_friends_sort_v1';
const DEMO_SELF_STORAGE_KEY = 'weather_friends_demo_self_v1';
const SYNC_DISMISSED_KEY = 'weather_friends_sync_dismissed_v1';
const GROUP_SYNC_RETRY_DELAYS_MS = [400, 1200] as const;

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

const SORT_OPTIONS: Array<{ id: SortMode; label: string }> = [
  { id: 'warmest', label: 'Warmest' },
  { id: 'coldest', label: 'Coldest' },
  { id: 'localTime', label: 'Local time' },
  { id: 'updated', label: 'Updated' },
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
    if (val === 'warmest' || val === 'coldest' || val === 'localTime' || val === 'updated') {
      return val;
    }
  } catch {
    // ignore
  }
  return 'warmest';
}

function loadInitialDemoMembers(): FriendMember[] {
  const base = createDemoMembers();
  try {
    const raw = window.localStorage.getItem(DEMO_SELF_STORAGE_KEY);
    if (!raw) return base;
    const saved = JSON.parse(raw) as Partial<FriendMember>;
    return base.map((member) =>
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
    return base;
  }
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

export function App() {
  const [unit, setUnit] = useState<TempUnit>(loadSavedUnit);
  const [sortMode, setSortMode] = useState<SortMode>(loadSavedSort);
  const [now, setNow] = useState<Date>(() => new Date());

  // Auth & live Firestore state
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(!isFirebaseConfigured);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [confirmedGroupId, setConfirmedGroupId] = useState('');
  const [profileLoadedForUid, setProfileLoadedForUid] = useState('');
  const [liveGroupState, setLiveGroupState] = useState<{
    groupId: string;
    group: FriendGroup | null;
    error: string | null;
  }>({ groupId: '', group: null, error: null });
  const [liveMembersState, setLiveMembersState] = useState<{
    groupId: string;
    members: FriendMember[];
  }>({ groupId: '', members: [] });
  const [groupSyncAttempt, setGroupSyncAttempt] = useState(0);
  const [showSampleWithLive, setShowSampleWithLive] = useState(false);

  const activeProfileUnsubRef = useRef<(() => void) | null>(null);
  const activeGroupUnsubRef = useRef<(() => void) | null>(null);
  const pendingGroupMutationRef = useRef(false);

  // Preview state (used automatically when Firebase is unconfigured, or on explicit preview opt-in)
  const [previewOverride, setPreviewOverride] = useState(false);
  const [demoMembers, setDemoMembers] = useState<FriendMember[]>(loadInitialDemoMembers);

  // Weather snapshots keyed by rounded coordinate cell ("37.8,-122.4")
  const [weatherByCell, setWeatherByCell] = useState<Record<string, WeatherSnapshot>>({});
  const [weatherLoading, setWeatherLoading] = useState(false);
  const [weatherStats, setWeatherStats] = useState<{
    uniqueCells: number;
    usedStaleFallback: boolean;
  } | null>(null);

  // Sheets, prompts, and subtle feedback
  const [pendingJoinCode, setPendingJoinCode] = useState<string>(readInviteCodeFromUrl);
  const [dismissedUrlJoin, setDismissedUrlJoin] = useState(false);
  const [locationSheetOpen, setLocationSheetOpen] = useState(false);
  const [groupSheetOpen, setGroupSheetOpen] = useState<boolean>(() =>
    Boolean(readInviteCodeFromUrl() && !isFirebaseConfigured),
  );
  const [profileSheetOpen, setProfileSheetOpen] = useState(false);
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

  // PWA install state
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const isStandalonePwa = useMemo(() => {
    const mq = window.matchMedia?.('(display-mode: standalone)')?.matches;
    const iosStandalone = (window.navigator as Navigator & { standalone?: boolean }).standalone;
    return Boolean(mq || iosStandalone);
  }, []);
  const isIosSafari = useMemo(() => {
    const ua = window.navigator.userAgent;
    return /iPhone|iPad|iPod/i.test(ua) && /Safari/i.test(ua) && !/CriOS|FxiOS/i.test(ua);
  }, []);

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

  const detachGroupListeners = useCallback(() => {
    activeGroupUnsubRef.current?.();
    activeGroupUnsubRef.current = null;
  }, []);

  // Capture Android/Desktop install prompt
  useEffect(() => {
    const handler = (event: Event) => {
      event.preventDefault();
      setInstallPrompt(event as BeforeInstallPromptEvent);
    };
    window.addEventListener('beforeinstallprompt', handler);
    return () => window.removeEventListener('beforeinstallprompt', handler);
  }, []);

  // Keep local clocks and relative timestamps fresh every 30s without network calls
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  // Auth listener (only when Firebase Spark config is present)
  useEffect(() => {
    if (!auth) return;

    let cancelled = false;
    let currentAuthUid = '';

    const authUnsub = onAuthStateChanged(auth, async (nextUser) => {
      detachProfileListener();
      detachGroupListeners();
      pendingGroupMutationRef.current = false;
      currentAuthUid = nextUser?.uid ?? '';
      setUser(nextUser);

      if (!nextUser) {
        setProfile(null);
        setConfirmedGroupId('');
        setProfileLoadedForUid('');
        setPreviewOverride(false);
        setLiveGroupState({ groupId: '', group: null, error: null });
        setLiveMembersState({ groupId: '', members: [] });
        setAuthReady(true);
        return;
      }

      setPreviewOverride(false);

      try {
        const ensured = await ensureUserProfile(nextUser, loadSavedUnit());
        if (cancelled || currentAuthUid !== nextUser.uid) return;
        setProfile(ensured);
        setConfirmedGroupId(ensured.groupId);
        setUnit(ensured.tempUnit);
        activeProfileUnsubRef.current = subscribeToUserProfile(
          nextUser.uid,
          (updated, meta) => {
            if (!updated) return;
            setProfile(updated);
            if (pendingGroupMutationRef.current) return;
            setConfirmedGroupId((prev) =>
              resolveConfirmedGroupId(prev, updated.groupId, meta.hasPendingWrites),
            );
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
      detachGroupListeners();
      authUnsub();
    };
  }, [detachGroupListeners, detachProfileListener, notify]);

  const activeGroupId = user && confirmedGroupId ? confirmedGroupId : '';

  // Group & members realtime listeners (gated strictly on authenticated user + server-confirmed groupId)
  useEffect(() => {
    detachGroupListeners();
    if (!activeGroupId) return;

    let cancelled = false;
    let groupRetryTimer: number | null = null;
    let membersRetryTimer: number | null = null;
    let groupRetryCount = 0;
    let membersRetryCount = 0;
    let unsubGroup: (() => void) | null = null;
    let unsubMembers: (() => void) | null = null;

    const cleanup = () => {
      cancelled = true;
      if (groupRetryTimer !== null) {
        window.clearTimeout(groupRetryTimer);
        groupRetryTimer = null;
      }
      if (membersRetryTimer !== null) {
        window.clearTimeout(membersRetryTimer);
        membersRetryTimer = null;
      }
      unsubGroup?.();
      unsubGroup = null;
      unsubMembers?.();
      unsubMembers = null;
    };

    activeGroupUnsubRef.current = cleanup;

    const attachGroup = () => {
      if (cancelled) return;
      unsubGroup?.();
      unsubGroup = subscribeToGroup(
        activeGroupId,
        (group) => {
          if (cancelled) return;
          groupRetryCount = 0;
          setLiveGroupState({ groupId: activeGroupId, group, error: null });
        },
        () => {
          if (cancelled) return;
          unsubGroup?.();
          unsubGroup = null;
          if (groupRetryCount < GROUP_SYNC_RETRY_DELAYS_MS.length) {
            const delay = GROUP_SYNC_RETRY_DELAYS_MS[groupRetryCount];
            groupRetryCount += 1;
            groupRetryTimer = window.setTimeout(attachGroup, delay);
            return;
          }
          setLiveGroupState((prev) =>
            prev.groupId === activeGroupId && prev.group
              ? { ...prev, error: 'Could not sync group details.' }
              : { groupId: activeGroupId, group: null, error: 'Could not sync group details.' },
          );
          notify('Could not sync group details.');
        },
      );
    };

    const attachMembers = () => {
      if (cancelled) return;
      unsubMembers?.();
      unsubMembers = subscribeToMembers(
        activeGroupId,
        (members) => {
          if (cancelled) return;
          membersRetryCount = 0;
          setLiveMembersState({ groupId: activeGroupId, members });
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

    attachGroup();
    attachMembers();

    return () => {
      if (activeGroupUnsubRef.current === cleanup) {
        activeGroupUnsubRef.current = null;
      }
      cleanup();
    };
  }, [activeGroupId, groupSyncAttempt, detachGroupListeners, notify]);

  const liveGroup = activeGroupId && liveGroupState.groupId === activeGroupId
    ? liveGroupState.group
    : null;
  const groupSyncError = activeGroupId && liveGroupState.groupId === activeGroupId
    ? liveGroupState.error
    : null;
  const liveMembers = useMemo(
    () => (activeGroupId && liveMembersState.groupId === activeGroupId ? liveMembersState.members : []),
    [activeGroupId, liveMembersState],
  );

  const isAuthChecking = isFirebaseConfigured && !authReady;
  const isLiveSignedIn = Boolean(isFirebaseConfigured && user);
  const isProfileLoading = Boolean(isLiveSignedIn && profileLoadedForUid !== user?.uid);
  const isGroupLoading = Boolean(
    isLiveSignedIn && !isProfileLoading && activeGroupId && liveGroupState.groupId !== activeGroupId,
  );
  const isSessionLoading = isAuthChecking || isProfileLoading || isGroupLoading;
  const showSignInGate = Boolean(isFirebaseConfigured && authReady && !user && !previewOverride);
  const isPreviewMode = Boolean(!isLiveSignedIn && (!isFirebaseConfigured || previewOverride));

  const alreadyInPendingGroup = Boolean(
    isLiveSignedIn && liveGroup && pendingJoinCode && liveGroup.inviteCode === pendingJoinCode,
  );
  const effectivePendingJoinCode = alreadyInPendingGroup ? '' : pendingJoinCode;
  const isGroupSheetOpen =
    groupSheetOpen ||
    Boolean(
      isLiveSignedIn &&
        !isProfileLoading &&
        !isGroupLoading &&
        effectivePendingJoinCode &&
        !dismissedUrlJoin,
    );

  // Clean up redundant ?join= param if the signed-in user is already in that group.
  useEffect(() => {
    if (alreadyInPendingGroup) {
      clearInviteCodeFromUrl();
    }
  }, [alreadyInPendingGroup]);

  const activeGroup = isPreviewMode ? DEMO_GROUP : liveGroup;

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

  // Automatic batched weather sync whenever the set of unique rounded coordinate cells changes
  useEffect(() => {
    if (!cellSignature) return;
    const controller = new AbortController();
    const coords = parseCoordsFromSignature(cellSignature);

    let active = true;
    void fetchBatchedWeather(coords, { forceRefresh: false, signal: controller.signal })
      .then((result) => {
        if (!active) return;
        setWeatherByCell((prev) => ({ ...prev, ...result.snapshots }));
        setWeatherStats({
          uniqueCells: result.uniqueCells,
          usedStaleFallback: result.usedStaleFallback,
        });
      })
      .catch((err) => {
        if (!active || (err instanceof DOMException && err.name === 'AbortError')) return;
        notify('Could not refresh weather right now');
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [cellSignature, notify]);

  const handleManualRefresh = async () => {
    if (!cellSignature) return;
    const coords = parseCoordsFromSignature(cellSignature);
    setWeatherLoading(true);
    try {
      const result = await fetchBatchedWeather(coords, { forceRefresh: true });
      setWeatherByCell((prev) => ({ ...prev, ...result.snapshots }));
      setWeatherStats({
        uniqueCells: result.uniqueCells,
        usedStaleFallback: result.usedStaleFallback,
      });
      notify(
        result.usedStaleFallback
          ? 'Offline — showing last cached weather'
          : `Updated ${result.uniqueCells} ${result.uniqueCells === 1 ? 'city' : 'cities'}`,
      );
    } catch {
      notify('Weather refresh failed');
    } finally {
      setWeatherLoading(false);
    }
  };

  // Sorted cards
  const sortedMembers = useMemo(() => {
    const list = [...displayedMembers];
    const getWeather = (m: FriendMember) =>
      m.locationSource !== 'unset' && m.city
        ? weatherByCell[cellKeyFor(m.lat, m.lon)]
        : undefined;

    list.sort((a, b) => {
      const aHas = a.locationSource !== 'unset' && Boolean(a.city);
      const bHas = b.locationSource !== 'unset' && Boolean(b.city);
      if (aHas !== bHas) return aHas ? -1 : 1;

      const wa = getWeather(a);
      const wb = getWeather(b);

      if (sortMode === 'warmest') {
        const ta = wa?.tempC ?? -999;
        const tb = wb?.tempC ?? -999;
        if (tb !== ta) return tb - ta;
      } else if (sortMode === 'coldest') {
        const ta = wa?.tempC ?? 999;
        const tb = wb?.tempC ?? 999;
        if (ta !== tb) return ta - tb;
      } else if (sortMode === 'localTime') {
        const ma = wa ? getLocalMinutesOfDay(wa.timezone, wa.utcOffsetSeconds, now) : 9999;
        const mb = wb ? getLocalMinutesOfDay(wb.timezone, wb.utcOffsetSeconds, now) : 9999;
        if (ma !== mb) return ma - mb;
      } else if (sortMode === 'updated') {
        if (b.updatedAtMs !== a.updatedAtMs) return b.updatedAtMs - a.updatedAtMs;
      }

      return a.displayName.localeCompare(b.displayName);
    });

    return list;
  }, [displayedMembers, weatherByCell, sortMode, now]);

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

  const handleSelectLocation = async (location: CoarseLocation, source: 'gps' | 'manual') => {
    if (isPreviewMode) {
      const updatedAtMs = Date.now();
      setDemoMembers((prev) =>
        prev.map((member) => {
          if (member.uid !== DEMO_SELF_UID) return member;
          const next = {
            ...member,
            city: location.city,
            country: location.country,
            lat: location.lat,
            lon: location.lon,
            locationSource: source,
            updatedAtMs,
          };
          try {
            window.localStorage.setItem(DEMO_SELF_STORAGE_KEY, JSON.stringify(next));
          } catch {
            // ignore
          }
          return next;
        }),
      );
      setSyncPromptDismissed(true);
      try {
        window.sessionStorage.setItem(SYNC_DISMISSED_KEY, '1');
      } catch {
        // ignore
      }
      notify(`Checked in to ${location.city}`);
      return;
    }

    if (!user || !activeGroupId) {
      setGroupSheetOpen(true);
      notify('Join or create a group first');
      return;
    }

    await updateMemberLocation(activeGroupId, user.uid, location, source);
    setSyncPromptDismissed(true);
    notify(`Checked in to ${location.city}`);
  };

  const handleQuickGpsSync = async () => {
    setQuickLocating(true);
    try {
      const coarse = await requestForegroundCity();
      await handleSelectLocation(coarse, 'gps');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Location unavailable — pick a city manually');
      setLocationSheetOpen(true);
    } finally {
      setQuickLocating(false);
    }
  };

  const handleSaveProfile = async (patch: { displayName: string; avatarEmoji: string }) => {
    if (isPreviewMode) {
      setDemoMembers((prev) =>
        prev.map((member) => {
          if (member.uid !== DEMO_SELF_UID) return member;
          const next = {
            ...member,
            displayName: patch.displayName,
            avatarEmoji: patch.avatarEmoji,
          };
          try {
            window.localStorage.setItem(DEMO_SELF_STORAGE_KEY, JSON.stringify(next));
          } catch {
            // ignore
          }
          return next;
        }),
      );
      notify('Profile updated');
      return;
    }

    if (!user) return;
    await updateMemberProfile(user.uid, activeGroupId || null, patch);
    notify('Profile updated');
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
    if (!user || !profile) return;
    const previousGroupId = activeGroupId;
    let commitStarted = false;
    try {
      const created = await createFriendGroup(user, profile, groupName, {
        onBeforeCommit: () => {
          commitStarted = true;
          pendingGroupMutationRef.current = true;
          detachGroupListeners();
          setConfirmedGroupId('');
        },
      });
      pendingGroupMutationRef.current = false;
      setLiveGroupState({
        groupId: created.groupId,
        group: {
          id: created.groupId,
          name: created.groupName,
          inviteCode: created.inviteCode,
          createdBy: user.uid,
          createdAtMs: Date.now(),
        },
        error: null,
      });
      setConfirmedGroupId(created.groupId);
      setGroupSheetOpen(true);
      setPendingJoinCode('');
      clearInviteCodeFromUrl();
      notify(`Group created · Code ${created.inviteCode}`);
    } catch (error) {
      pendingGroupMutationRef.current = false;
      if (commitStarted && previousGroupId) {
        setConfirmedGroupId(previousGroupId);
        setGroupSyncAttempt((n) => n + 1);
      }
      throw error;
    }
  };

  const handleJoinGroup = async (code: string) => {
    if (!user || !profile) return;
    const previousGroupId = activeGroupId;
    let commitStarted = false;
    try {
      const joined = await joinFriendGroupByCode(user, profile, code, {
        onBeforeCommit: () => {
          commitStarted = true;
          pendingGroupMutationRef.current = true;
          detachGroupListeners();
          setConfirmedGroupId('');
        },
      });
      pendingGroupMutationRef.current = false;
      setConfirmedGroupId(joined.groupId);
      setPendingJoinCode('');
      setDismissedUrlJoin(true);
      clearInviteCodeFromUrl();
      notify(`Joined ${joined.groupName}`);
    } catch (error) {
      pendingGroupMutationRef.current = false;
      if (commitStarted && previousGroupId) {
        setConfirmedGroupId(previousGroupId);
        setGroupSyncAttempt((n) => n + 1);
      }
      throw error;
    }
  };

  const handleLeaveGroup = async () => {
    if (!user || !activeGroupId) return;
    const previousGroupId = activeGroupId;
    pendingGroupMutationRef.current = true;
    detachGroupListeners();
    setConfirmedGroupId('');
    try {
      await leaveFriendGroup(user.uid, previousGroupId);
      pendingGroupMutationRef.current = false;
      setLiveGroupState({ groupId: '', group: null, error: null });
      setLiveMembersState({ groupId: '', members: [] });
      setShowSampleWithLive(false);
      notify('Left friend group');
    } catch (error) {
      pendingGroupMutationRef.current = false;
      setConfirmedGroupId(previousGroupId);
      setGroupSyncAttempt((n) => n + 1);
      throw error;
    }
  };

  const handleRetryGroupSync = () => {
    setLiveGroupState({ groupId: '', group: null, error: null });
    setGroupSyncAttempt((n) => n + 1);
  };

  const handleInstallPwa = async () => {
    if (!installPrompt) return;
    await installPrompt.prompt();
    await installPrompt.userChoice;
    setInstallPrompt(null);
  };

  const showGroupErrorCard = Boolean(
    !isSessionLoading && isLiveSignedIn && !activeGroup && groupSyncError,
  );
  const showJoinPromptCard = Boolean(
    !isSessionLoading && isLiveSignedIn && !activeGroup && !groupSyncError,
  );
  const showBoard = !isSessionLoading && !showSignInGate && !showJoinPromptCard && !showGroupErrorCard;
  const needsCityPrompt =
    showBoard &&
    !syncPromptDismissed &&
    ((isLiveSignedIn && Boolean(activeGroup) && selfMember?.locationSource === 'unset') ||
      (isPreviewMode && selfMember?.locationSource !== 'gps'));

  const anyMissingWeather = displayedMembers.some(
    (m) =>
      m.locationSource !== 'unset' &&
      Boolean(m.city) &&
      !weatherByCell[cellKeyFor(m.lat, m.lon)],
  );

  const headerTitle = showBoard && activeGroup ? activeGroup.name : 'Weather Friends';
  const headerSubtitle = isSessionLoading
    ? 'Syncing…'
    : showSignInGate
      ? 'Sign in to sync'
      : isPreviewMode
        ? `Preview · ${displayedMembers.length} friends`
        : showGroupErrorCard
          ? 'Sync issue'
          : activeGroup
            ? `${liveMembers.length} ${liveMembers.length === 1 ? 'friend' : 'friends'}`
            : 'No group yet';

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="header-inner">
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

            <div className="unit-toggle" role="group" aria-label="Temperature unit">
              <button
                type="button"
                id="btn-unit-f"
                className={`unit-btn ${unit === 'F' ? 'active' : ''}`}
                aria-pressed={unit === 'F'}
                onClick={() => handleChangeUnit('F')}
              >
                °F
              </button>
              <button
                type="button"
                id="btn-unit-c"
                className={`unit-btn ${unit === 'C' ? 'active' : ''}`}
                aria-pressed={unit === 'C'}
                onClick={() => handleChangeUnit('C')}
              >
                °C
              </button>
            </div>

            {!showSignInGate && !isSessionLoading && (
              <>
                <button
                  type="button"
                  id="btn-open-group"
                  className="icon-btn"
                  onClick={() => setGroupSheetOpen(true)}
                  aria-label="Invite friends or switch group"
                  title="Invite friends"
                >
                  <UserPlus size={16} />
                </button>

                <button
                  type="button"
                  id="btn-open-profile"
                  className="avatar-btn"
                  onClick={() => setProfileSheetOpen(true)}
                  aria-label="Your profile and settings"
                  title="Profile"
                >
                  {selfMember?.avatarEmoji || profile?.avatarEmoji || '☀️'}
                </button>
              </>
            )}
          </div>
        </div>
      </header>

      <main className="main-content">
        {needsCityPrompt && (
          <section className="sync-banner" aria-label="Sync your city">
            <div className="sync-banner-copy">
              <span className="sync-banner-title">Share your current city?</span>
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
        )}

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
              We couldn’t reach your friend group right now. Try syncing again, or join or create a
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
                onClick={() => setGroupSheetOpen(true)}
              >
                <span>Group options</span>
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
            <button
              type="button"
              className="pill-btn primary"
              style={{ height: 40, padding: '0 18px', marginTop: 6 }}
              onClick={() => setGroupSheetOpen(true)}
            >
              <UserPlus size={15} />
              <span>Enter invite code or create group</span>
            </button>
          </section>
        ) : (
          <>
            <div className="controls-strip">
              <div className="sort-pills" role="tablist" aria-label="Sort friends">
                {SORT_OPTIONS.map((option) => (
                  <button
                    key={option.id}
                    type="button"
                    role="tab"
                    id={`sort-${option.id}`}
                    aria-selected={sortMode === option.id}
                    className={`sort-pill ${sortMode === option.id ? 'active' : ''}`}
                    onClick={() => handleChangeSort(option.id)}
                  >
                    {option.label}
                  </button>
                ))}
              </div>

              <button
                type="button"
                id="btn-refresh-weather"
                className="refresh-btn"
                onClick={() => void handleManualRefresh()}
                disabled={weatherLoading}
                aria-label="Refresh weather"
                title="Refresh weather"
              >
                <RefreshCw size={15} className={weatherLoading ? 'spin' : ''} />
              </button>
            </div>

            <section className="cards-grid" aria-label="Friends weather overview">
              {sortedMembers.map((member) => {
                const weather =
                  member.locationSource !== 'unset' && member.city
                    ? weatherByCell[cellKeyFor(member.lat, member.lon)]
                    : undefined;
                return (
                  <FriendCard
                    key={member.uid}
                    member={member}
                    weather={weather}
                    unit={unit}
                    isSelf={member.uid === selfUid}
                    isLoading={weatherLoading || anyMissingWeather}
                    now={now}
                    onSetSelfCity={() => setLocationSheetOpen(true)}
                  />
                );
              })}
            </section>

            <footer className="board-footnote">
              <span>Tap any card for details</span>
              {weatherStats && (
                <>
                  <span>·</span>
                  <span>
                    {weatherStats.uniqueCells}{' '}
                    {weatherStats.uniqueCells === 1 ? 'city' : 'cities'} synced
                  </span>
                </>
              )}
              {isPreviewMode && (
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

      {showBoard && (
        <div className="floating-dock">
          <button
            type="button"
            id="btn-floating-checkin"
            className="dock-pill"
            onClick={() => setLocationSheetOpen(true)}
          >
            <MapPin size={16} />
            <span className="dock-pill-city">
              {selfMember?.locationSource !== 'unset' && selfMember?.city
                ? selfMember.city
                : 'Set your city'}
            </span>
          </button>
        </div>
      )}

      {toast && (
        <div className="toast" role="status" aria-live="polite">
          {toast}
        </div>
      )}

      <LocationSheet
        open={locationSheetOpen}
        currentCity={selfMember?.locationSource !== 'unset' ? selfMember?.city || '' : ''}
        onClose={() => setLocationSheetOpen(false)}
        onSelectLocation={handleSelectLocation}
      />

      <GroupSheet
        open={isGroupSheetOpen}
        onClose={() => {
          setGroupSheetOpen(false);
          if (pendingJoinCode) {
            setDismissedUrlJoin(true);
          }
          if (isLiveSignedIn && activeGroup && pendingJoinCode) {
            setPendingJoinCode('');
            clearInviteCodeFromUrl();
          }
        }}
        isPreviewMode={isPreviewMode}
        isSignedIn={isLiveSignedIn}
        activeGroup={activeGroup}
        memberCount={isPreviewMode ? demoMembers.length : liveMembers.length}
        pendingJoinCode={effectivePendingJoinCode}
        showSampleWithLive={showSampleWithLive}
        onToggleSampleWithLive={setShowSampleWithLive}
        onSignIn={handleSignIn}
        onCreateGroup={handleCreateGroup}
        onJoinGroup={handleJoinGroup}
        onLeaveGroup={handleLeaveGroup}
        onNotify={notify}
      />

      <ProfileSheet
        open={profileSheetOpen}
        onClose={() => setProfileSheetOpen(false)}
        displayName={selfMember?.displayName || profile?.displayName || 'You'}
        avatarEmoji={selfMember?.avatarEmoji || profile?.avatarEmoji || '☀️'}
        tempUnit={unit}
        isSignedIn={isLiveSignedIn}
        userEmail={user?.email}
        canInstallPwa={Boolean(installPrompt)}
        isIosSafari={isIosSafari}
        isStandalonePwa={isStandalonePwa}
        onSaveProfile={handleSaveProfile}
        onChangeUnit={handleChangeUnit}
        onSignIn={handleSignIn}
        onSignOut={async () => {
          detachGroupListeners();
          detachProfileListener();
          pendingGroupMutationRef.current = false;
          setConfirmedGroupId('');
          await signOutUser();
          notify('Signed out');
        }}
        onInstallPwa={handleInstallPwa}
      />
    </div>
  );
}

export default App;
