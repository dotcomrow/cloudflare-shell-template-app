"use client";

import { useEffect, useRef } from "react";

const ACTIVE_ATTRIBUTE = "data-active";

function isSameDocumentNavigation(destination: URL): boolean {
  return destination.origin === window.location.origin
    && destination.pathname === window.location.pathname
    && destination.search === window.location.search;
}

function navigableAnchorFromEvent(event: MouseEvent): HTMLAnchorElement | null {
  if (
    event.defaultPrevented
    || event.button !== 0
    || event.metaKey
    || event.ctrlKey
    || event.shiftKey
    || event.altKey
  ) {
    return null;
  }
  const target = event.target instanceof Element ? event.target.closest("a[href]") : null;
  if (!(target instanceof HTMLAnchorElement)) {
    return null;
  }
  if (
    target.hasAttribute("download")
    || target.target.toLowerCase() === "_blank"
    || target.getAttribute("rel")?.split(/\s+/).includes("external")
  ) {
    return null;
  }
  const href = target.getAttribute("href")?.trim() ?? "";
  if (!href || href.startsWith("#") || /^(?:javascript|mailto|tel):/i.test(href)) {
    return null;
  }
  try {
    const destination = new URL(target.href, window.location.href);
    return isSameDocumentNavigation(destination) ? null : target;
  } catch {
    return null;
  }
}

export default function NavigationLoadingOverlay() {
  const overlayRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const overlay = overlayRef.current;
    if (!overlay) {
      return undefined;
    }
    let pending = false;

    const setLoading = (loading: boolean) => {
      pending = loading;
      overlay.setAttribute(ACTIVE_ATTRIBUTE, loading ? "true" : "false");
      overlay.setAttribute("aria-hidden", loading ? "false" : "true");
      document.documentElement.classList.toggle("shell-navigation-loading", loading);
      document.getElementById("cms-root")?.setAttribute("aria-busy", loading ? "true" : "false");
    };
    const beginLoading = () => {
      if (!pending) {
        setLoading(true);
      }
    };
    const handleClick = (event: MouseEvent) => {
      if (!navigableAnchorFromEvent(event)) {
        return;
      }
      queueMicrotask(() => {
        if (!event.defaultPrevented) {
          beginLoading();
        }
      });
    };
    const handleSubmit = (event: SubmitEvent) => {
      const form = event.target instanceof HTMLFormElement ? event.target : null;
      if (!form || form.target.toLowerCase() === "_blank") {
        return;
      }
      queueMicrotask(() => {
        if (!event.defaultPrevented) {
          beginLoading();
        }
      });
    };
    const resetLoading = () => setLoading(false);
    const pageObserver = new MutationObserver((mutations) => {
      if (
        pending
        && mutations.some((mutation) => mutation.type === "childList"
          && Array.from(mutation.addedNodes).some((node) =>
            node instanceof Element
            && (node.id === "cms-root" || Boolean(node.querySelector("#cms-root")))))
      ) {
        resetLoading();
      }
    });

    document.addEventListener("click", handleClick);
    document.addEventListener("submit", handleSubmit);
    window.addEventListener("beforeunload", beginLoading);
    window.addEventListener("pageshow", resetLoading);
    window.addEventListener("popstate", resetLoading);
    pageObserver.observe(document.body, { childList: true, subtree: true });
    return () => {
      document.removeEventListener("click", handleClick);
      document.removeEventListener("submit", handleSubmit);
      window.removeEventListener("beforeunload", beginLoading);
      window.removeEventListener("pageshow", resetLoading);
      window.removeEventListener("popstate", resetLoading);
      pageObserver.disconnect();
      document.documentElement.classList.remove("shell-navigation-loading");
    };
  }, []);

  return (
    <div
      ref={overlayRef}
      className="shell-navigation-overlay"
      data-active="false"
      aria-hidden="true"
      aria-live="polite"
      aria-label="Loading the next page"
      role="status"
    >
      <div className="shell-navigation-overlay__content">
        <svg
          className="shell-navigation-overlay__spinner"
          viewBox="0 0 64 64"
          aria-hidden="true"
        >
          <circle className="shell-navigation-overlay__track" cx="32" cy="32" r="25" />
          <path className="shell-navigation-overlay__progress" d="M32 7a25 25 0 0 1 25 25" />
        </svg>
        <span className="shell-navigation-overlay__label">Loading…</span>
      </div>
    </div>
  );
}
