import { useEffect, RefObject } from 'react';

export interface ElasticOverscrollPreset {
  maxPull: number;
  stiffness: number;
  damping: number;
  mass: number;
  wheelSensitivity: number;
  touchSensitivity: number;
}

export interface UseOverscrollBounceOptions {
  /** Maximum rubber-band pull distance in pixels (default: 36) */
  maxPull?: number;
  /** Spring stiffness for immediate snappy return (default: 440) */
  stiffness?: number;
  /** Spring damping — controls subtlety of bounce settle (default: 26) */
  damping?: number;
  /** Spring mass (default: 0.72) */
  mass?: number;
  /** Sensitivity multiplier for mouse wheel / trackpad overscroll (default: 0.24) */
  wheelSensitivity?: number;
  /** Sensitivity multiplier for touch drag overscroll (default: 0.34) */
  touchSensitivity?: number;
  /** Enable or disable the effect */
  enabled?: boolean;
}

const PAGE_PRESET: ElasticOverscrollPreset = {
  maxPull: 38,
  stiffness: 430,
  damping: 26,
  mass: 0.72,
  wheelSensitivity: 0.24,
  touchSensitivity: 0.34,
};

const PANEL_PRESET: ElasticOverscrollPreset = {
  maxPull: 24,
  stiffness: 465,
  damping: 28,
  mass: 0.7,
  wheelSensitivity: 0.2,
  touchSensitivity: 0.28,
};

interface ContainerOverscrollState {
  container: HTMLElement;
  preset: ElasticOverscrollPreset;
  rawPull: number;
  offset: number;
  velocity: number;
  isRebounding: boolean;
  activeTargets: HTMLElement[];
  lastScrollTop: number;
  lastScrollTime: number;
  wasAtTop: boolean;
  wasAtBottom: boolean;
}

/**
 * Applies smooth hyperbolic rubber-band damping to raw pull distance.
 * Starts soft and elastic, then tightens progressively so it never hits a harsh wall.
 */
function applyRubberBand(rawDistance: number, maxPull: number): number {
  const sign = rawDistance < 0 ? -1 : 1;
  const abs = Math.abs(rawDistance);
  const damped = (maxPull * abs) / (abs + maxPull * 1.12);
  return sign * damped;
}

/**
 * Exact inverse of applyRubberBand so continuous ticks pick up cleanly from the current offset.
 */
function invertRubberBand(offset: number, maxPull: number): number {
  const sign = offset < 0 ? -1 : 1;
  const abs = Math.min(Math.abs(offset), maxPull * 0.92);
  return sign * ((abs * maxPull * 1.12) / Math.max(0.001, maxPull - abs));
}

function getBoundaryFlags(el: HTMLElement): {
  atTop: boolean;
  atBottom: boolean;
  hasScrollRange: boolean;
} {
  const hasScrollRange = el.scrollHeight > el.clientHeight + 2;
  const atTop = el.scrollTop <= 1;
  const atBottom = Math.ceil(el.scrollTop + el.clientHeight) >= el.scrollHeight - 1;
  return { atTop, atBottom, hasScrollRange };
}

function normalizeWheelDeltaY(e: WheelEvent, container: HTMLElement): number {
  if (e.deltaMode === 1) {
    // DOM_DELTA_LINE (Firefox / line-based mice)
    return e.deltaY * 16;
  }
  if (e.deltaMode === 2) {
    // DOM_DELTA_PAGE
    return e.deltaY * Math.max(240, container.clientHeight * 0.85);
  }
  return e.deltaY;
}

function isScrollableOverflow(overflowY: string): boolean {
  return overflowY === 'auto' || overflowY === 'scroll' || overflowY === 'overlay';
}

function shouldIgnoreTarget(target: EventTarget | null, isTouch: boolean): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.closest('[data-overscroll-ignore]')) return true;
  if (isTouch) {
    if (
      target.tagName === 'INPUT' &&
      (target as HTMLInputElement).type === 'range'
    ) {
      return true;
    }
    if (target.tagName === 'SELECT') return true;
  }
  return false;
}

/**
 * Walks up the DOM from an event target to find the nearest scrollable container
 * that has hit its top or bottom boundary in the requested scroll direction (`deltaY < 0` = up, `deltaY > 0` = down).
 *
 * Returns `null` if an inner scrollable container still has room to scroll naturally,
 * guaranteeing native scroll is never blocked or interfered with.
 */
function resolveOverscrollContainer(
  target: EventTarget | null,
  deltaY: number
): HTMLElement | null {
  let node = target instanceof HTMLElement ? target : null;
  let fallbackCandidate: HTMLElement | null = null;

  while (node && node !== document.documentElement) {
    if (node.hasAttribute('data-overscroll-ignore')) {
      return null;
    }

    const explicitKind = node.getAttribute('data-overscroll-container');
    const style = window.getComputedStyle(node);
    const scrollableStyle = isScrollableOverflow(style.overflowY);
    const { atTop, atBottom, hasScrollRange } = getBoundaryFlags(node);

    const isEligibleScrollContainer =
      Boolean(explicitKind) || (scrollableStyle && hasScrollRange);

    if (isEligibleScrollContainer) {
      // If this container still has native scroll room in the user's direction,
      // let native browser scrolling handle it with zero interference.
      if (hasScrollRange) {
        if (deltaY < 0 && !atTop) return null;
        if (deltaY > 0 && !atBottom) return null;
      }

      const hittingBoundary =
        (deltaY < 0 && atTop) || (deltaY > 0 && atBottom);

      if (hittingBoundary) {
        // Explicit containers and contained/substantial panels handle their own elastic bounce
        const containsOverscroll =
          style.overscrollBehaviorY === 'contain' || style.overscrollBehaviorY === 'none';

        if (explicitKind || containsOverscroll || node.clientHeight >= 150) {
          return node;
        }
        // Keep smaller nested boxes as a fallback in case no outer scroll container exists
        if (!fallbackCandidate) {
          fallbackCandidate = node;
        }
      }
    }

    node = node.parentElement;
  }

  return fallbackCandidate;
}

/**
 * Resolves the inner visual element(s) to translate for a given scroll container.
 * Uses `[data-overscroll-content]` when present so fixed/sticky chrome is never disturbed.
 */
function resolveVisualTargets(container: HTMLElement): HTMLElement[] {
  const explicitContent = container.querySelector<HTMLElement>(':scope > [data-overscroll-content]');
  if (explicitContent) {
    return [explicitContent];
  }

  const targets: HTMLElement[] = [];
  const children = container.children;
  for (let i = 0; i < children.length; i++) {
    const child = children[i];
    if (!(child instanceof HTMLElement)) continue;
    const tag = child.tagName;
    if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'TEMPLATE') continue;
    const pos = window.getComputedStyle(child).position;
    if (pos === 'fixed' || pos === 'sticky') continue;
    targets.push(child);
    if (targets.length >= 24) break;
  }
  return targets;
}

function getPresetForContainer(container: HTMLElement): ElasticOverscrollPreset {
  const explicitKind = container.getAttribute('data-overscroll-container');
  if (explicitKind === 'page') return PAGE_PRESET;
  if (explicitKind === 'panel') return PANEL_PRESET;
  // Auto-discovered large viewport containers use page feel; smaller panels use panel feel
  return container.clientHeight >= window.innerHeight * 0.72 ? PAGE_PRESET : PANEL_PRESET;
}

function applyTranslateToTargets(targets: HTMLElement[], px: number): void {
  const isAtRest = Math.abs(px) < 0.08;
  for (let i = 0; i < targets.length; i++) {
    const el = targets[i];
    if (isAtRest) {
      el.style.translate = '';
      el.style.willChange = '';
    } else {
      el.style.willChange = 'translate';
      // Standalone CSS `translate` composes on the GPU without ever overwriting `transform`
      el.style.translate = `0 ${px.toFixed(2)}px 0`;
    }
  }
}

/**
 * Site-wide, zero-freeze elastic rubber-band overscroll controller.
 * Mount once at the root of the application.
 *
 * - 100% passive listeners (never calls `preventDefault`, so scrolling can never freeze or lock)
 * - Automatic support across every scrollable page, sidebar, drawer, modal, and list
 * - Smooth GPU-accelerated `translate` with immediate spring-back and subtle momentum cushion
 * - Consistent behavior across desktop mouse wheels, trackpads, and mobile touch devices
 */
export function useGlobalElasticOverscroll(enabled = true): void {
  useEffect(() => {
    if (!enabled || typeof window === 'undefined' || typeof document === 'undefined') return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;

    const states = new WeakMap<HTMLElement, ContainerOverscrollState>();
    const activeStates = new Set<ContainerOverscrollState>();
    let rafId: number | null = null;
    let lastFrameTime = 0;

    // Single-finger touch tracking with gesture-axis lock so horizontal swipes never jitter vertically
    let activeTouchId: number | null = null;
    let touchContainer: HTMLElement | null = null;
    let touchStartX = 0;
    let touchStartY = 0;
    let lastTouchY = 0;
    let touchAxisLock: 'none' | 'vertical' | 'horizontal' = 'none';

    const getOrCreateState = (container: HTMLElement): ContainerOverscrollState => {
      let state = states.get(container);
      if (!state) {
        const { atTop, atBottom } = getBoundaryFlags(container);
        state = {
          container,
          preset: getPresetForContainer(container),
          rawPull: 0,
          offset: 0,
          velocity: 0,
          isRebounding: false,
          activeTargets: [],
          lastScrollTop: container.scrollTop,
          lastScrollTime: performance.now(),
          wasAtTop: atTop,
          wasAtBottom: atBottom,
        };
        states.set(container, state);
      }
      return state;
    };

    const setStateOffset = (state: ContainerOverscrollState, px: number) => {
      state.offset = px;
      if (Math.abs(px) >= 0.08) {
        if (state.activeTargets.length === 0) {
          state.activeTargets = resolveVisualTargets(state.container);
        }
        applyTranslateToTargets(state.activeTargets, px);
      } else {
        if (state.activeTargets.length > 0) {
          applyTranslateToTargets(state.activeTargets, 0);
          state.activeTargets = [];
        }
      }
    };

    const resetStateImmediately = (state: ContainerOverscrollState) => {
      state.rawPull = 0;
      state.velocity = 0;
      state.isRebounding = false;
      setStateOffset(state, 0);
      activeStates.delete(state);
    };

    const ensureLoopRunning = () => {
      if (rafId !== null || activeStates.size === 0) return;
      lastFrameTime = performance.now();

      const step = (now: number) => {
        const dt = Math.min((now - lastFrameTime) / 1000, 0.032);
        lastFrameTime = now;

        const finished: ContainerOverscrollState[] = [];

        activeStates.forEach((state) => {
          if (!state.container.isConnected) {
            finished.push(state);
            return;
          }

          if (!state.isRebounding) return;

          const { stiffness, damping, mass } = state.preset;
          const springForce = -stiffness * state.offset;
          const dampingForce = -damping * state.velocity;
          const acceleration = (springForce + dampingForce) / mass;

          state.velocity += acceleration * dt;
          const nextOffset = state.offset + state.velocity * dt;

          if (Math.abs(nextOffset) < 0.18 && Math.abs(state.velocity) < 2.2) {
            finished.push(state);
          } else {
            setStateOffset(state, nextOffset);
          }
        });

        for (let i = 0; i < finished.length; i++) {
          resetStateImmediately(finished[i]);
        }

        if (activeStates.size > 0) {
          rafId = requestAnimationFrame(step);
        } else {
          rafId = null;
        }
      };

      rafId = requestAnimationFrame(step);
    };

    const startRebound = (state: ContainerOverscrollState) => {
      if (Math.abs(state.offset) < 0.12 && Math.abs(state.velocity) < 0.5) {
        resetStateImmediately(state);
        return;
      }
      state.isRebounding = true;
      activeStates.add(state);
      ensureLoopRunning();
    };

    const releaseAllStretchedInOppositeDirection = (deltaY: number) => {
      activeStates.forEach((state) => {
        // Stretched down at top (+offset), user scrolls down (+deltaY) -> release cleanly
        // Stretched up at bottom (-offset), user scrolls up (-deltaY) -> release cleanly
        if ((state.offset > 0 && deltaY > 0) || (state.offset < 0 && deltaY < 0)) {
          state.rawPull = 0;
          state.velocity = 0;
          startRebound(state);
        }
      });
    };

    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || Math.abs(e.deltaY) < 0.5) return;
      // Do not trigger vertical overscroll during horizontal table/trackpad swipes
      if (Math.abs(e.deltaX) > Math.abs(e.deltaY) * 1.15) return;
      if (shouldIgnoreTarget(e.target, false)) return;

      releaseAllStretchedInOppositeDirection(e.deltaY);

      const container = resolveOverscrollContainer(e.target, e.deltaY);
      if (!container) return;

      const state = getOrCreateState(container);
      const { maxPull, wheelSensitivity } = state.preset;
      const normalizedDeltaY = normalizeWheelDeltaY(e, container);

      // Pick up seamlessly from current visual offset so continuous scroll feels cohesive
      state.rawPull = invertRubberBand(state.offset, maxPull);

      // Clamp single wheel tick so coarse mouse wheels feel smooth and subtle
      const clampedDelta = Math.max(-95, Math.min(95, normalizedDeltaY));
      state.rawPull += -clampedDelta * wheelSensitivity;
      state.rawPull = Math.max(-maxPull * 2.4, Math.min(maxPull * 2.4, state.rawPull));

      const nextOffset = applyRubberBand(state.rawPull, maxPull);
      // Zero outward velocity so spring-back begins immediately on the next frame (0ms pause)
      state.velocity = 0;
      setStateOffset(state, nextOffset);
      startRebound(state);
    };

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) {
        // Multi-touch (e.g. pinch zoom): release any active pull cleanly
        if (touchContainer) {
          const st = states.get(touchContainer);
          if (st) {
            st.velocity = 0;
            startRebound(st);
          }
        }
        activeTouchId = null;
        touchContainer = null;
        touchAxisLock = 'none';
        return;
      }

      if (shouldIgnoreTarget(e.target, true)) return;

      const touch = e.touches[0];
      activeTouchId = touch.identifier;
      touchStartX = touch.clientX;
      touchStartY = touch.clientY;
      lastTouchY = touch.clientY;
      touchAxisLock = 'none';
      touchContainer = null;
    };

    const onTouchMove = (e: TouchEvent) => {
      if (activeTouchId === null || e.touches.length !== 1) return;

      let touch: Touch | null = null;
      for (let i = 0; i < e.touches.length; i++) {
        if (e.touches[i].identifier === activeTouchId) {
          touch = e.touches[i];
          break;
        }
      }
      if (!touch) return;

      const totalDx = touch.clientX - touchStartX;
      const totalDy = touch.clientY - touchStartY;

      if (touchAxisLock === 'none') {
        if (Math.abs(totalDx) < 4 && Math.abs(totalDy) < 4) return;
        touchAxisLock =
          Math.abs(totalDx) > Math.abs(totalDy) * 1.2 ? 'horizontal' : 'vertical';
      }

      if (touchAxisLock === 'horizontal') return;

      const fingerDeltaY = touch.clientY - lastTouchY;
      lastTouchY = touch.clientY;
      if (Math.abs(fingerDeltaY) < 0.5) return;

      // Scroll direction convention: finger moving down (+fingerDeltaY) = scrolling UP (-deltaY)
      const scrollDeltaY = -fingerDeltaY;

      // If we were already pulling a container, handle unwinding smoothly when finger reverses
      if (touchContainer) {
        const activeState = states.get(touchContainer);
        if (activeState && Math.abs(activeState.offset) > 0.2) {
          const pullingTop = activeState.offset > 0;
          const reversing =
            (pullingTop && fingerDeltaY < 0) || (!pullingTop && fingerDeltaY > 0);
          if (reversing) {
            activeState.rawPull += fingerDeltaY * activeState.preset.touchSensitivity * 1.35;
            if ((pullingTop && activeState.rawPull <= 0) || (!pullingTop && activeState.rawPull >= 0)) {
              resetStateImmediately(activeState);
              touchContainer = null;
            } else {
              activeState.isRebounding = false;
              activeState.velocity = 0;
              setStateOffset(
                activeState,
                applyRubberBand(activeState.rawPull, activeState.preset.maxPull)
              );
            }
            return;
          }
        }
      }

      const container = resolveOverscrollContainer(e.target, scrollDeltaY);
      if (!container) return;

      touchContainer = container;
      const state = getOrCreateState(container);
      const { maxPull, touchSensitivity } = state.preset;

      if (state.isRebounding) {
        state.isRebounding = false;
        state.rawPull = invertRubberBand(state.offset, maxPull);
      }

      state.rawPull += fingerDeltaY * touchSensitivity;

      const { atTop, atBottom } = getBoundaryFlags(container);
      if (atTop && !atBottom && state.rawPull < 0) state.rawPull = 0;
      if (atBottom && !atTop && state.rawPull > 0) state.rawPull = 0;

      state.rawPull = Math.max(-maxPull * 2.4, Math.min(maxPull * 2.4, state.rawPull));
      state.velocity = 0;
      setStateOffset(state, applyRubberBand(state.rawPull, maxPull));
      activeStates.add(state);
    };

    const finishTouch = () => {
      if (touchContainer) {
        const state = states.get(touchContainer);
        if (state && Math.abs(state.offset) > 0.12) {
          state.velocity = 0;
          startRebound(state);
        }
      }
      activeTouchId = null;
      touchContainer = null;
      touchAxisLock = 'none';
    };

    /**
     * Passive capture-phase scroll listener:
     * 1. Provides a subtle natural cushion when fast native momentum hits top/bottom boundaries.
     * 2. Immediately clears any stretch if native scrolling moves away from a boundary
     *    (e.g. scrollbar drag, keyboard navigation, or programmatic scroll).
     */
    const onScrollCapture = (e: Event) => {
      const target = e.target;
      if (!(target instanceof HTMLElement)) return;
      if (target.hasAttribute('data-overscroll-ignore')) return;

      const explicitKind = target.getAttribute('data-overscroll-container');
      const hasScrollRange = target.scrollHeight > target.clientHeight + 2;
      if (!explicitKind && !hasScrollRange) return;

      const state = getOrCreateState(target);
      const now = performance.now();
      const dt = now - state.lastScrollTime;
      const currentTop = target.scrollTop;
      const deltaScroll = currentTop - state.lastScrollTop;
      const { atTop, atBottom } = getBoundaryFlags(target);

      // If container was stretched at top/bottom and native scroll moved back into the middle,
      // spring straight to 0 so the layout never feels stuck.
      if (state.offset > 0.2 && !atTop) {
        state.rawPull = 0;
        state.velocity = 0;
        startRebound(state);
      } else if (state.offset < -0.2 && !atBottom) {
        state.rawPull = 0;
        state.velocity = 0;
        startRebound(state);
      }

      // Subtle momentum cushion when fast manual scrolling reaches the top or bottom boundary
      const isActiveTouchTarget = touchContainer === target && activeTouchId !== null;
      if (
        hasScrollRange &&
        !isActiveTouchTarget &&
        dt >= 4 &&
        dt <= 90 &&
        Math.abs(deltaScroll) > 6 &&
        Math.abs(deltaScroll) < 220
      ) {
        const speedPxPerMs = Math.abs(deltaScroll) / dt;
        const hitTop = !state.wasAtTop && atTop && deltaScroll < 0;
        const hitBottom = !state.wasAtBottom && atBottom && deltaScroll > 0;

        if ((hitTop || hitBottom) && speedPxPerMs >= 0.45 && Math.abs(state.offset) < 2) {
          const { maxPull } = state.preset;
          const cushionPx = Math.min(maxPull * 0.4, speedPxPerMs * 4.8);
          const signedOffset = hitTop ? cushionPx : -cushionPx;
          state.rawPull = invertRubberBand(signedOffset, maxPull);
          state.velocity = 0;
          setStateOffset(state, signedOffset);
          startRebound(state);
        }
      }

      state.lastScrollTop = currentTop;
      state.lastScrollTime = now;
      state.wasAtTop = atTop;
      state.wasAtBottom = atBottom;
    };

    const releaseAllOnInterruption = () => {
      activeTouchId = null;
      touchContainer = null;
      touchAxisLock = 'none';
      activeStates.forEach((state) => {
        state.velocity = 0;
        startRebound(state);
      });
    };

    const onVisibilityChange = () => {
      if (document.hidden) {
        releaseAllOnInterruption();
      }
    };

    window.addEventListener('wheel', onWheel, { passive: true });
    window.addEventListener('touchstart', onTouchStart, { passive: true });
    window.addEventListener('touchmove', onTouchMove, { passive: true });
    window.addEventListener('touchend', finishTouch, { passive: true });
    window.addEventListener('touchcancel', finishTouch, { passive: true });
    document.addEventListener('scroll', onScrollCapture, { passive: true, capture: true });
    window.addEventListener('blur', releaseAllOnInterruption);
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      activeStates.forEach((state) => {
        if (state.activeTargets.length > 0) {
          applyTranslateToTargets(state.activeTargets, 0);
        }
      });
      activeStates.clear();

      window.removeEventListener('wheel', onWheel);
      window.removeEventListener('touchstart', onTouchStart);
      window.removeEventListener('touchmove', onTouchMove);
      window.removeEventListener('touchend', finishTouch);
      window.removeEventListener('touchcancel', finishTouch);
      document.removeEventListener('scroll', onScrollCapture, true);
      window.removeEventListener('blur', releaseAllOnInterruption);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [enabled]);
}

/**
 * Optional ref-based helper that marks a specific container and content wrapper
 * for the global elastic overscroll controller.
 */
export function useOverscrollBounce(
  containerRef: RefObject<HTMLElement | null>,
  contentRef: RefObject<HTMLElement | null>,
  options: UseOverscrollBounceOptions = {}
): void {
  const { enabled = true, maxPull = 36 } = options;

  useEffect(() => {
    if (!enabled) return;
    const container = containerRef.current;
    const content = contentRef.current;
    if (!container || !content) return;

    const kind = maxPull >= 30 ? 'page' : 'panel';
    container.setAttribute('data-overscroll-container', kind);
    content.setAttribute('data-overscroll-content', 'true');

    return () => {
      container.removeAttribute('data-overscroll-container');
      content.removeAttribute('data-overscroll-content');
    };
  }, [containerRef, contentRef, enabled, maxPull]);
}
