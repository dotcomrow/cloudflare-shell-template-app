"use client";

import { useEffect } from "react";

type ElementScrollSnapshot = {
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

const RESTORE_STORAGE_KEY = "suncoast:shell:scroll-position:v1";
const RESTORE_STORAGE_MAX_AGE_MS = 30000;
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

function isElementScrollable(element: HTMLElement): boolean {
  return element.scrollHeight > element.clientHeight + 1 || element.scrollWidth > element.clientWidth + 1;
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
    selector: buildElementSelector(element),
    scrollLeft: element.scrollLeft,
    scrollTop: element.scrollTop,
  });
}

function captureElementScrollSnapshots(): ElementScrollSnapshot[] {
  const snapshots: ElementScrollSnapshot[] = [];
  const seen = new Set<HTMLElement>();
  document.querySelectorAll<HTMLElement>(COMMON_SCROLLABLE_SELECTOR).forEach((element) => {
    addScrollableSnapshot(snapshots, seen, element);
  });
  return snapshots.slice(0, 80);
}

function captureScrollSnapshot(): ScrollSnapshot {
  const scrollingElement = document.scrollingElement as HTMLElement | null;
  return {
    bodyScrollLeft: document.body?.scrollLeft ?? 0,
    bodyScrollTop: document.body?.scrollTop ?? 0,
    documentScrollLeft: scrollingElement?.scrollLeft ?? 0,
    documentScrollTop: scrollingElement?.scrollTop ?? 0,
    elementSnapshots: captureElementScrollSnapshots(),
    windowScrollX: window.scrollX,
    windowScrollY: window.scrollY,
  };
}

function restoreScrollSnapshotOnce(snapshot: ScrollSnapshot): void {
  for (const elementSnapshot of snapshot.elementSnapshots) {
    const element = document.querySelector<HTMLElement>(elementSnapshot.selector);
    if (!element) {
      continue;
    }
    element.scrollLeft = Math.max(0, Math.floor(elementSnapshot.scrollLeft));
    element.scrollTop = Math.max(0, Math.floor(elementSnapshot.scrollTop));
  }

  const left = Math.max(0, Math.floor(Math.max(snapshot.windowScrollX, snapshot.documentScrollLeft, snapshot.bodyScrollLeft)));
  const top = Math.max(0, Math.floor(Math.max(snapshot.windowScrollY, snapshot.documentScrollTop, snapshot.bodyScrollTop)));
  window.scrollTo({ left, top, behavior: "auto" });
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

function writeStoredScrollSnapshot(reason: string): void {
  try {
    const stored: StoredScrollSnapshot = {
      capturedAt: Date.now(),
      href: window.location.href,
      reason,
      snapshot: captureScrollSnapshot(),
      version: 1,
    };
    window.sessionStorage.setItem(RESTORE_STORAGE_KEY, JSON.stringify(stored));
  } catch {
    // Storage can be unavailable in private browsing.
  }
}

export default function ScrollPositionGuard() {
  useEffect(() => {
    let restoreFrameId = 0;

    const preserveBeforeNavigation = (reason = "navigation") => {
      writeStoredScrollSnapshot(reason);
    };

    window.__SUNCOAST_PRESERVE_SCROLL_BEFORE_NAVIGATION__ = preserveBeforeNavigation;

    const storedSnapshot = readStoredScrollSnapshot();
    if (storedSnapshot) {
      restoreFrameId = window.requestAnimationFrame(() => {
        restoreFrameId = 0;
        restoreScrollSnapshotOnce(storedSnapshot);
      });
    }

    return () => {
      if (restoreFrameId) {
        window.cancelAnimationFrame(restoreFrameId);
      }
      if (window.__SUNCOAST_PRESERVE_SCROLL_BEFORE_NAVIGATION__ === preserveBeforeNavigation) {
        delete window.__SUNCOAST_PRESERVE_SCROLL_BEFORE_NAVIGATION__;
      }
    };
  }, []);

  return null;
}
