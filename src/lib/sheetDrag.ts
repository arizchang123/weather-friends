export interface DragSample {
  y: number;
  timeMs: number;
}

export const SHEET_UPWARD_MAX_OVERSHOOT_PX = 24;
export const SHEET_UPWARD_RESISTANCE_PX = 100;
export const SHEET_VELOCITY_WINDOW_MS = 100;
export const SHEET_VELOCITY_STALE_MS = 80;
export const SHEET_DISMISS_VELOCITY_PX_PER_MS = 0.45;
export const SHEET_CANCEL_UPWARD_VELOCITY_PX_PER_MS = -0.35;
export const SHEET_DISMISS_MIN_FLICK_OFFSET_PX = 24;
export const SHEET_DISMISS_MIN_DISTANCE_PX = 52;
export const SHEET_DISMISS_MAX_DISTANCE_PX = 130;
export const SHEET_DISMISS_HEIGHT_RATIO = 0.32;
export const SHEET_BODY_DRAG_SLOP_PX = 6;

/**
 * Converts a raw vertical pointer/touch delta into a visual sheet Y translation.
 * Downward drags track 1:1; upward drags apply subtle iOS-style rubber-band resistance.
 */
export function computeSheetDragOffset(rawDeltaY: number): number {
  if (!Number.isFinite(rawDeltaY) || rawDeltaY === 0) return 0;
  if (rawDeltaY > 0) return rawDeltaY;

  const pullUp = Math.abs(rawDeltaY);
  const damped = (pullUp * SHEET_UPWARD_MAX_OVERSHOOT_PX) / (pullUp + SHEET_UPWARD_RESISTANCE_PX);
  return -damped;
}

/**
 * Returns normalized dismiss progress in [0, 1] used to fade the backdrop during a drag.
 */
export function computeDragProgress(offsetY: number, panelHeight: number): number {
  if (offsetY <= 0) return 0;
  const safeHeight = panelHeight > 0 ? panelHeight : 320;
  return Math.min(1, offsetY / safeHeight);
}

/**
 * Computes downward velocity in px/ms over the trailing sample window.
 * Positive = moving downward (closing), negative = moving upward (re-opening).
 */
export function computeDragVelocity(samples: readonly DragSample[], releaseTimeMs: number): number {
  if (samples.length < 2) return 0;

  const latest = samples[samples.length - 1];
  if (releaseTimeMs - latest.timeMs > SHEET_VELOCITY_STALE_MS) {
    return 0;
  }

  const windowStart = latest.timeMs - SHEET_VELOCITY_WINDOW_MS;
  let anchor = samples[0];
  for (let i = samples.length - 2; i >= 0; i -= 1) {
    anchor = samples[i];
    if (anchor.timeMs <= windowStart) {
      break;
    }
  }

  const dt = latest.timeMs - anchor.timeMs;
  if (dt < 1) return 0;

  return (latest.y - anchor.y) / dt;
}

/**
 * Computes the downward distance threshold (in px) needed to dismiss without a fast flick.
 */
export function getDismissDistanceThreshold(panelHeight: number): number {
  if (!Number.isFinite(panelHeight) || panelHeight <= 0) return 96;
  return Math.min(
    SHEET_DISMISS_MAX_DISTANCE_PX,
    Math.max(SHEET_DISMISS_MIN_DISTANCE_PX, panelHeight * SHEET_DISMISS_HEIGHT_RATIO),
  );
}

/**
 * Decides whether releasing the sheet at the given offset and velocity should close it.
 */
export function shouldDismissSheet(params: {
  offsetY: number;
  velocityY: number;
  panelHeight: number;
}): boolean {
  const { offsetY, velocityY, panelHeight } = params;
  if (offsetY <= 0) return false;

  const safeHeight = panelHeight > 0 ? panelHeight : 320;
  if (velocityY <= SHEET_CANCEL_UPWARD_VELOCITY_PX_PER_MS && offsetY < safeHeight * 0.75) {
    return false;
  }

  if (
    velocityY >= SHEET_DISMISS_VELOCITY_PX_PER_MS &&
    offsetY >= SHEET_DISMISS_MIN_FLICK_OFFSET_PX
  ) {
    return true;
  }

  return offsetY >= getDismissDistanceThreshold(panelHeight);
}

/**
 * Computes exit animation duration (in ms) scaled to remaining distance and release velocity.
 */
export function computeDismissDurationMs(params: {
  offsetY: number;
  velocityY: number;
  panelHeight: number;
  prefersReducedMotion?: boolean;
}): number {
  const { offsetY, velocityY, panelHeight, prefersReducedMotion } = params;
  if (prefersReducedMotion) return 0;

  const targetY = (panelHeight > 0 ? panelHeight : 320) + 32;
  const remaining = Math.max(0, targetY - Math.max(0, offsetY));
  if (remaining === 0) return 0;

  if (velocityY > 0.35) {
    const projectedMs = Math.round(remaining / velocityY);
    return Math.min(240, Math.max(120, projectedMs));
  }

  return Math.min(240, Math.max(160, Math.round((remaining / targetY) * 240)));
}

/**
 * Parses the vertical translation (px) from a CSS computed `transform` string.
 */
export function parseTranslateY(transformValue: string): number {
  if (!transformValue || transformValue === 'none') return 0;

  const matrix3dMatch = transformValue.match(/^matrix3d\((.+)\)$/);
  if (matrix3dMatch) {
    const values = matrix3dMatch[1].split(',').map((part) => Number.parseFloat(part.trim()));
    const ty = values[13];
    return Number.isFinite(ty) ? ty : 0;
  }

  const matrixMatch = transformValue.match(/^matrix\((.+)\)$/);
  if (matrixMatch) {
    const values = matrixMatch[1].split(',').map((part) => Number.parseFloat(part.trim()));
    const ty = values[5];
    return Number.isFinite(ty) ? ty : 0;
  }

  return 0;
}
