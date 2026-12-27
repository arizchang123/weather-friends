import { useCallback, useEffect, useRef, type PointerEvent, type ReactNode } from 'react';
import { X } from 'lucide-react';
import {
  computeDismissDurationMs,
  computeDragProgress,
  computeDragVelocity,
  computeSheetDragOffset,
  parseTranslateY,
  SHEET_BODY_DRAG_SLOP_PX,
  shouldDismissSheet,
  type DragSample,
} from '../lib/sheetDrag';
import { dismissActiveInput, scheduleViewportRecovery } from '../lib/viewportGuard';

interface BottomSheetProps {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
}

interface ActiveDrag {
  source: 'header' | 'body';
  pointerId: number | null;
  touchId: number | null;
  startY: number;
  baseOffsetY: number;
  currentOffsetY: number;
  panelHeight: number;
  blurredInput: boolean;
  samples: DragSample[];
}

const INTERACTIVE_HEADER_SELECTOR = 'button, a, input, textarea, select, [data-no-sheet-drag]';
const INTERACTIVE_BODY_SELECTOR = 'input, textarea, select, [contenteditable="true"], [data-no-sheet-drag]';
const SNAP_BACK_DURATION_MS = 320;
const MAX_VELOCITY_SAMPLES = 8;

function isBottomSheetViewport(): boolean {
  return typeof window !== 'undefined' && !window.matchMedia('(min-width: 640px)').matches;
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

function findTouchById(list: TouchList, id: number): Touch | null {
  for (let i = 0; i < list.length; i += 1) {
    const touch = list.item(i);
    if (touch && touch.identifier === id) return touch;
  }
  return null;
}

export function BottomSheet({ open, title, onClose, children }: BottomSheetProps) {
  const backdropRef = useRef<HTMLDivElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const headerRef = useRef<HTMLDivElement | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);

  const onCloseRef = useRef(onClose);
  const closingRef = useRef(false);
  const closeTimerRef = useRef<number | null>(null);
  const snapTimerRef = useRef<number | null>(null);
  const backdropPointerDownRef = useRef(false);
  const activeDragRef = useRef<ActiveDrag | null>(null);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  const clearTimers = useCallback(() => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
    if (snapTimerRef.current !== null) {
      window.clearTimeout(snapTimerRef.current);
      snapTimerRef.current = null;
    }
  }, []);

  const blurPanelActiveElement = useCallback(() => {
    dismissActiveInput(panelRef.current);
  }, []);

  const applyDragVisuals = useCallback((offsetY: number, panelHeight: number) => {
    const panel = panelRef.current;
    const backdrop = backdropRef.current;
    if (!panel || !backdrop) return;

    panel.style.transform = `translate3d(0, ${offsetY}px, 0)`;
    const progress = computeDragProgress(offsetY, panelHeight);
    backdrop.style.opacity = String(1 - progress);
  }, []);

  const snapBack = useCallback(() => {
    clearTimers();
    const panel = panelRef.current;
    const backdrop = backdropRef.current;
    if (!panel || !backdrop) return;

    panel.classList.remove('is-dragging');
    const currentY = parseTranslateY(window.getComputedStyle(panel).transform);
    const reduced = prefersReducedMotion();

    if (reduced || Math.abs(currentY) < 0.5) {
      panel.style.transition = '';
      panel.style.transform = '';
      backdrop.style.transition = '';
      backdrop.style.opacity = '';
      return;
    }

    panel.style.transition = `transform ${SNAP_BACK_DURATION_MS}ms cubic-bezier(0.22, 1, 0.36, 1)`;
    backdrop.style.transition = 'opacity 240ms ease';
    panel.style.transform = 'translate3d(0, 0, 0)';
    backdrop.style.opacity = '1';

    snapTimerRef.current = window.setTimeout(() => {
      snapTimerRef.current = null;
      if (!panelRef.current || !backdropRef.current || closingRef.current) return;
      panelRef.current.style.transition = '';
      panelRef.current.style.transform = '';
      backdropRef.current.style.transition = '';
      backdropRef.current.style.opacity = '';
    }, SNAP_BACK_DURATION_MS + 20);
  }, [clearTimers]);

  const animateClose = useCallback(
    (initialOffsetY?: number, velocityY = 0) => {
      if (closingRef.current) return;
      closingRef.current = true;
      activeDragRef.current = null;
      clearTimers();
      blurPanelActiveElement();

      const panel = panelRef.current;
      const backdrop = backdropRef.current;
      const reduced = prefersReducedMotion();

      if (!panel || !backdrop || reduced || !isBottomSheetViewport()) {
        scheduleViewportRecovery();
        onCloseRef.current();
        return;
      }

      const panelHeight = panel.getBoundingClientRect().height || 320;
      const startY =
        typeof initialOffsetY === 'number'
          ? initialOffsetY
          : parseTranslateY(window.getComputedStyle(panel).transform);
      const durationMs = computeDismissDurationMs({
        offsetY: startY,
        velocityY,
        panelHeight,
        prefersReducedMotion: reduced,
      });

      panel.classList.remove('is-dragging');
      panel.classList.add('sheet-settled', 'is-closing');
      backdrop.classList.add('sheet-settled', 'is-closing');

      panel.style.transition = 'none';
      backdrop.style.transition = 'none';
      applyDragVisuals(startY, panelHeight);
      // Force style flush so the exit transition reliably animates from startY.
      void panel.offsetHeight;

      panel.style.transition = `transform ${durationMs}ms cubic-bezier(0.32, 0.72, 0, 1)`;
      backdrop.style.transition = `opacity ${durationMs}ms ease-out`;
      panel.style.transform = `translate3d(0, ${panelHeight + 32}px, 0)`;
      backdrop.style.opacity = '0';

      closeTimerRef.current = window.setTimeout(() => {
        closeTimerRef.current = null;
        scheduleViewportRecovery();
        onCloseRef.current();
      }, durationMs);
    },
    [applyDragVisuals, blurPanelActiveElement, clearTimers],
  );

  const startDrag = useCallback(
    (params: {
      source: 'header' | 'body';
      clientY: number;
      pointerId: number | null;
      touchId: number | null;
      blurImmediately?: boolean;
      startTimeMs?: number;
    }) => {
      const panel = panelRef.current;
      const backdrop = backdropRef.current;
      if (!panel || !backdrop || closingRef.current) return;

      clearTimers();

      const currentY = Math.max(0, parseTranslateY(window.getComputedStyle(panel).transform));
      const panelHeight = panel.getBoundingClientRect().height || 320;

      panel.classList.add('sheet-settled', 'is-dragging');
      backdrop.classList.add('sheet-settled');
      panel.style.transition = 'none';
      backdrop.style.transition = 'none';
      applyDragVisuals(currentY, panelHeight);

      if (params.blurImmediately) {
        blurPanelActiveElement();
      }

      const now = params.startTimeMs ?? performance.now();
      activeDragRef.current = {
        source: params.source,
        pointerId: params.pointerId,
        touchId: params.touchId,
        startY: params.clientY,
        baseOffsetY: currentY,
        currentOffsetY: currentY,
        panelHeight,
        blurredInput: Boolean(params.blurImmediately),
        samples: [{ y: params.clientY, timeMs: now }],
      };
    },
    [applyDragVisuals, blurPanelActiveElement, clearTimers],
  );

  const updateDrag = useCallback(
    (clientY: number) => {
      const session = activeDragRef.current;
      if (!session || closingRef.current) return;

      const rawDeltaY = session.baseOffsetY + (clientY - session.startY);
      const offsetY = computeSheetDragOffset(rawDeltaY);
      session.currentOffsetY = offsetY;

      if (!session.blurredInput && Math.abs(offsetY) >= 4) {
        session.blurredInput = true;
        blurPanelActiveElement();
      }

      session.samples.push({ y: clientY, timeMs: performance.now() });
      if (session.samples.length > MAX_VELOCITY_SAMPLES) {
        session.samples.shift();
      }

      applyDragVisuals(offsetY, session.panelHeight);
    },
    [applyDragVisuals, blurPanelActiveElement],
  );

  const finishDrag = useCallback(
    (cancelled: boolean) => {
      const session = activeDragRef.current;
      activeDragRef.current = null;
      if (!session || closingRef.current) return;

      if (cancelled) {
        snapBack();
        return;
      }

      const velocityY = computeDragVelocity(session.samples, performance.now());
      if (
        shouldDismissSheet({
          offsetY: session.currentOffsetY,
          velocityY,
          panelHeight: session.panelHeight,
        })
      ) {
        animateClose(session.currentOffsetY, velocityY);
      } else {
        snapBack();
      }
    },
    [animateClose, snapBack],
  );

  // Reset lifecycle refs whenever open toggles and clean up timers on close/unmount.
  useEffect(() => {
    if (!open) {
      clearTimers();
      closingRef.current = false;
      activeDragRef.current = null;
      backdropPointerDownRef.current = false;
      return;
    }

    closingRef.current = false;
    activeDragRef.current = null;

    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        animateClose();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => {
      window.removeEventListener('keydown', handleKey);
      clearTimers();
      activeDragRef.current = null;
      blurPanelActiveElement();
      scheduleViewportRecovery();
    };
  }, [open, animateClose, blurPanelActiveElement, clearTimers]);

  // Native touch pull-to-dismiss when dragging downward from the top of the sheet body,
  // plus preventing iOS Safari background/rubber-band scroll while dragging the header or backdrop.
  useEffect(() => {
    if (!open) return;
    const header = headerRef.current;
    const body = bodyRef.current;
    const backdrop = backdropRef.current;
    if (!header || !body || !backdrop) return;

    let pendingTouch: { touchId: number; startX: number; startY: number; startTimeMs: number } | null =
      null;
    let lockedToScroll = false;

    const handleBackdropTouchMove = (event: TouchEvent) => {
      if (event.target === backdrop && event.cancelable) {
        event.preventDefault();
      }
    };

    const handleHeaderTouchMove = (event: TouchEvent) => {
      if (activeDragRef.current?.source === 'header' && event.cancelable) {
        event.preventDefault();
      }
    };

    const handleBodyTouchStart = (event: TouchEvent) => {
      pendingTouch = null;
      lockedToScroll = false;

      if (!isBottomSheetViewport() || closingRef.current || activeDragRef.current) return;
      if (event.touches.length !== 1) return;

      const target = event.target as HTMLElement | null;
      if (target?.closest(INTERACTIVE_BODY_SELECTOR)) return;

      const touch = event.touches.item(0);
      if (!touch) return;
      pendingTouch = {
        touchId: touch.identifier,
        startX: touch.clientX,
        startY: touch.clientY,
        startTimeMs: performance.now(),
      };
    };

    const handleBodyTouchMove = (event: TouchEvent) => {
      if (closingRef.current) return;

      const active = activeDragRef.current;
      if (active?.source === 'body') {
        if (event.touches.length !== 1 || active.touchId === null) {
          finishDrag(true);
          return;
        }
        const touch = findTouchById(event.touches, active.touchId);
        if (!touch) {
          finishDrag(true);
          return;
        }
        if (event.cancelable) {
          event.preventDefault();
        }
        updateDrag(touch.clientY);
        return;
      }

      if (lockedToScroll || !pendingTouch) return;
      if (event.touches.length !== 1) {
        pendingTouch = null;
        return;
      }

      const touch = findTouchById(event.touches, pendingTouch.touchId);
      if (!touch) return;

      const dx = touch.clientX - pendingTouch.startX;
      const dy = touch.clientY - pendingTouch.startY;
      if (Math.hypot(dx, dy) < SHEET_BODY_DRAG_SLOP_PX) return;

      if (Math.abs(dx) > Math.abs(dy)) {
        lockedToScroll = true;
        pendingTouch = null;
        return;
      }

      if (dy > 0 && body.scrollTop <= 0) {
        const { touchId, startY, startTimeMs } = pendingTouch;
        const effectiveStartY = Math.min(touch.clientY, startY + SHEET_BODY_DRAG_SLOP_PX);
        pendingTouch = null;
        if (event.cancelable) {
          event.preventDefault();
        }
        startDrag({
          source: 'body',
          clientY: effectiveStartY,
          pointerId: null,
          touchId,
          blurImmediately: true,
          startTimeMs,
        });
        if (touch.clientY > effectiveStartY) {
          updateDrag(touch.clientY);
        }
      } else {
        lockedToScroll = true;
        pendingTouch = null;
      }
    };

    const handleBodyTouchEnd = (event: TouchEvent) => {
      pendingTouch = null;
      lockedToScroll = false;

      const active = activeDragRef.current;
      if (active?.source !== 'body') return;

      if (
        event.type === 'touchcancel' ||
        active.touchId === null ||
        !findTouchById(event.touches, active.touchId)
      ) {
        finishDrag(event.type === 'touchcancel');
      }
    };

    backdrop.addEventListener('touchmove', handleBackdropTouchMove, { passive: false });
    header.addEventListener('touchmove', handleHeaderTouchMove, { passive: false });
    body.addEventListener('touchstart', handleBodyTouchStart, { passive: true });
    body.addEventListener('touchmove', handleBodyTouchMove, { passive: false });
    body.addEventListener('touchend', handleBodyTouchEnd, { passive: true });
    body.addEventListener('touchcancel', handleBodyTouchEnd, { passive: true });

    return () => {
      backdrop.removeEventListener('touchmove', handleBackdropTouchMove);
      header.removeEventListener('touchmove', handleHeaderTouchMove);
      body.removeEventListener('touchstart', handleBodyTouchStart);
      body.removeEventListener('touchmove', handleBodyTouchMove);
      body.removeEventListener('touchend', handleBodyTouchEnd);
      body.removeEventListener('touchcancel', handleBodyTouchEnd);
    };
  }, [open, startDrag, updateDrag, finishDrag]);

  const handleHeaderPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (!isBottomSheetViewport() || closingRef.current || activeDragRef.current) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;

    const target = event.target as HTMLElement | null;
    if (target?.closest(INTERACTIVE_HEADER_SELECTOR)) return;

    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Ignore synthetic events or unsupported pointer capture environments.
    }

    startDrag({
      source: 'header',
      clientY: event.clientY,
      pointerId: event.pointerId,
      touchId: null,
    });
  };

  const handleHeaderPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const active = activeDragRef.current;
    if (!active || active.source !== 'header' || active.pointerId !== event.pointerId) return;
    updateDrag(event.clientY);
  };

  const handleHeaderPointerEnd = (event: PointerEvent<HTMLDivElement>, cancelled: boolean) => {
    const active = activeDragRef.current;
    if (!active || active.source !== 'header' || active.pointerId !== event.pointerId) return;

    try {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
    } catch {
      // Ignore if capture was already released.
    }

    finishDrag(cancelled);
  };

  if (!open) return null;

  return (
    <div
      ref={backdropRef}
      className="sheet-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onPointerDown={(event) => {
        backdropPointerDownRef.current = event.target === event.currentTarget;
      }}
      onClick={(event) => {
        const shouldClose =
          event.target === event.currentTarget && backdropPointerDownRef.current;
        backdropPointerDownRef.current = false;
        if (shouldClose) {
          animateClose();
        }
      }}
    >
      <div ref={panelRef} className="sheet-panel">
        <div
          ref={headerRef}
          className="sheet-drag-header"
          onPointerDown={handleHeaderPointerDown}
          onPointerMove={handleHeaderPointerMove}
          onPointerUp={(event) => handleHeaderPointerEnd(event, false)}
          onPointerCancel={(event) => handleHeaderPointerEnd(event, true)}
        >
          <div className="sheet-handle-zone" aria-hidden="true">
            <div className="sheet-handle" />
          </div>
          <div className="sheet-header">
            <h2 className="sheet-title">{title}</h2>
            <button
              type="button"
              className="sheet-close"
              onClick={() => animateClose()}
              aria-label={`Close ${title}`}
            >
              <X size={16} />
            </button>
          </div>
        </div>
        <div ref={bodyRef} className="sheet-body">
          {children}
        </div>
      </div>
    </div>
  );
}
