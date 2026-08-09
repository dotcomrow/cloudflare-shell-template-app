"use client";

import { useEffect } from "react";

type ElementScrollSnapshot = {
  element: HTMLElement;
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

const INTERACTION_RESTORE_WINDOW_MS = 2600;
const RESTORE_DELAYS_MS = [0, 16, 50, 100, 180, 300, 500, 800, 1200, 1800, 2400] as const;
const PRE_INTERACTION_EVENTS = ["pointerdown", "mousedown", "touchstart", "keydown", "focusin"] as const;
const POST_INTERACTION_EVENTS = ["click", "input", "change", "keyup", "touchend"] as const;
const CANCEL_RESTORE_EVENTS = ["wheel", "touchmove"] as const;
const INTERACTION_SELECTOR = [
  "button",
  "input",
  "select",
  "textarea",
  "summary",
  "[role='button']",
  "[role='tab']",
  "[role='switch']",
  "[role='checkbox']",
  "[role='radio']",
].join(",");
const PRESERVED_SURFACE_SELECTOR = [
  "#cms-root",
  "[data-cms-module-key]",
  ".cms-module-slot",
  ".shell-widget-dock",
  ".shell-browser-notifications",
  ".shell-auth-control",
  ".shell-theme-selector",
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
  return Boolean(target.closest(PRESERVED_SURFACE_SELECTOR));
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

function captureScrollSnapshot(event?: Event): ScrollSnapshot {
  const scrollingElement = document.scrollingElement as HTMLElement | null;
  return {
    bodyScrollLeft: document.body?.scrollLeft ?? 0,
    bodyScrollTop: document.body?.scrollTop ?? 0,
    documentScrollLeft: scrollingElement?.scrollLeft ?? 0,
    documentScrollTop: scrollingElement?.scrollTop ?? 0,
    elementSnapshots: captureElementScrollSnapshots(event ? getEventElementTarget(event) : null),
    windowScrollX: window.scrollX,
    windowScrollY: window.scrollY,
  };
}

function restoreScrollSnapshot(snapshot: ScrollSnapshot): void {
  const scrollingElement = document.scrollingElement as HTMLElement | null;
  for (const elementSnapshot of snapshot.elementSnapshots) {
    const element = elementSnapshot.element.isConnected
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

export default function ScrollPositionGuard() {
  useEffect(() => {
    let pendingSnapshot: ScrollSnapshot | null = null;
    let restoreDeadline = 0;
    let restoring = false;
    let mutationObserver: MutationObserver | null = null;
    let animationFrameId = 0;
    const timeoutIds = new Set<number>();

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
      pendingSnapshot = captureScrollSnapshot(event);
      restoreDeadline = Date.now() + INTERACTION_RESTORE_WINDOW_MS;
    };

    const restoreAfterInteraction = (event: Event) => {
      if (!pendingSnapshot || Date.now() > restoreDeadline || !isPreservedInteraction(event)) {
        return;
      }
      scheduleRestoreBurst();
    };

    const cancelOnUserScrollIntent = () => {
      if (restoring) {
        return;
      }
      cancelRestore();
    };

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
      cancelRestore();
    };
  }, []);

  return null;
}
