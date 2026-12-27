import { describe, expect, test } from 'bun:test';
import {
  computeDismissDurationMs,
  computeDragProgress,
  computeDragVelocity,
  computeSheetDragOffset,
  getDismissDistanceThreshold,
  parseTranslateY,
  SHEET_UPWARD_MAX_OVERSHOOT_PX,
  shouldDismissSheet,
} from '../src/lib/sheetDrag';

describe('computeSheetDragOffset', () => {
  test('tracks downward drags 1:1', () => {
    expect(computeSheetDragOffset(0)).toBe(0);
    expect(computeSheetDragOffset(42)).toBe(42);
    expect(computeSheetDragOffset(240)).toBe(240);
  });

  test('applies monotonic rubber-band resistance for upward drags capped below max overshoot', () => {
    const smallPull = computeSheetDragOffset(-20);
    const mediumPull = computeSheetDragOffset(-100);
    const hugePull = computeSheetDragOffset(-10_000);

    expect(smallPull).toBeLessThan(0);
    expect(smallPull).toBeGreaterThan(-20);
    expect(mediumPull).toBeLessThan(smallPull);
    expect(hugePull).toBeLessThan(mediumPull);
    expect(Math.abs(hugePull)).toBeLessThan(SHEET_UPWARD_MAX_OVERSHOOT_PX);
  });

  test('handles non-finite inputs safely', () => {
    expect(computeSheetDragOffset(Number.NaN)).toBe(0);
    expect(computeSheetDragOffset(Number.POSITIVE_INFINITY)).toBe(0);
  });
});

describe('computeDragProgress', () => {
  test('clamps dismiss progress between 0 and 1', () => {
    expect(computeDragProgress(-12, 400)).toBe(0);
    expect(computeDragProgress(0, 400)).toBe(0);
    expect(computeDragProgress(100, 400)).toBeCloseTo(0.25, 5);
    expect(computeDragProgress(400, 400)).toBe(1);
    expect(computeDragProgress(600, 400)).toBe(1);
  });
});

describe('computeDragVelocity', () => {
  test('computes downward velocity over the trailing window', () => {
    const velocity = computeDragVelocity(
      [
        { y: 100, timeMs: 0 },
        { y: 110, timeMs: 50 },
        { y: 150, timeMs: 100 },
        { y: 210, timeMs: 150 },
      ],
      160,
    );
    // Anchor at t=50 (window start = 50): (210 - 110) / (150 - 50) = 1.0 px/ms
    expect(velocity).toBeCloseTo(1.0, 5);
  });

  test('returns 0 when the pointer paused before release', () => {
    const velocity = computeDragVelocity(
      [
        { y: 100, timeMs: 0 },
        { y: 220, timeMs: 60 },
      ],
      200,
    );
    expect(velocity).toBe(0);
  });

  test('returns negative velocity when flicking back upward', () => {
    const velocity = computeDragVelocity(
      [
        { y: 200, timeMs: 100 },
        { y: 130, timeMs: 170 },
      ],
      175,
    );
    expect(velocity).toBeCloseTo(-1.0, 5);
  });
});

describe('shouldDismissSheet', () => {
  test('scales distance threshold proportionally with sheet height and clamps bounds', () => {
    expect(getDismissDistanceThreshold(140)).toBe(52);
    expect(getDismissDistanceThreshold(360)).toBeCloseTo(115.2, 5);
    expect(getDismissDistanceThreshold(600)).toBe(130);
  });

  test('dismisses on slow drag past distance threshold', () => {
    expect(shouldDismissSheet({ offsetY: 120, velocityY: 0.05, panelHeight: 360 })).toBe(true);
    expect(shouldDismissSheet({ offsetY: 80, velocityY: 0.05, panelHeight: 360 })).toBe(false);
  });

  test('dismisses on fast downward flick even below distance threshold', () => {
    expect(shouldDismissSheet({ offsetY: 32, velocityY: 0.65, panelHeight: 400 })).toBe(true);
    expect(shouldDismissSheet({ offsetY: 10, velocityY: 0.8, panelHeight: 400 })).toBe(false);
  });

  test('cancels dismiss when user flicks back upward before releasing', () => {
    expect(shouldDismissSheet({ offsetY: 160, velocityY: -0.6, panelHeight: 400 })).toBe(false);
    // Unless dragged almost completely off-screen (>= 75% of panel height)
    expect(shouldDismissSheet({ offsetY: 320, velocityY: -0.6, panelHeight: 400 })).toBe(true);
  });

  test('never dismisses on zero or negative offset', () => {
    expect(shouldDismissSheet({ offsetY: 0, velocityY: 1.5, panelHeight: 360 })).toBe(false);
    expect(shouldDismissSheet({ offsetY: -15, velocityY: 1.5, panelHeight: 360 })).toBe(false);
  });
});

describe('computeDismissDurationMs', () => {
  test('returns 0 when reduced motion is preferred', () => {
    expect(
      computeDismissDurationMs({
        offsetY: 80,
        velocityY: 0.5,
        panelHeight: 400,
        prefersReducedMotion: true,
      }),
    ).toBe(0);
  });

  test('accelerates exit duration for faster downward flicks within bounds', () => {
    const slowDuration = computeDismissDurationMs({
      offsetY: 120,
      velocityY: 0.1,
      panelHeight: 400,
    });
    const fastDuration = computeDismissDurationMs({
      offsetY: 120,
      velocityY: 2.2,
      panelHeight: 400,
    });
    expect(fastDuration).toBeLessThanOrEqual(slowDuration);
    expect(fastDuration).toBeGreaterThanOrEqual(120);
    expect(slowDuration).toBeLessThanOrEqual(240);
  });
});

describe('parseTranslateY', () => {
  test('parses 2d matrix, 3d matrix, and none values', () => {
    expect(parseTranslateY('none')).toBe(0);
    expect(parseTranslateY('')).toBe(0);
    expect(parseTranslateY('matrix(1, 0, 0, 1, 0, 72.5)')).toBe(72.5);
    expect(parseTranslateY('matrix3d(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, -14.25, 0, 1)')).toBe(
      -14.25,
    );
  });
});
