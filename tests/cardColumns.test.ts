import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  getIsTwoColumnLayout,
  splitIntoColumns,
  subscribeTwoColumnLayout,
  TWO_COLUMN_BREAKPOINT_PX,
  TWO_COLUMN_MEDIA_QUERY,
  type MediaQueryListLike,
} from '../src/lib/cardColumns';

const rootDir = resolve(import.meta.dir, '..');

describe('splitIntoColumns', () => {
  test('distributes 3 cards into left [0, 2] and right [1] so expanding the right card never pushes card 2 down', () => {
    const cards = ['Phoenix', 'San Francisco', 'Denver'];
    expect(splitIntoColumns(cards, 2)).toEqual([
      ['Phoenix', 'Denver'],
      ['San Francisco'],
    ]);
  });

  test('distributes 4, 5, and 6 cards in row-major even/odd order across independent columns', () => {
    expect(splitIntoColumns(['A', 'B', 'C', 'D'], 2)).toEqual([
      ['A', 'C'],
      ['B', 'D'],
    ]);
    expect(splitIntoColumns(['A', 'B', 'C', 'D', 'E'], 2)).toEqual([
      ['A', 'C', 'E'],
      ['B', 'D'],
    ]);
    expect(splitIntoColumns(['A', 'B', 'C', 'D', 'E', 'F'], 2)).toEqual([
      ['A', 'C', 'E'],
      ['B', 'D', 'F'],
    ]);
  });

  test('handles empty, single-item, single-column, and invalid column counts safely', () => {
    expect(splitIntoColumns([], 2)).toEqual([[], []]);
    expect(splitIntoColumns(['Solo'], 2)).toEqual([['Solo'], []]);
    expect(splitIntoColumns(['A', 'B', 'C'], 1)).toEqual([['A', 'B', 'C']]);
    expect(splitIntoColumns(['A', 'B'], 0)).toEqual([['A', 'B']]);
    expect(splitIntoColumns(['A', 'B'], Number.NaN)).toEqual([['A', 'B']]);
  });
});

describe('responsive two-column breakpoint helpers', () => {
  test('getIsTwoColumnLayout reads matchMedia safely across desktop, mobile, and non-browser environments', () => {
    expect(getIsTwoColumnLayout(null)).toBe(false);
    expect(getIsTwoColumnLayout({})).toBe(false);
    expect(
      getIsTwoColumnLayout({
        matchMedia: (query) => ({ matches: query === TWO_COLUMN_MEDIA_QUERY }),
      }),
    ).toBe(true);
    expect(
      getIsTwoColumnLayout({
        matchMedia: () => ({ matches: false }),
      }),
    ).toBe(false);
  });

  test('subscribeTwoColumnLayout subscribes and cleans up with modern addEventListener', () => {
    let listener: (() => void) | null = null;
    let calls = 0;

    const mql: MediaQueryListLike = {
      matches: true,
      addEventListener: (_type, cb) => {
        listener = cb;
      },
      removeEventListener: (_type, cb) => {
        if (listener === cb) listener = null;
      },
    };

    const unsubscribe = subscribeTwoColumnLayout(
      () => {
        calls += 1;
      },
      { matchMedia: () => mql },
    );

    expect(listener).not.toBeNull();
    listener?.();
    expect(calls).toBe(1);

    unsubscribe();
    expect(listener).toBeNull();
  });

  test('subscribeTwoColumnLayout falls back to legacy addListener / removeListener', () => {
    let listener: (() => void) | null = null;
    let calls = 0;

    const mql: MediaQueryListLike = {
      matches: false,
      addListener: (cb) => {
        listener = cb;
      },
      removeListener: (cb) => {
        if (listener === cb) listener = null;
      },
    };

    const unsubscribe = subscribeTwoColumnLayout(
      () => {
        calls += 1;
      },
      { matchMedia: () => mql },
    );

    expect(listener).not.toBeNull();
    listener?.();
    expect(calls).toBe(1);

    unsubscribe();
    expect(listener).toBeNull();
  });
});

describe('independent two-column CSS & wiring invariants', () => {
  test('CSS breakpoint matches TWO_COLUMN_MEDIA_QUERY and styles independent flex columns without overflow', () => {
    const css = readFileSync(resolve(rootDir, 'src/index.css'), 'utf8');
    const columnRule = css.match(/\.cards-column\s*\{([\s\S]*?)\}/);

    expect(css).toContain(`@media (min-width: ${TWO_COLUMN_BREAKPOINT_PX}px)`);
    expect(columnRule).not.toBeNull();
    expect(columnRule?.[1] ?? '').toMatch(/display:\s*flex;/);
    expect(columnRule?.[1] ?? '').toMatch(/flex-direction:\s*column;/);
    expect(columnRule?.[1] ?? '').toMatch(/min-width:\s*0;/);
  });

  test('App renders split columns with layoutId continuity and preserves expanded state without lifting toggle state into App re-renders', () => {
    const appSource = readFileSync(resolve(rootDir, 'src/App.tsx'), 'utf8');
    const cardSource = readFileSync(resolve(rootDir, 'src/components/FriendCard.tsx'), 'utf8');

    expect(appSource).toContain('splitIntoColumns(sortedCityGroups, 2)');
    expect(appSource).toContain('className="cards-column"');
    expect(appSource).toContain('layoutId={`city-card:${cardKey}`}');
    expect(appSource).toContain('initialExpanded={expandedCardStore.has(cardKey)}');
    expect(appSource).toContain('onExpandedChange=');
    expect(cardSource).toContain('useState(initialExpanded)');
    expect(cardSource).toContain('onExpandedChange?.(next)');
  });
});
