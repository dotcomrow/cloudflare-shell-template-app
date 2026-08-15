"use client";

import { useEffect } from "react";

type ElementScrollSnapshot = {
  element?: HTMLElement;
  selector: string;
  scrollLeft: number;
  scrollTop: number;
};

type ScrollSnapshot = {
  bodyScrollLeft: number;
  bodyScrollTop: number;
  documentScrollLeft: number;
  documentScrollTop: number;
  elementSnapshots: ElementScrollSnapshot[];
  windowScrollX: number;
  windowScrollY: number;
};

type StoredScrollSnapshot = {
  capturedAt: number;
  href: string;
  reason: string;
  snapshot: ScrollSnapshot;
  version: 1;
};

type EventPoint = {
  x: number;
  y: number;
};

type TouchStartState = EventPoint & {
  targetWasControl: boolean;
};

type ScrollCallArgs = [ScrollToOptions?] | [number, number];

const INTERACTION_RESTORE_WINDOW_MS = 10000;
const NAVIGATION_RESTORE_WINDOW_MS = 9000;
const RESTORE_DELAYS_MS = [0, 16, 50, 100, 180, 300, 500, 800, 1200, 1800, 2400, 3600, 5200, 7500, 9500] as const;
const PRE_INTERACTION_EVENTS = ["pointerdown", "mousedown", "touchstart", "keydown", "focusin"] as const;
const POST_INTERACTION_EVENTS = ["click", "input", "change", "keyup", "touchend", "pointerup", "mouseup", "focusout"] as const;
const CANCEL_RESTORE_EVENTS = ["wheel", "touchmove", "pointermove", "keydown"] as const;
const RESTORE_STORAGE_KEY = "suncoast:shell:scroll-position:v1";
const RESTORE_STORAGE_MAX_AGE_MS = 30000;
const PROGRAMMATIC_TOP_JUMP_THRESHOLD_PX = 96;
const PROGRAMMATIC_TOP_JUMP_TARGET_PX = 4;
const SCROLL_DELTA_TOLERANCE_PX = 2;
const USER_SCROLL_INTENT_WINDOW_MS = 1800;
const TOUCH_SCROLL_CANCEL_THRESHOLD_PX = 14;
const USER_SCROLL_KEYS = new Set([
  " ",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "ArrowUp",
  "End",
  "Home",
  "PageDown",
  "PageUp",
]);
const INTERACTION_SELECTOR = [
  "a[href]",
  "button",
  "input",
  "select",
  "textarea",
  "summary",
  "[contenteditable='true']",
  "[role='button']",
  "[role='combobox']",
  "[role='dialog']",
  "[role='listbox']",
  "[role='menu']",
  "[role='menuitem']",
  "[role='option']",
  "[role='tab']",
  "[role='switch']",
  "[role='checkbox']",
  "[role='radio']",
  "[tabindex]",
].join(",");
const PRESERVED_SURFACE_SELECTOR = [
  "#cms-root",
  "[data-cms-module-key]",
  "[data-radix-popper-content-wrapper]",
  ".cms-module-slot",
  ".cms-module-radix-select__content",
  ".shell-widget-dock",
  ".shell-browser-notifications",
  ".shell-auth-control",
  ".shell-theme-selector",
  ".shell-theme-selector__content",
].join(",");
const COMMON_SCROLLABLE_SELECTOR = [
  "#cms-root",
  ".page-content",
  ".app-shell",
  ".cms-page",
  ".cms-main",
  ".cms-module-slot",
  "[data-cms-module-key]",
  "[data-scroll-preserve]",
].join(",");

declare global {
  interface Window {
    __SUNCOAST_PRESERVE_SCROLL_BEFORE_NAVIGATION__?: (reason?: string) => void;
  }
}

function cssEscape(value: string): string {
  if (typeof CSS !== "undefined" && typeof CSS.escape === "function") {
    return CSS.escape(value);
  }
  return value.replace(/[^A-Za-z0-9_-]/g, (character) => `\\${character}`);
}

function getEventElementTarget(event: Event): Element | null {
  const path = typeof event.composedPath === "function" ? event.composedPath() : [];
  for (const entry of path) {
    if (entry instanceof Element) {
      return entry;
    }
  }
  return event.target instanceof Element ? event.target : null;
}

function isElementScrollable(element: HTMLElement): boolean {
  return element.scrollHeight > element.clientHeight + 1 || element.scrollWidth > element.clientWidth + 1;
}

function isSamePageAnchor(link: HTMLAnchorElement): boolean {
  const href = link.getAttribute("href")?.trim() ?? "";
  if (!href || href === "#") {
    return true;
  }
  if (href.startsWith("#")) {
    return true;
  }
  try {
    const target = new URL(href, window.location.href);
    return target.origin === window.location.origin
      && target.pathname === window.location.pathname
      && target.search === window.location.search
      && target.hash.length > 0;
  } catch {
    return false;
  }
}

function isNavigationClick(event: Event, target: Element): boolean {
  if (event.type !== "click") {
    return false;
  }
  const link = target.closest<HTMLAnchorElement>("a[href]");
  if (!link) {
    return false;
  }
  const href = link.getAttribute("href")?.trim() ?? "";
  if (!href || href.startsWith("javascript:")) {
    return false;
  }
  return !isSamePageAnchor(link);
}

function isPreservedInteraction(event: Event): boolean {
  const target = getEventElementTarget(event);
  if (!target || isNavigationClick(event, target)) {
    return false;
  }
  if (target.closest(INTERACTION_SELECTOR)) {
    return true;
  }
  if (
    event.type === "pointerdown"
    || event.type === "mousedown"
    || event.type === "touchstart"
    || event.type === "pointerup"
    || event.type === "mouseup"
    || event.type === "touchend"
    || event.type === "click"
  ) {
    return false;
  }
  return Boolean(target.closest(PRESERVED_SURFACE_SELECTOR));
}

function isControlInteractionTarget(event: Event): boolean {
  return Boolean(getEventElementTarget(event)?.closest(INTERACTION_SELECTOR));
}

function getEventPoint(event: Event): EventPoint | null {
  if (typeof TouchEvent !== "undefined" && event instanceof TouchEvent) {
    const touch = event.touches[0] ?? event.changedTouches[0] ?? null;
    return touch ? { x: touch.clientX, y: touch.clientY } : null;
  }
  if (
    (typeof PointerEvent !== "undefined" && event instanceof PointerEvent)
    || event instanceof MouseEvent
  ) {
    return { x: event.clientX, y: event.clientY };
  }
  return null;
}

function getTouchMovementDistance(start: TouchStartState | null, event: Event): number {
  const point = getEventPoint(event);
  if (!start || !point) {
    return 0;
  }
  return Math.hypot(point.x - start.x, point.y - start.y);
}

function buildElementSelector(element: HTMLElement): string {
  if (element.id) {
    return `#${cssEscape(element.id)}`;
  }
  const cmsModuleKey = element.dataset.cmsModuleKey;
  if (cmsModuleKey) {
    return `[data-cms-module-key="${cssEscape(cmsModuleKey)}"]`;
  }
  const classNames = Array.from(element.classList).slice(0, 4);
  if (classNames.length > 0) {
    return `${element.tagName.toLowerCase()}.${classNames.map(cssEscape).join(".")}`;
  }
  const dataSlot = element.dataset.slot;
  if (dataSlot) {
    return `[data-slot="${cssEscape(dataSlot)}"]`;
  }
  return element.tagName.toLowerCase();
}

function addScrollableSnapshot(
  snapshots: ElementScrollSnapshot[],
  seen: Set<HTMLElement>,
  element: HTMLElement | null,
): void {
  if (!element || seen.has(element) || !isElementScrollable(element)) {
    return;
  }
  seen.add(element);
  snapshots.push({
    element,
    selector: buildElementSelector(element),
    scrollLeft: element.scrollLeft,
    scrollTop: element.scrollTop,
  });
}

function captureElementScrollSnapshots(target: Element | null): ElementScrollSnapshot[] {
  const snapshots: ElementScrollSnapshot[] = [];
  const seen = new Set<HTMLElement>();
  let current: HTMLElement | null = target instanceof HTMLElement ? target : target?.parentElement ?? null;
  while (current) {
    addScrollableSnapshot(snapshots, seen, current);
    current = current.parentElement;
  }
  document.querySelectorAll<HTMLElement>(COMMON_SCROLLABLE_SELECTOR).forEach((element) => {
    addScrollableSnapshot(snapshots, seen, element);
  });
  return snapshots.slice(0, 80);
}

function captureScrollSnapshotForTarget(target: Element | null): ScrollSnapshot {
  const scrollingElement = document.scrollingElement as HTMLElement | null;
  return {
    bodyScrollLeft: document.body?.scrollLeft ?? 0,
    bodyScrollTop: document.body?.scrollTop ?? 0,
    documentScrollLeft: scrollingElement?.scrollLeft ?? 0,
    documentScrollTop: scrollingElement?.scrollTop ?? 0,
    elementSnapshots: captureElementScrollSnapshots(target),
    windowScrollX: window.scrollX,
    windowScrollY: window.scrollY,
  };
}

function captureScrollSnapshot(event?: Event): ScrollSnapshot {
  return captureScrollSnapshotForTarget(event ? getEventElementTarget(event) : null);
}

function normalizeScrollSnapshot(snapshot: ScrollSnapshot): ScrollSnapshot {
  return {
    ...snapshot,
    elementSnapshots: snapshot.elementSnapshots.map((elementSnapshot) => ({
      selector: elementSnapshot.selector,
      scrollLeft: elementSnapshot.scrollLeft,
      scrollTop: elementSnapshot.scrollTop,
    })),
  };
}

function getWindowScrollTop(snapshot: ScrollSnapshot): number {
  return Math.max(snapshot.windowScrollY, snapshot.documentScrollTop, snapshot.bodyScrollTop);
}

function getElementSnapshot(snapshot: ScrollSnapshot, element: HTMLElement): ElementScrollSnapshot | null {
  for (const elementSnapshot of snapshot.elementSnapshots) {
    if (elementSnapshot.element === element) {
      return elementSnapshot;
    }
    const selected = document.querySelector<HTMLElement>(elementSnapshot.selector);
    if (selected === element) {
      return elementSnapshot;
    }
  }
  return null;
}

function isProtectedScrollableElement(element: HTMLElement): boolean {
  return element.matches(COMMON_SCROLLABLE_SELECTOR)
    || Boolean(element.closest(PRESERVED_SURFACE_SELECTOR));
}

function didProtectedElementJumpToTop(event: Event | undefined, baseline: ScrollSnapshot): boolean {
  const target = event?.target;
  if (!(target instanceof HTMLElement) || !isProtectedScrollableElement(target)) {
    return false;
  }
  const previous = getElementSnapshot(baseline, target);
  return Boolean(
    previous
      && previous.scrollTop >= PROGRAMMATIC_TOP_JUMP_THRESHOLD_PX
      && target.scrollTop <= PROGRAMMATIC_TOP_JUMP_TARGET_PX,
  );
}

function didProtectedElementScrollChange(event: Event | undefined, baseline: ScrollSnapshot): boolean {
  const target = event?.target;
  if (!(target instanceof HTMLElement) || !isProtectedScrollableElement(target)) {
    return false;
  }
  const previous = getElementSnapshot(baseline, target);
  return Boolean(
    previous
      && (
        Math.abs(previous.scrollTop - target.scrollTop) > SCROLL_DELTA_TOLERANCE_PX
        || Math.abs(previous.scrollLeft - target.scrollLeft) > SCROLL_DELTA_TOLERANCE_PX
      ),
  );
}

function didCapturedElementScrollChange(baseline: ScrollSnapshot): boolean {
  for (const elementSnapshot of baseline.elementSnapshots) {
    const element = elementSnapshot.element?.isConnected
      ? elementSnapshot.element
      : document.querySelector<HTMLElement>(elementSnapshot.selector);
    if (!element) {
      continue;
    }
    if (
      Math.abs(elementSnapshot.scrollTop - element.scrollTop) > SCROLL_DELTA_TOLERANCE_PX
      || Math.abs(elementSnapshot.scrollLeft - element.scrollLeft) > SCROLL_DELTA_TOLERANCE_PX
    ) {
      return true;
    }
  }
  return false;
}

function isEditableKeyboardTarget(target: Element | null): boolean {
  if (!target) {
    return false;
  }
  return Boolean(target.closest("input, select, textarea, [contenteditable='true']"));
}

function isKeyboardScrollIntent(event: Event): boolean {
  if (!(event instanceof KeyboardEvent) || !USER_SCROLL_KEYS.has(event.key)) {
    return false;
  }
  return !isEditableKeyboardTarget(getEventElementTarget(event));
}

function restoreScrollSnapshot(snapshot: ScrollSnapshot): void {
  const scrollingElement = document.scrollingElement as HTMLElement | null;
  for (const elementSnapshot of snapshot.elementSnapshots) {
    const element = elementSnapshot.element?.isConnected
      ? elementSnapshot.element
      : document.querySelector<HTMLElement>(elementSnapshot.selector);
    if (!element) {
      continue;
    }
    element.scrollLeft = Math.max(0, Math.floor(elementSnapshot.scrollLeft));
    element.scrollTop = Math.max(0, Math.floor(elementSnapshot.scrollTop));
  }
  if (scrollingElement) {
    scrollingElement.scrollLeft = Math.max(0, Math.floor(snapshot.documentScrollLeft));
    scrollingElement.scrollTop = Math.max(0, Math.floor(snapshot.documentScrollTop));
  }
  if (document.body) {
    document.body.scrollLeft = Math.max(0, Math.floor(snapshot.bodyScrollLeft));
    document.body.scrollTop = Math.max(0, Math.floor(snapshot.bodyScrollTop));
  }
  const targetX = Math.max(0, Math.floor(Math.max(snapshot.windowScrollX, snapshot.documentScrollLeft)));
  const targetY = Math.max(0, Math.floor(Math.max(snapshot.windowScrollY, snapshot.documentScrollTop)));
  window.scrollTo(targetX, targetY);
}

function samePathForScrollRestore(storedHref: string): boolean {
  try {
    const stored = new URL(storedHref);
    return stored.origin === window.location.origin && stored.pathname === window.location.pathname;
  } catch {
    return false;
  }
}

function sameFullLocationForScrollRestore(storedHref: string): boolean {
  try {
    const stored = new URL(storedHref);
    return stored.origin === window.location.origin
      && stored.pathname === window.location.pathname
      && stored.search === window.location.search
      && stored.hash === window.location.hash;
  } catch {
    return false;
  }
}

function shouldRestoreStoredSnapshot(stored: StoredScrollSnapshot): boolean {
  if (stored.version !== 1 || Date.now() - stored.capturedAt > RESTORE_STORAGE_MAX_AGE_MS) {
    return false;
  }
  if (stored.reason === "content-version-refresh") {
    return samePathForScrollRestore(stored.href);
  }
  return sameFullLocationForScrollRestore(stored.href);
}

function readStoredScrollSnapshot(): ScrollSnapshot | null {
  try {
    const raw = window.sessionStorage.getItem(RESTORE_STORAGE_KEY);
    if (!raw) {
      return null;
    }
    window.sessionStorage.removeItem(RESTORE_STORAGE_KEY);
    const parsed = JSON.parse(raw) as StoredScrollSnapshot;
    if (!parsed?.snapshot || !shouldRestoreStoredSnapshot(parsed)) {
      return null;
    }
    return parsed.snapshot;
  } catch {
    return null;
  }
}

function writeStoredScrollSnapshot(reason: string, snapshot = captureScrollSnapshot()): void {
  try {
    const stored: StoredScrollSnapshot = {
      capturedAt: Date.now(),
      href: window.location.href,
      reason,
      snapshot: normalizeScrollSnapshot(snapshot),
      version: 1,
    };
    window.sessionStorage.setItem(RESTORE_STORAGE_KEY, JSON.stringify(stored));
  } catch {
    // Storage can be unavailable in private browsing; the live guard still covers in-page refreshes.
  }
}

export default function ScrollPositionGuard() {
  useEffect(() => {
    let pendingSnapshot: ScrollSnapshot | null = null;
    let restoreDeadline = 0;
    let restoring = false;
    let mutationObserver: MutationObserver | null = null;
    let topJumpObserver: MutationObserver | null = null;
    let animationFrameId = 0;
    let topJumpFrameId = 0;
    let recentUserScrollIntentUntil = 0;
    let controlInteractionUntil = 0;
    let lastLocationHref = window.location.href;
    let lastKnownSnapshot = captureScrollSnapshot();
    let touchStartState: TouchStartState | null = null;
    const nativeWindowScroll = window.scroll;
    const nativeWindowScrollTo = window.scrollTo;
    const nativeElementScrollTo = Element.prototype.scrollTo;
    const nativeElementScrollIntoView = Element.prototype.scrollIntoView;
    const nativeHTMLElementFocus = HTMLElement.prototype.focus;
    const previousScrollRestoration = window.history.scrollRestoration;
    const timeoutIds = new Set<number>();

    window.history.scrollRestoration = "manual";

    const stopMutationObserver = () => {
      mutationObserver?.disconnect();
      mutationObserver = null;
    };

    const clearRestoreTimers = () => {
      if (animationFrameId) {
        window.cancelAnimationFrame(animationFrameId);
        animationFrameId = 0;
      }
      timeoutIds.forEach((timeoutId) => window.clearTimeout(timeoutId));
      timeoutIds.clear();
    };

    const cancelRestore = () => {
      pendingSnapshot = null;
      restoreDeadline = 0;
      clearRestoreTimers();
      stopMutationObserver();
    };

    const startRestore = (snapshot: ScrollSnapshot, windowMs: number) => {
      pendingSnapshot = snapshot;
      restoreDeadline = Date.now() + windowMs;
      scheduleRestoreBurst();
    };

    const startPreservedInteraction = (snapshot: ScrollSnapshot, targetIsControl: boolean) => {
      pendingSnapshot = snapshot;
      lastKnownSnapshot = snapshot;
      restoreDeadline = Date.now() + INTERACTION_RESTORE_WINDOW_MS;
      if (targetIsControl) {
        controlInteractionUntil = restoreDeadline;
      }
    };

    const shouldProtectImperativeScroll = (): boolean => {
      return !restoring && Date.now() > recentUserScrollIntentUntil;
    };

    const protectImperativeScroll = (element: Element | null, action: () => void) => {
      if (!shouldProtectImperativeScroll()) {
        action();
        return;
      }
      const snapshot = pendingSnapshot ?? captureScrollSnapshotForTarget(element);
      startPreservedInteraction(snapshot, true);
      action();
      scheduleRestoreBurst();
    };

    const runRestore = () => {
      if (!pendingSnapshot || Date.now() > restoreDeadline) {
        cancelRestore();
        return;
      }
      restoring = true;
      try {
        restoreScrollSnapshot(pendingSnapshot);
      } finally {
        window.setTimeout(() => {
          restoring = false;
        }, 0);
      }
    };

    const scheduleFrameRestore = () => {
      if (animationFrameId || !pendingSnapshot || Date.now() > restoreDeadline) {
        return;
      }
      animationFrameId = window.requestAnimationFrame(() => {
        animationFrameId = 0;
        runRestore();
      });
    };

    const startMutationObserver = () => {
      if (mutationObserver || !document.body) {
        return;
      }
      mutationObserver = new MutationObserver(() => {
        scheduleFrameRestore();
      });
      mutationObserver.observe(document.body, {
        childList: true,
        subtree: true,
      });
    };

    const scheduleRestoreBurst = () => {
      runRestore();
      scheduleFrameRestore();
      startMutationObserver();
      for (const delay of RESTORE_DELAYS_MS) {
        const timeoutId = window.setTimeout(() => {
          timeoutIds.delete(timeoutId);
          runRestore();
          if (!pendingSnapshot || Date.now() > restoreDeadline) {
            cancelRestore();
          }
        }, delay);
        timeoutIds.add(timeoutId);
      }
    };

    const rememberScroll = (event: Event) => {
      if (!isPreservedInteraction(event)) {
        return;
      }
      const targetIsControl = isControlInteractionTarget(event);
      startPreservedInteraction(captureScrollSnapshot(event), targetIsControl);
      const point = getEventPoint(event);
      if (event.type === "touchstart" && point) {
        touchStartState = {
          ...point,
          targetWasControl: targetIsControl,
        };
      }
      if (event.type === "focusin") {
        scheduleRestoreBurst();
      }
    };

    const restoreAfterInteraction = (event: Event) => {
      if (!pendingSnapshot || Date.now() > restoreDeadline || !isPreservedInteraction(event)) {
        return;
      }
      scheduleRestoreBurst();
    };

    const cancelOnUserScrollIntent = (event: Event) => {
      if (event.type === "keydown" && !isKeyboardScrollIntent(event)) {
        return;
      }
      if (
        event.type === "pointermove"
        && typeof PointerEvent !== "undefined"
        && event instanceof PointerEvent
        && event.buttons === 0
      ) {
        return;
      }
      const targetIsControl = isControlInteractionTarget(event);
      const isProtectedControlGesture =
        targetIsControl
        || touchStartState?.targetWasControl === true;
      const movementDistance = getTouchMovementDistance(touchStartState, event);
      if (
        isProtectedControlGesture
        && event.type !== "wheel"
        && movementDistance < TOUCH_SCROLL_CANCEL_THRESHOLD_PX
      ) {
        scheduleRestoreBurst();
        return;
      }
      if (event.type === "touchmove" && movementDistance < TOUCH_SCROLL_CANCEL_THRESHOLD_PX) {
        return;
      }
      recentUserScrollIntentUntil = Date.now() + USER_SCROLL_INTENT_WINDOW_MS;
      if (restoring) {
        return;
      }
      cancelRestore();
    };

    const handleObservedScroll = (event?: Event) => {
      const currentLocationHref = window.location.href;
      if (currentLocationHref !== lastLocationHref) {
        lastLocationHref = currentLocationHref;
        lastKnownSnapshot = captureScrollSnapshot();
        return;
      }

      const snapshot = captureScrollSnapshot();
      const baseline = pendingSnapshot ?? lastKnownSnapshot;
      const previousTop = getWindowScrollTop(baseline);
      const currentTop = getWindowScrollTop(snapshot);
      const userScrollActive = Date.now() <= recentUserScrollIntentUntil;
      if (restoring) {
        return;
      }
      if (userScrollActive) {
        lastKnownSnapshot = snapshot;
        return;
      }
      const windowScrollChanged =
        Math.abs(snapshot.windowScrollY - baseline.windowScrollY) > SCROLL_DELTA_TOLERANCE_PX
        || Math.abs(snapshot.documentScrollTop - baseline.documentScrollTop) > SCROLL_DELTA_TOLERANCE_PX
        || Math.abs(snapshot.bodyScrollTop - baseline.bodyScrollTop) > SCROLL_DELTA_TOLERANCE_PX
        || Math.abs(snapshot.windowScrollX - baseline.windowScrollX) > SCROLL_DELTA_TOLERANCE_PX
        || Math.abs(snapshot.documentScrollLeft - baseline.documentScrollLeft) > SCROLL_DELTA_TOLERANCE_PX
        || Math.abs(snapshot.bodyScrollLeft - baseline.bodyScrollLeft) > SCROLL_DELTA_TOLERANCE_PX;
      const protectedElementScrollChanged =
        didProtectedElementScrollChange(event, baseline)
        || didCapturedElementScrollChange(baseline);
      const canRestoreProgrammaticJump =
        previousTop >= PROGRAMMATIC_TOP_JUMP_THRESHOLD_PX
        && currentTop <= PROGRAMMATIC_TOP_JUMP_TARGET_PX;
      const canRestoreElementTopJump =
        didProtectedElementJumpToTop(event, baseline);

      if (windowScrollChanged || protectedElementScrollChanged || canRestoreProgrammaticJump || canRestoreElementTopJump) {
        startRestore(baseline, INTERACTION_RESTORE_WINDOW_MS);
        return;
      }

      lastKnownSnapshot = snapshot;
    };

    const scheduleTopJumpCheck = () => {
      if (topJumpFrameId) {
        return;
      }
      topJumpFrameId = window.requestAnimationFrame(() => {
        topJumpFrameId = 0;
        handleObservedScroll();
      });
    };

    const preserveBeforeNavigation = (reason = "navigation") => {
      writeStoredScrollSnapshot(reason, captureScrollSnapshot());
    };

    const handlePageHide = () => {
      preserveBeforeNavigation("pagehide");
    };

    HTMLElement.prototype.focus = function focusWithScrollGuard(options?: FocusOptions): void {
      protectImperativeScroll(this, () => {
        const nextOptions = shouldProtectImperativeScroll()
          ? { ...(options ?? {}), preventScroll: true }
          : options;
        nativeHTMLElementFocus.call(this, nextOptions);
      });
    };

    Element.prototype.scrollIntoView = function scrollIntoViewWithScrollGuard(arg?: boolean | ScrollIntoViewOptions): void {
      protectImperativeScroll(this, () => {
        nativeElementScrollIntoView.call(this, arg);
      });
    };

    Element.prototype.scrollTo = function elementScrollToWithScrollGuard(...args: ScrollCallArgs): void {
      if (shouldProtectImperativeScroll()) {
        startRestore(pendingSnapshot ?? captureScrollSnapshotForTarget(this), INTERACTION_RESTORE_WINDOW_MS);
        return;
      }
      Reflect.apply(nativeElementScrollTo, this, args);
    };

    const guardedWindowScrollTo = (...args: ScrollCallArgs) => {
      if (shouldProtectImperativeScroll()) {
        startRestore(pendingSnapshot ?? captureScrollSnapshot(), INTERACTION_RESTORE_WINDOW_MS);
        return;
      }
      Reflect.apply(nativeWindowScrollTo, window, args);
    };
    window.scrollTo = guardedWindowScrollTo as typeof window.scrollTo;
    window.scroll = guardedWindowScrollTo as typeof window.scroll;

    PRE_INTERACTION_EVENTS.forEach((eventName) => {
      document.addEventListener(eventName, rememberScroll, {
        capture: true,
        passive: true,
      });
    });
    POST_INTERACTION_EVENTS.forEach((eventName) => {
      document.addEventListener(eventName, restoreAfterInteraction, {
        capture: true,
        passive: true,
      });
    });
    CANCEL_RESTORE_EVENTS.forEach((eventName) => {
      document.addEventListener(eventName, cancelOnUserScrollIntent, {
        capture: true,
        passive: true,
      });
    });
    window.addEventListener("scroll", handleObservedScroll, {
      capture: true,
      passive: true,
    });
    document.addEventListener("scroll", handleObservedScroll, {
      capture: true,
      passive: true,
    });
    window.addEventListener("pagehide", handlePageHide, { capture: true });
    window.addEventListener("beforeunload", handlePageHide, { capture: true });
    window.visualViewport?.addEventListener("resize", scheduleFrameRestore, { passive: true });

    window.__SUNCOAST_PRESERVE_SCROLL_BEFORE_NAVIGATION__ = preserveBeforeNavigation;

    const storedSnapshot = readStoredScrollSnapshot();
    if (storedSnapshot) {
      lastKnownSnapshot = storedSnapshot;
      startRestore(storedSnapshot, NAVIGATION_RESTORE_WINDOW_MS);
    }

    if (document.body) {
      topJumpObserver = new MutationObserver(scheduleTopJumpCheck);
      topJumpObserver.observe(document.body, {
        childList: true,
        subtree: true,
      });
    }

    return () => {
      PRE_INTERACTION_EVENTS.forEach((eventName) => {
        document.removeEventListener(eventName, rememberScroll, { capture: true });
      });
      POST_INTERACTION_EVENTS.forEach((eventName) => {
        document.removeEventListener(eventName, restoreAfterInteraction, { capture: true });
      });
      CANCEL_RESTORE_EVENTS.forEach((eventName) => {
        document.removeEventListener(eventName, cancelOnUserScrollIntent, { capture: true });
      });
      window.removeEventListener("scroll", handleObservedScroll, { capture: true });
      document.removeEventListener("scroll", handleObservedScroll, { capture: true });
      window.removeEventListener("pagehide", handlePageHide, { capture: true });
      window.removeEventListener("beforeunload", handlePageHide, { capture: true });
      window.visualViewport?.removeEventListener("resize", scheduleFrameRestore);
      if (window.__SUNCOAST_PRESERVE_SCROLL_BEFORE_NAVIGATION__ === preserveBeforeNavigation) {
        delete window.__SUNCOAST_PRESERVE_SCROLL_BEFORE_NAVIGATION__;
      }
      if (topJumpFrameId) {
        window.cancelAnimationFrame(topJumpFrameId);
      }
      topJumpObserver?.disconnect();
      HTMLElement.prototype.focus = nativeHTMLElementFocus;
      Element.prototype.scrollIntoView = nativeElementScrollIntoView;
      Element.prototype.scrollTo = nativeElementScrollTo;
      window.scrollTo = nativeWindowScrollTo;
      window.scroll = nativeWindowScroll;
      window.history.scrollRestoration = previousScrollRestoration;
      cancelRestore();
    };
  }, []);

  return null;
}
