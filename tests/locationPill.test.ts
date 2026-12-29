import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test } from 'bun:test';
import {
  applyGeolocationPermissionEvent,
  applyLocationLookupFailure,
  applyLocationLookupSuccess,
  getLocationHelpSteps,
  INITIAL_LOCATION_PERMISSION_STATUS,
  resolveLocationDisabledPillState,
  shouldProbeLocationOnReturn,
  subscribeGeolocationPermission,
  type GeolocationPermissionChangeMeta,
  type GeolocationPermissionState,
} from '../src/lib/geo';

describe('resolveLocationDisabledPillState', () => {
  const base = {
    showBoard: true,
    hasActiveGroup: true,
    isPreviewMode: false,
    autoLocationSyncing: false,
    permissionState: 'granted' as GeolocationPermissionState,
    geoPermissionDenied: false,
    autoLocationFailedReason: null,
  };

  test('stays hidden when board or active group is not shown', () => {
    expect(
      resolveLocationDisabledPillState({ ...base, showBoard: false, permissionState: 'denied' })
        .visible,
    ).toBe(false);
    expect(
      resolveLocationDisabledPillState({ ...base, hasActiveGroup: false, geoPermissionDenied: true })
        .visible,
    ).toBe(false);
  });

  test('stays hidden while granted or while live auto-sync is still running normally', () => {
    expect(resolveLocationDisabledPillState(base).visible).toBe(false);
    expect(
      resolveLocationDisabledPillState({
        ...base,
        permissionState: 'prompt',
        autoLocationSyncing: true,
      }).visible,
    ).toBe(false);
    expect(
      resolveLocationDisabledPillState({
        ...base,
        permissionState: 'prompt',
        autoLocationSyncing: false,
        autoLocationFailedReason: null,
      }).visible,
    ).toBe(false);
  });

  test('stays hidden after a verified live lookup even if permissionState is stale denied', () => {
    expect(
      resolveLocationDisabledPillState({
        ...base,
        permissionState: 'denied',
        geoPermissionDenied: false,
        autoLocationFailedReason: null,
        verifiedGranted: true,
      }),
    ).toEqual({
      visible: false,
      label: '',
      actionLabel: '',
    });
  });

  test('waits for live auto-sync probe before showing pill on unverified initial denied state', () => {
    expect(
      resolveLocationDisabledPillState({
        ...base,
        permissionState: 'denied',
        geoPermissionDenied: false,
        autoLocationSyncing: true,
      }).visible,
    ).toBe(false);

    // Once confirmed by lookup or live browser revocation, it shows immediately
    expect(
      resolveLocationDisabledPillState({
        ...base,
        permissionState: 'denied',
        geoPermissionDenied: true,
        autoLocationSyncing: true,
      }),
    ).toEqual({
      visible: true,
      label: 'Location off',
      actionLabel: 'Enable',
    });
  });

  test('shows Location off · Enable when browser permission is denied or OS denied geolocation', () => {
    expect(
      resolveLocationDisabledPillState({ ...base, permissionState: 'denied' }),
    ).toEqual({
      visible: true,
      label: 'Location off',
      actionLabel: 'Enable',
    });

    // OS-level Location Services off can reject with PERMISSION_DENIED even if permissions.query reports granted
    expect(
      resolveLocationDisabledPillState({
        ...base,
        permissionState: 'granted',
        geoPermissionDenied: true,
      }),
    ).toEqual({
      visible: true,
      label: 'Location off',
      actionLabel: 'Enable',
    });
  });

  test('shows Location off · Enable in live mode when prompt timed out or was reset from blocked to ask', () => {
    expect(
      resolveLocationDisabledPillState({
        ...base,
        permissionState: 'prompt',
        autoLocationFailedReason: 'timeout',
      }),
    ).toEqual({
      visible: true,
      label: 'Location off',
      actionLabel: 'Enable',
    });

    expect(
      resolveLocationDisabledPillState({
        ...base,
        permissionState: 'prompt',
        autoLocationFailedReason: 'prompt_needed',
      }),
    ).toEqual({
      visible: true,
      label: 'Location off',
      actionLabel: 'Enable',
    });
  });

  test('shows Location unavailable · Retry when live lookup reports unavailable or times out after grant', () => {
    expect(
      resolveLocationDisabledPillState({
        ...base,
        permissionState: 'granted',
        autoLocationFailedReason: 'unavailable',
      }),
    ).toEqual({
      visible: true,
      label: 'Location unavailable',
      actionLabel: 'Retry',
    });

    expect(
      resolveLocationDisabledPillState({
        ...base,
        permissionState: 'granted',
        autoLocationFailedReason: 'timeout',
        verifiedGranted: true,
      }),
    ).toEqual({
      visible: true,
      label: 'Location unavailable',
      actionLabel: 'Retry',
    });
  });

  test('only shows in preview mode when browser location is explicitly denied', () => {
    expect(
      resolveLocationDisabledPillState({
        ...base,
        isPreviewMode: true,
        permissionState: 'prompt',
        autoLocationFailedReason: 'timeout',
      }).visible,
    ).toBe(false);

    expect(
      resolveLocationDisabledPillState({
        ...base,
        isPreviewMode: true,
        permissionState: 'denied',
      }),
    ).toEqual({
      visible: true,
      label: 'Location off',
      actionLabel: 'Enable',
    });
  });
});

describe('location permission status transitions', () => {
  const pillFromStatus = (status: ReturnType<typeof applyLocationLookupSuccess>, isPreviewMode = false) =>
    resolveLocationDisabledPillState({
      showBoard: true,
      hasActiveGroup: true,
      isPreviewMode,
      autoLocationSyncing: false,
      permissionState: status.permissionState,
      geoPermissionDenied: status.geoPermissionDenied,
      autoLocationFailedReason: status.autoLocationFailedReason,
      verifiedGranted: status.verifiedGranted,
    });

  test('clears Location off pill after a live lookup succeeds even when PermissionStatus stayed denied', () => {
    const initiallyDenied = applyGeolocationPermissionEvent(
      INITIAL_LOCATION_PERMISSION_STATUS,
      'denied',
      'initial',
    ).nextState;
    const afterLookupDenied = applyLocationLookupFailure(initiallyDenied, 'denied');
    expect(pillFromStatus(afterLookupDenied)).toEqual({
      visible: true,
      label: 'Location off',
      actionLabel: 'Enable',
    });

    // User enables location in iOS Settings and taps Enable -> getCurrentPosition succeeds
    // while navigator.permissions never fires a change event.
    const afterSuccess = applyLocationLookupSuccess();
    expect(afterSuccess).toEqual({
      permissionState: 'granted',
      geoPermissionDenied: false,
      autoLocationFailedReason: null,
      verifiedGranted: true,
    });
    expect(pillFromStatus(afterSuccess).visible).toBe(false);
    expect(pillFromStatus(afterSuccess, true).visible).toBe(false);
  });

  test('ignores stale passive denied/prompt queries after a verified live lookup (iOS Safari/PWA)', () => {
    const verified = applyLocationLookupSuccess();

    const staleQueryDenied = applyGeolocationPermissionEvent(verified, 'denied', 'query');
    expect(staleQueryDenied.nextState).toEqual(verified);
    expect(pillFromStatus(staleQueryDenied.nextState).visible).toBe(false);

    const staleInitialDenied = applyGeolocationPermissionEvent(verified, 'denied', 'initial');
    expect(staleInitialDenied.nextState).toEqual(verified);
    expect(pillFromStatus(staleInitialDenied.nextState).visible).toBe(false);

    const safariPromptQuery = applyGeolocationPermissionEvent(verified, 'prompt', 'query');
    expect(safariPromptQuery.nextState).toEqual(verified);
    expect(pillFromStatus(safariPromptQuery.nextState).visible).toBe(false);
  });

  test('shows Location off immediately when browser fires a live permission change to denied', () => {
    const verified = applyLocationLookupSuccess();
    const revoked = applyGeolocationPermissionEvent(verified, 'denied', 'change');
    expect(revoked.nextState).toEqual({
      permissionState: 'denied',
      geoPermissionDenied: true,
      autoLocationFailedReason: 'denied',
      verifiedGranted: false,
    });
    expect(pillFromStatus(revoked.nextState)).toEqual({
      visible: true,
      label: 'Location off',
      actionLabel: 'Enable',
    });
  });

  test('shows Location off again if a later live lookup gets PERMISSION_DENIED after earlier grant', () => {
    const verified = applyLocationLookupSuccess();
    const deniedLater = applyLocationLookupFailure(verified, 'denied');
    expect(deniedLater).toEqual({
      permissionState: 'unknown',
      geoPermissionDenied: true,
      autoLocationFailedReason: 'denied',
      verifiedGranted: false,
    });
    expect(pillFromStatus(deniedLater)).toEqual({
      visible: true,
      label: 'Location off',
      actionLabel: 'Enable',
    });

    // A subsequent Safari 'prompt' query does not falsely clear OS-level denial
    const safariPoll = applyGeolocationPermissionEvent(deniedLater, 'prompt', 'query');
    expect(safariPoll.nextState.geoPermissionDenied).toBe(true);
    expect(pillFromStatus(safariPoll.nextState).visible).toBe(true);
  });

  test('recovers cleanly on live change from denied to granted or prompt', () => {
    const denied = applyLocationLookupFailure(
      applyGeolocationPermissionEvent(INITIAL_LOCATION_PERMISSION_STATUS, 'denied', 'initial')
        .nextState,
      'denied',
    );

    const grantedChange = applyGeolocationPermissionEvent(denied, 'granted', 'change');
    expect(grantedChange.shouldRecover).toBe(true);
    expect(grantedChange.closeHelpSheet).toBe(true);
    expect(pillFromStatus(grantedChange.nextState).visible).toBe(false);

    const promptReset = applyGeolocationPermissionEvent(denied, 'prompt', 'change');
    expect(promptReset.shouldRecover).toBe(false);
    expect(promptReset.nextState).toEqual({
      permissionState: 'prompt',
      geoPermissionDenied: false,
      autoLocationFailedReason: 'prompt_needed',
      verifiedGranted: false,
    });
    expect(pillFromStatus(promptReset.nextState)).toEqual({
      visible: true,
      label: 'Location off',
      actionLabel: 'Enable',
    });
  });

  test('preserves OS-level denial when browser permissions.query still reports granted', () => {
    const osDeniedEarly = applyLocationLookupFailure(INITIAL_LOCATION_PERMISSION_STATUS, 'denied');
    const initialGranted = applyGeolocationPermissionEvent(osDeniedEarly, 'granted', 'initial');
    expect(initialGranted.shouldRecover).toBe(false);
    expect(initialGranted.nextState.geoPermissionDenied).toBe(true);
    expect(pillFromStatus(initialGranted.nextState).visible).toBe(true);

    // Returning from OS Settings triggers silent recovery while keeping pill until lookup confirms
    const returnQuery = applyGeolocationPermissionEvent(
      initialGranted.nextState,
      'granted',
      'query',
    );
    expect(returnQuery.shouldRecover).toBe(true);
    expect(returnQuery.nextState.geoPermissionDenied).toBe(true);
    expect(returnQuery.closeHelpSheet).toBe(false);
  });
});

describe('shouldProbeLocationOnReturn', () => {
  test('probes when permission transitioned to granted or on background return from iOS Settings', () => {
    expect(
      shouldProbeLocationOnReturn({
        allowAutoRecover: true,
        transitionShouldRecover: true,
        returnedFromBackground: false,
        queriedPermissionState: 'granted',
        locationHelpOpen: false,
      }),
    ).toBe(true);

    // Stale WebKit 'denied' after returning from iOS Settings
    expect(
      shouldProbeLocationOnReturn({
        allowAutoRecover: true,
        transitionShouldRecover: false,
        returnedFromBackground: true,
        queriedPermissionState: 'denied',
        locationHelpOpen: false,
      }),
    ).toBe(true);

    // Safari returns 'prompt' even when site was set to Allow while Enable Location sheet was open
    expect(
      shouldProbeLocationOnReturn({
        allowAutoRecover: true,
        transitionShouldRecover: false,
        returnedFromBackground: true,
        queriedPermissionState: 'prompt',
        locationHelpOpen: true,
      }),
    ).toBe(true);
  });

  test('avoids unsolicited prompts on plain focus or prompt-state tab switches', () => {
    expect(
      shouldProbeLocationOnReturn({
        allowAutoRecover: true,
        transitionShouldRecover: false,
        returnedFromBackground: false,
        queriedPermissionState: 'denied',
        locationHelpOpen: true,
      }),
    ).toBe(false);

    expect(
      shouldProbeLocationOnReturn({
        allowAutoRecover: true,
        transitionShouldRecover: false,
        returnedFromBackground: true,
        queriedPermissionState: 'prompt',
        locationHelpOpen: false,
      }),
    ).toBe(false);

    expect(
      shouldProbeLocationOnReturn({
        allowAutoRecover: false,
        transitionShouldRecover: true,
        returnedFromBackground: true,
        queriedPermissionState: 'granted',
        locationHelpOpen: false,
      }),
    ).toBe(false);
  });
});

describe('getLocationHelpSteps', () => {
  test('returns Chrome/Chromium desktop instructions by default', () => {
    const steps = getLocationHelpSteps(
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    );
    expect(steps).toHaveLength(2);
    expect(steps[0].detail).toContain('address bar');
    expect(steps[1].detail).toContain('Location Services');
  });

  test('returns iOS Safari/PWA instructions for iPhone and iPad', () => {
    const iphoneSteps = getLocationHelpSteps(
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1',
    );
    expect(iphoneSteps[0].detail).toContain('Safari Websites');

    const ipadSteps = getLocationHelpSteps(
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15',
      5,
    );
    expect(ipadSteps[0].detail).toContain('Safari Websites');
  });

  test('returns desktop Safari and Firefox specific instructions', () => {
    const safariSteps = getLocationHelpSteps(
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15',
      0,
    );
    expect(safariSteps[0].detail).toContain('Settings for This Website');

    const firefoxSteps = getLocationHelpSteps(
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:133.0) Gecko/20100101 Firefox/133.0',
    );
    expect(firefoxSteps[0].title).toContain('Firefox');
  });
});

describe('subscribeGeolocationPermission', () => {
  test('emits initial state with source metadata, reacts to live change events, and detaches on unsubscribe', async () => {
    const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    const listeners = new Set<() => void>();
    const fakeStatus = {
      state: 'denied',
      onchange: null as ((event: Event) => void) | null,
      addEventListener(type: string, cb: () => void) {
        if (type === 'change') listeners.add(cb);
      },
      removeEventListener(type: string, cb: () => void) {
        if (type === 'change') listeners.delete(cb);
      },
    };

    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: {
        geolocation: {},
        permissions: {
          query: async () => fakeStatus,
        },
      },
    });

    try {
      const seen: Array<{ state: GeolocationPermissionState; source: GeolocationPermissionChangeMeta['source'] }> = [];
      const unsub = subscribeGeolocationPermission((state, meta) => {
        seen.push({ state, source: meta.source });
      });

      await Promise.resolve();
      await Promise.resolve();
      expect(seen).toEqual([{ state: 'denied', source: 'initial' }]);
      expect(listeners.size).toBe(1);

      fakeStatus.state = 'granted';
      for (const cb of listeners) cb();
      expect(seen).toEqual([
        { state: 'denied', source: 'initial' },
        { state: 'granted', source: 'change' },
      ]);

      unsub();
      expect(listeners.size).toBe(0);

      fakeStatus.state = 'prompt';
      for (const cb of listeners) cb();
      expect(seen).toEqual([
        { state: 'denied', source: 'initial' },
        { state: 'granted', source: 'change' },
      ]);
    } finally {
      if (originalNavigator) {
        Object.defineProperty(globalThis, 'navigator', originalNavigator);
      } else {
        delete (globalThis as { navigator?: unknown }).navigator;
      }
    }
  });
});

describe('bottom location pill wiring invariants', () => {
  const appSource = readFileSync(resolve(import.meta.dir, '../src/App.tsx'), 'utf8');
  const cssSource = readFileSync(resolve(import.meta.dir, '../src/index.css'), 'utf8');

  test('renders the location status pill directly after the cards grid and before the board footnote', () => {
    const cardsEnd = appSource.indexOf('</section>');
    const pillIndex = appSource.indexOf('id="btn-enable-location-pill"');
    const footnoteIndex = appSource.indexOf('<footer className="board-footnote">');
    expect(cardsEnd).toBeGreaterThan(-1);
    expect(pillIndex).toBeGreaterThan(cardsEnd);
    expect(footnoteIndex).toBeGreaterThan(pillIndex);
  });

  test('upgrades permission status via applyLocationLookupSuccess and passes verifiedGranted to the pill resolver', () => {
    expect(appSource).toContain('const nextStatus = applyLocationLookupSuccess();');
    expect(appSource).toContain('verifiedGranted: locationStatus.verifiedGranted');
    expect(appSource).toContain('locationLookupSeqRef.current !== seqAtStart');
    expect(appSource).toContain('quickLocatingRef.current || recoveringLocationRef.current');
  });

  test('does not block live auto-sync solely on a stale permissions.query denied value', () => {
    const autoSyncStart = appSource.indexOf('const shouldAutoSyncLocation = Boolean(');
    const autoSyncEnd = appSource.indexOf('// Grouped & sorted city cards');
    expect(autoSyncStart).toBeGreaterThan(-1);
    expect(autoSyncEnd).toBeGreaterThan(autoSyncStart);
    const autoSyncSlice = appSource.slice(autoSyncStart, autoSyncEnd);
    expect(autoSyncSlice).not.toContain('getGeolocationPermissionState()');
    expect(autoSyncSlice).not.toContain("permissionState !== 'denied'");
    expect(autoSyncSlice).toContain('requestForegroundCity()');
  });

  test('resets attemptedLocationKeyRef if StrictMode or an effect cleanup cancels before completion', () => {
    expect(appSource).toContain('if (!completed && attemptedLocationKeyRef.current === locationSyncKey)');
  });

  test('defines subtle amber dark and light mode pill styles without horizontal overflow', () => {
    expect(cssSource).toContain('.location-status-pill {');
    expect(cssSource).toContain('border-radius: var(--radius-pill);');
    expect(cssSource).toContain('max-width: 100%;');
  });
});
