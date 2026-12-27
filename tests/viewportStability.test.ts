import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  dismissActiveInput,
  installViewportGuard,
  isTextEntryElement,
  resetHorizontalScrollOffset,
  type FocusableElementLike,
  type ViewportDocumentLike,
  type ViewportWindowLike,
} from '../src/lib/viewportGuard';

const rootDir = resolve(import.meta.dir, '..');

function extractRuleBody(css: string, selectorRegex: RegExp): string {
  const match = css.match(selectorRegex);
  expect(match).not.toBeNull();
  return match?.[1] ?? '';
}

function createFakeViewportEnv(initial?: {
  scrollX?: number;
  scrollY?: number;
  docScrollLeft?: number;
  bodyScrollLeft?: number;
  scale?: number;
  offsetLeft?: number;
  activeElement?: FocusableElementLike | null;
}) {
  const docListeners = new Map<string, Set<EventListenerOrEventListenerObject>>();
  const winListeners = new Map<string, Set<EventListenerOrEventListenerObject>>();
  const vvListeners = new Map<string, Set<() => void>>();
  const pendingTimeouts = new Map<number, () => void>();
  let nextTimerId = 1;
  let nextRafId = 1;
  const pendingRafs = new Map<number, FrameRequestCallback>();
  const scrollToCalls: Array<{ left: number; top: number }> = [];

  const vv = {
    scale: initial?.scale ?? 1,
    offsetLeft: initial?.offsetLeft ?? 0,
    addEventListener(type: 'resize' | 'scroll', listener: () => void) {
      if (!vvListeners.has(type)) vvListeners.set(type, new Set());
      vvListeners.get(type)?.add(listener);
    },
    removeEventListener(type: 'resize' | 'scroll', listener: () => void) {
      vvListeners.get(type)?.delete(listener);
    },
  };

  const doc: ViewportDocumentLike = {
    activeElement: initial?.activeElement ?? null,
    documentElement: { scrollLeft: initial?.docScrollLeft ?? 0 },
    body: { scrollLeft: initial?.bodyScrollLeft ?? 0 },
    addEventListener(type, listener) {
      if (!docListeners.has(type)) docListeners.set(type, new Set());
      docListeners.get(type)?.add(listener);
    },
    removeEventListener(type, listener) {
      docListeners.get(type)?.delete(listener);
    },
  };

  const win: ViewportWindowLike = {
    scrollX: initial?.scrollX ?? 0,
    scrollY: initial?.scrollY ?? 0,
    visualViewport: vv,
    scrollTo(arg1?: ScrollToOptions | number, arg2?: number) {
      const left = typeof arg1 === 'number' ? arg1 : (arg1?.left ?? 0);
      const top = typeof arg1 === 'number' ? (arg2 ?? 0) : (arg1?.top ?? 0);
      win.scrollX = left;
      win.scrollY = top;
      vv.offsetLeft = 0;
      scrollToCalls.push({ left, top });
    },
    addEventListener(type, listener) {
      if (!winListeners.has(type)) winListeners.set(type, new Set());
      winListeners.get(type)?.add(listener);
    },
    removeEventListener(type, listener) {
      winListeners.get(type)?.delete(listener);
    },
    requestAnimationFrame(cb) {
      const id = nextRafId;
      nextRafId += 1;
      pendingRafs.set(id, cb);
      return id;
    },
    cancelAnimationFrame(id) {
      pendingRafs.delete(id);
    },
    setTimeout(handler) {
      const id = nextTimerId;
      nextTimerId += 1;
      pendingTimeouts.set(id, handler);
      return id;
    },
    clearTimeout(id) {
      pendingTimeouts.delete(id);
    },
  };

  return {
    win,
    doc,
    vv,
    scrollToCalls,
    docListeners,
    winListeners,
    vvListeners,
    pendingTimeouts,
    pendingRafs,
    dispatchDoc(type: string, event: Event) {
      for (const listener of docListeners.get(type) ?? []) {
        if (typeof listener === 'function') listener(event);
      }
    },
    dispatchWin(type: string, event: Event) {
      for (const listener of winListeners.get(type) ?? []) {
        if (typeof listener === 'function') listener(event);
      }
    },
    dispatchVv(type: 'resize' | 'scroll') {
      for (const listener of vvListeners.get(type) ?? []) {
        listener();
      }
    },
    flushScheduled() {
      for (const [id, cb] of Array.from(pendingRafs.entries())) {
        pendingRafs.delete(id);
        cb(0);
      }
      for (const [id, cb] of Array.from(pendingTimeouts.entries())) {
        pendingTimeouts.delete(id);
        cb();
      }
    },
  };
}

describe('iOS viewport stability and anti-overflow CSS invariants', () => {
  test('all text input rules use font-size >= 16px to prevent iOS focus auto-zoom', () => {
    const css = readFileSync(resolve(rootDir, 'src/index.css'), 'utf8');

    const inputBlocks = Array.from(
      css.matchAll(/input,\s*textarea,\s*select\s*\{([\s\S]*?)\}/g),
      (match) => match[1],
    );
    expect(inputBlocks.some((body) => /font-size:\s*max\(16px,\s*1em\);/.test(body))).toBe(true);

    const textInputMatches = Array.from(css.matchAll(/\.text-input[^\n{]*\{([\s\S]*?)\}/g));
    expect(textInputMatches.length).toBeGreaterThanOrEqual(3);

    for (const match of textInputMatches) {
      const fontSizeMatch = match[1].match(/font-size:\s*(\d+(?:\.\d+)?)px;/);
      if (fontSizeMatch) {
        expect(Number(fontSizeMatch[1])).toBeGreaterThanOrEqual(16);
      }
    }

    const baseTextInput = extractRuleBody(css, /\.text-input\s*\{([\s\S]*?)\}/);
    const baseSize = baseTextInput.match(/font-size:\s*(\d+(?:\.\d+)?)px;/);
    expect(baseSize).not.toBeNull();
    expect(Number(baseSize?.[1])).toBeGreaterThanOrEqual(16);
  });

  test('root containers enforce overflow-x: clip without breaking sticky header', () => {
    const css = readFileSync(resolve(rootDir, 'src/index.css'), 'utf8');

    for (const selector of [
      /(?:^|\n)html\s*\{([\s\S]*?)\}/,
      /(?:^|\n)body\s*\{([\s\S]*?)\}/,
      /(?:^|\n)#root\s*\{([\s\S]*?)\}/,
      /\.app-shell\s*\{([\s\S]*?)\}/,
    ]) {
      const body = extractRuleBody(css, selector);
      expect(body).toContain('overflow-x: clip;');
      expect(body).not.toContain('overflow-x: hidden;');
    }

    const htmlBody = extractRuleBody(css, /(?:^|\n)html\s*\{([\s\S]*?)\}/);
    expect(htmlBody).toContain('overscroll-behavior-x: none;');
    expect(htmlBody).toContain('touch-action: manipulation;');

    const bodyRule = extractRuleBody(css, /(?:^|\n)body\s*\{([\s\S]*?)\}/);
    expect(bodyRule).toContain('overscroll-behavior-x: none;');
  });

  test('grid tracks and modal sheets never force horizontal page overflow', () => {
    const css = readFileSync(resolve(rootDir, 'src/index.css'), 'utf8');

    const cardsGrid = extractRuleBody(css, /\.cards-grid\s*\{([\s\S]*?)\}/);
    expect(cardsGrid).toContain('grid-template-columns: minmax(0, 1fr);');

    const cardMetrics = extractRuleBody(css, /\.card-metrics\s*\{([\s\S]*?)\}/);
    expect(cardMetrics).toContain('minmax(0,');

    const sheetBackdrop = extractRuleBody(css, /\.sheet-backdrop\s*\{([\s\S]*?)\}/);
    expect(sheetBackdrop).toContain('overflow: hidden;');

    const sheetBody = extractRuleBody(css, /\.sheet-body\s*\{([\s\S]*?)\}/);
    expect(sheetBody).toContain('overflow-x: hidden;');

    const html = readFileSync(resolve(rootDir, 'index.html'), 'utf8');
    expect(html).not.toContain('user-scalable=no');
  });

  test('form sheets dismiss focused inputs and App installs the viewport guard', () => {
    const appSource = readFileSync(resolve(rootDir, 'src/App.tsx'), 'utf8');
    const drawerSource = readFileSync(resolve(rootDir, 'src/components/GroupsDrawer.tsx'), 'utf8');
    const settingsSource = readFileSync(resolve(rootDir, 'src/components/SettingsSheet.tsx'), 'utf8');
    const sheetSource = readFileSync(resolve(rootDir, 'src/components/BottomSheet.tsx'), 'utf8');

    expect(appSource).toContain('installViewportGuard()');
    expect(drawerSource).toContain('dismissActiveInput()');
    expect(settingsSource).toContain('dismissActiveInput()');
    expect(sheetSource).toContain('scheduleViewportRecovery()');
  });
});

describe('viewportGuard runtime helpers', () => {
  test('isTextEntryElement distinguishes keyboard-opening form inputs from non-text controls', () => {
    expect(isTextEntryElement({ tagName: 'INPUT', type: 'text' })).toBe(true);
    expect(isTextEntryElement({ tagName: 'INPUT', type: 'search' })).toBe(true);
    expect(isTextEntryElement({ tagName: 'TEXTAREA' })).toBe(true);
    expect(isTextEntryElement({ tagName: 'SELECT' })).toBe(true);
    expect(isTextEntryElement({ tagName: 'DIV', isContentEditable: true })).toBe(true);

    expect(isTextEntryElement({ tagName: 'INPUT', type: 'checkbox' })).toBe(false);
    expect(isTextEntryElement({ tagName: 'INPUT', type: 'radio' })).toBe(false);
    expect(isTextEntryElement({ tagName: 'BUTTON' })).toBe(false);
    expect(isTextEntryElement(null)).toBe(false);
  });

  test('dismissActiveInput blurs active text inputs and honors container scoping', () => {
    let blurred = 0;
    const textInput: FocusableElementLike = {
      tagName: 'INPUT',
      type: 'text',
      blur: () => {
        blurred += 1;
      },
    };
    const buttonEl: FocusableElementLike = {
      tagName: 'BUTTON',
      blur: () => {
        blurred += 1;
      },
    };

    expect(dismissActiveInput(undefined, { activeElement: textInput })).toBe(true);
    expect(blurred).toBe(1);

    expect(dismissActiveInput(undefined, { activeElement: buttonEl })).toBe(false);
    expect(blurred).toBe(1);

    // Container-scoped close blurs any focused element inside the sheet, not outside it.
    expect(
      dismissActiveInput(
        { contains: (node) => node === (buttonEl as unknown as Node) },
        { activeElement: buttonEl },
      ),
    ).toBe(true);
    expect(blurred).toBe(2);

    expect(
      dismissActiveInput({ contains: () => false }, { activeElement: textInput }),
    ).toBe(false);
    expect(blurred).toBe(2);
  });

  test('resetHorizontalScrollOffset clears stray horizontal offset while preserving scrollY', () => {
    const env = createFakeViewportEnv({
      scrollX: 24,
      scrollY: 180,
      docScrollLeft: 24,
      bodyScrollLeft: 12,
      offsetLeft: 24,
      scale: 1,
    });

    const didReset = resetHorizontalScrollOffset(env.win, env.doc);

    expect(didReset).toBe(true);
    expect(env.win.scrollX).toBe(0);
    expect(env.win.scrollY).toBe(180);
    expect(env.doc.documentElement?.scrollLeft).toBe(0);
    expect(env.doc.body?.scrollLeft).toBe(0);
    expect(env.scrollToCalls).toEqual([{ left: 0, top: 180 }]);
  });

  test('resetHorizontalScrollOffset respects intentional pinch-zoom and skips aligned viewports', () => {
    const zoomed = createFakeViewportEnv({
      scrollX: 40,
      scrollY: 50,
      offsetLeft: 40,
      scale: 1.5,
    });
    expect(resetHorizontalScrollOffset(zoomed.win, zoomed.doc)).toBe(false);
    expect(zoomed.scrollToCalls).toHaveLength(0);

    const aligned = createFakeViewportEnv({
      scrollX: 0,
      scrollY: 120,
      offsetLeft: 0,
      scale: 1,
    });
    expect(resetHorizontalScrollOffset(aligned.win, aligned.doc)).toBe(false);
    expect(aligned.scrollToCalls).toHaveLength(0);
  });

  test('installViewportGuard recovers after input blur and visualViewport drift, and cleans up completely', () => {
    const env = createFakeViewportEnv({ scrollX: 0, scrollY: 90, offsetLeft: 0, scale: 1 });
    const cleanup = installViewportGuard(env.win, env.doc);

    // Simulate iOS keyboard dismissal leaving visualViewport drifted horizontally
    env.win.scrollX = 18;
    env.vv.offsetLeft = 18;
    env.dispatchDoc('focusout', { target: { tagName: 'INPUT', type: 'text' } } as unknown as Event);
    expect(env.win.scrollX).toBe(0);
    expect(env.win.scrollY).toBe(90);

    // Simulate delayed post-animation horizontal drift caught by scheduled timers
    env.win.scrollX = 15;
    env.flushScheduled();
    expect(env.win.scrollX).toBe(0);

    // Simulate visualViewport scroll drift directly
    env.vv.offsetLeft = 12;
    env.dispatchVv('scroll');
    expect(env.vv.offsetLeft).toBe(0);

    // Cleanup removes all listeners and cancels pending timers
    env.dispatchWin('orientationchange', {} as Event);
    expect(env.pendingTimeouts.size).toBeGreaterThan(0);
    cleanup();
    expect(env.pendingTimeouts.size).toBe(0);
    expect(env.pendingRafs.size).toBe(0);
    expect(env.docListeners.get('focusout')?.size ?? 0).toBe(0);
    expect(env.winListeners.get('orientationchange')?.size ?? 0).toBe(0);
    expect(env.winListeners.get('pageshow')?.size ?? 0).toBe(0);
    expect(env.vvListeners.get('resize')?.size ?? 0).toBe(0);
    expect(env.vvListeners.get('scroll')?.size ?? 0).toBe(0);
  });
});
