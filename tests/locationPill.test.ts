import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test } from 'bun:test';
import {
  getLocationHelpSteps,
  resolveLocationDisabledPillState,
  subscribeGeolocationPermission,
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

  test('shows Location unavailable · Retry when live lookup reports unavailable without denial', () => {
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
  test('emits initial state, reacts to live change events, and detaches on unsubscribe', async () => {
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
      const seen: GeolocationPermissionState[] = [];
      const unsub = subscribeGeolocationPermission((state) => {
        seen.push(state);
      });

      await Promise.resolve();
      await Promise.resolve();
      expect(seen).toEqual(['denied']);
      expect(listeners.size).toBe(1);

      fakeStatus.state = 'granted';
      for (const cb of listeners) cb();
      expect(seen).toEqual(['denied', 'granted']);

      unsub();
      expect(listeners.size).toBe(0);

      fakeStatus.state = 'prompt';
      for (const cb of listeners) cb();
      expect(seen).toEqual(['denied', 'granted']);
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

  test('resets attemptedLocationKeyRef if StrictMode or an effect cleanup cancels before completion', () => {
    expect(appSource).toContain('if (!completed && attemptedLocationKeyRef.current === locationSyncKey)');
  });

  test('defines subtle amber dark and light mode pill styles without horizontal overflow', () => {
    expect(cssSource).toContain('.location-status-pill {');
    expect(cssSource).toContain('border-radius: var(--radius-pill);');
    expect(cssSource).toContain('max-width: 100%;');
  });
});
