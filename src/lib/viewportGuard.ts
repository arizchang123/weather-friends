const NON_TEXT_INPUT_TYPES = new Set([
  'button',
  'checkbox',
  'color',
  'file',
  'hidden',
  'image',
  'radio',
  'range',
  'reset',
  'submit',
]);

const RECOVERY_DELAYS_MS = [80, 260] as const;
const ZOOM_TOLERANCE = 1.01;
const HORIZONTAL_OFFSET_TOLERANCE_PX = 0.5;

export interface FocusableElementLike {
  tagName?: string;
  type?: string;
  isContentEditable?: boolean;
  blur?: () => void;
}

export interface ContainerLike {
  contains: (node: Node | null) => boolean;
}

export interface VisualViewportLike {
  scale: number;
  offsetLeft: number;
  addEventListener: (type: 'resize' | 'scroll', listener: () => void) => void;
  removeEventListener: (type: 'resize' | 'scroll', listener: () => void) => void;
}

export interface ViewportWindowLike {
  scrollX: number;
  scrollY: number;
  scrollTo: {
    (options?: ScrollToOptions): void;
    (x: number, y: number): void;
  };
  visualViewport?: VisualViewportLike | null;
  addEventListener: (type: string, listener: EventListenerOrEventListenerObject) => void;
  removeEventListener: (type: string, listener: EventListenerOrEventListenerObject) => void;
  requestAnimationFrame?: (callback: FrameRequestCallback) => number;
  cancelAnimationFrame?: (handle: number) => void;
  setTimeout: (handler: () => void, timeout?: number) => number;
  clearTimeout: (handle: number) => void;
}

export interface ViewportDocumentLike {
  activeElement: FocusableElementLike | null;
  documentElement: { scrollLeft: number } | null;
  body: { scrollLeft: number } | null;
  addEventListener: (type: string, listener: EventListenerOrEventListenerObject) => void;
  removeEventListener: (type: string, listener: EventListenerOrEventListenerObject) => void;
}

/**
 * Returns true for form controls and editable elements that can trigger the mobile
 * software keyboard or iOS Safari viewport shifts.
 */
export function isTextEntryElement(target: unknown): target is FocusableElementLike {
  if (!target || typeof target !== 'object') return false;
  const candidate = target as FocusableElementLike;
  if (candidate.isContentEditable) return true;

  const tagName = typeof candidate.tagName === 'string' ? candidate.tagName.toUpperCase() : '';
  if (tagName === 'TEXTAREA' || tagName === 'SELECT') return true;
  if (tagName === 'INPUT') {
    const inputType = typeof candidate.type === 'string' ? candidate.type.toLowerCase() : 'text';
    return !NON_TEXT_INPUT_TYPES.has(inputType);
  }

  return false;
}

/**
 * Blurs the currently focused text-entry control (or any focused element inside `container`)
 * before a modal/sheet unmounts so iOS WebKit dismisses the soft keyboard cleanly.
 */
export function dismissActiveInput(
  container?: ContainerLike | null,
  doc: Pick<ViewportDocumentLike, 'activeElement'> | undefined = typeof document !== 'undefined'
    ? document
    : undefined,
): boolean {
  const active = doc?.activeElement;
  if (!active || typeof active.blur !== 'function') return false;

  if (container) {
    if (!container.contains(active as unknown as Node)) return false;
    active.blur();
    return true;
  }

  if (!isTextEntryElement(active)) return false;
  active.blur();
  return true;
}

/**
 * Clears stray horizontal scroll or visual-viewport drift (e.g. after iOS keyboard dismissal
 * or orientation changes) while preserving vertical scroll and respecting intentional pinch-zoom.
 */
export function resetHorizontalScrollOffset(
  win: Pick<ViewportWindowLike, 'scrollX' | 'scrollY' | 'scrollTo' | 'visualViewport'> | undefined =
    typeof window !== 'undefined' ? window : undefined,
  doc: Pick<ViewportDocumentLike, 'documentElement' | 'body'> | undefined =
    typeof document !== 'undefined' ? document : undefined,
): boolean {
  if (!win || !doc) return false;

  const vv = win.visualViewport;
  if (vv && Number.isFinite(vv.scale) && vv.scale > ZOOM_TOLERANCE) {
    return false;
  }

  const hasScrollX = Math.abs(win.scrollX) > HORIZONTAL_OFFSET_TOLERANCE_PX;
  const hasDocScrollLeft = Boolean(
    doc.documentElement && Math.abs(doc.documentElement.scrollLeft) > HORIZONTAL_OFFSET_TOLERANCE_PX,
  );
  const hasBodyScrollLeft = Boolean(
    doc.body && Math.abs(doc.body.scrollLeft) > HORIZONTAL_OFFSET_TOLERANCE_PX,
  );
  const hasVisualOffsetLeft = Boolean(
    vv && Number.isFinite(vv.offsetLeft) && Math.abs(vv.offsetLeft) > HORIZONTAL_OFFSET_TOLERANCE_PX,
  );

  if (!hasScrollX && !hasDocScrollLeft && !hasBodyScrollLeft && !hasVisualOffsetLeft) {
    return false;
  }

  if (doc.documentElement) {
    doc.documentElement.scrollLeft = 0;
  }
  if (doc.body) {
    doc.body.scrollLeft = 0;
  }

  const targetY = Number.isFinite(win.scrollY) ? win.scrollY : 0;
  try {
    win.scrollTo({ left: 0, top: targetY, behavior: 'instant' as ScrollBehavior });
  } catch {
    win.scrollTo(0, targetY);
  }
  return true;
}

export interface ViewportRecoveryScheduler {
  schedule: () => void;
  cancel: () => void;
}

export function createViewportRecoveryScheduler(
  win: ViewportWindowLike | undefined = typeof window !== 'undefined' ? window : undefined,
  doc: ViewportDocumentLike | undefined = typeof document !== 'undefined' ? document : undefined,
): ViewportRecoveryScheduler {
  let rafId: number | null = null;
  const timerIds: number[] = [];

  const cancel = () => {
    if (!win) return;
    if (rafId !== null && typeof win.cancelAnimationFrame === 'function') {
      win.cancelAnimationFrame(rafId);
      rafId = null;
    }
    while (timerIds.length > 0) {
      const id = timerIds.pop();
      if (id !== undefined) {
        win.clearTimeout(id);
      }
    }
  };

  const schedule = () => {
    if (!win || !doc) return;
    cancel();

    const run = () => {
      resetHorizontalScrollOffset(win, doc);
    };

    run();

    if (typeof win.requestAnimationFrame === 'function') {
      rafId = win.requestAnimationFrame(() => {
        rafId = null;
        run();
      });
    }

    for (const delayMs of RECOVERY_DELAYS_MS) {
      timerIds.push(win.setTimeout(run, delayMs));
    }
  };

  return { schedule, cancel };
}

let sharedScheduler: ViewportRecoveryScheduler | null = null;

export function scheduleViewportRecovery(): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  if (!sharedScheduler) {
    sharedScheduler = createViewportRecoveryScheduler(window, document);
  }
  sharedScheduler.schedule();
}

/**
 * Installs lightweight global listeners that recover from iOS WebKit horizontal viewport drift
 * after form input blur, keyboard dismissal, orientation change, or bfcache restore.
 */
export function installViewportGuard(
  win: ViewportWindowLike | undefined = typeof window !== 'undefined' ? window : undefined,
  doc: ViewportDocumentLike | undefined = typeof document !== 'undefined' ? document : undefined,
): () => void {
  if (!win || !doc) {
    return () => {};
  }

  const scheduler = createViewportRecoveryScheduler(win, doc);

  const handleFocusOut = (event: Event) => {
    if (isTextEntryElement(event.target)) {
      scheduler.schedule();
    }
  };

  const handleVisualViewportChange = () => {
    resetHorizontalScrollOffset(win, doc);
  };

  const handlePageViewportChange = () => {
    scheduler.schedule();
  };

  doc.addEventListener('focusout', handleFocusOut);
  win.addEventListener('orientationchange', handlePageViewportChange);
  win.addEventListener('pageshow', handlePageViewportChange);

  const vv = win.visualViewport;
  vv?.addEventListener('resize', handleVisualViewportChange);
  vv?.addEventListener('scroll', handleVisualViewportChange);

  return () => {
    scheduler.cancel();
    doc.removeEventListener('focusout', handleFocusOut);
    win.removeEventListener('orientationchange', handlePageViewportChange);
    win.removeEventListener('pageshow', handlePageViewportChange);
    vv?.removeEventListener('resize', handleVisualViewportChange);
    vv?.removeEventListener('scroll', handleVisualViewportChange);
  };
}
