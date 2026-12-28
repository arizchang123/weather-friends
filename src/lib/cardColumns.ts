export const TWO_COLUMN_BREAKPOINT_PX = 720;
export const TWO_COLUMN_MEDIA_QUERY = `(min-width: ${TWO_COLUMN_BREAKPOINT_PX}px)`;

export interface MediaQueryListLike {
  readonly matches: boolean;
  addEventListener?: (type: 'change', listener: () => void) => void;
  removeEventListener?: (type: 'change', listener: () => void) => void;
  addListener?: (listener: () => void) => void;
  removeListener?: (listener: () => void) => void;
}

export interface MediaQueryWindowLike {
  matchMedia?: (query: string) => MediaQueryListLike;
}

function resolveWindow(win?: MediaQueryWindowLike | null): MediaQueryWindowLike | null {
  if (win !== undefined) return win;
  return typeof window !== 'undefined' ? (window as unknown as MediaQueryWindowLike) : null;
}

/**
 * Splits items into `columnCount` independent vertical stacks using row-major
 * order (`index % columnCount`) so collapsed cards read left-to-right while
 * expanding any card in either column never forces blank vertical gaps in
 * sibling columns.
 */
export function splitIntoColumns<T>(items: readonly T[], columnCount: number): T[][] {
  const safeCount = Number.isFinite(columnCount) ? Math.max(1, Math.floor(columnCount)) : 1;
  const columns: T[][] = Array.from({ length: safeCount }, () => []);

  for (let index = 0; index < items.length; index += 1) {
    columns[index % safeCount].push(items[index]);
  }

  return columns;
}

export function getIsTwoColumnLayout(win?: MediaQueryWindowLike | null): boolean {
  const targetWindow = resolveWindow(win);
  if (!targetWindow || typeof targetWindow.matchMedia !== 'function') {
    return false;
  }
  return Boolean(targetWindow.matchMedia(TWO_COLUMN_MEDIA_QUERY).matches);
}

export function subscribeTwoColumnLayout(
  onChange: () => void,
  win?: MediaQueryWindowLike | null,
): () => void {
  const targetWindow = resolveWindow(win);
  if (!targetWindow || typeof targetWindow.matchMedia !== 'function') {
    return () => {};
  }

  const mql = targetWindow.matchMedia(TWO_COLUMN_MEDIA_QUERY);
  const handleChange = () => {
    onChange();
  };

  if (typeof mql.addEventListener === 'function') {
    mql.addEventListener('change', handleChange);
    return () => {
      mql.removeEventListener?.('change', handleChange);
    };
  }

  if (typeof mql.addListener === 'function') {
    mql.addListener(handleChange);
    return () => {
      mql.removeListener?.(handleChange);
    };
  }

  return () => {};
}
