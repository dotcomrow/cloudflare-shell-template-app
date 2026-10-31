"use client";

import { useEffect, useRef } from "react";

const MINIMUM_VISIBLE_MS = 350;
const MAXIMUM_VISIBLE_MS = 5_000;
const EXIT_TRANSITION_MS = 260;

type NavigatorWithStandalone = Navigator & {
  standalone?: boolean;
};

function isStandaloneDisplayMode(): boolean {
  const navigatorWithStandalone = window.navigator as NavigatorWithStandalone;
  return navigatorWithStandalone.standalone === true
    || window.matchMedia("(display-mode: standalone)").matches
    || window.matchMedia("(display-mode: fullscreen)").matches
    || window.matchMedia("(display-mode: window-controls-overlay)").matches;
}

type ShellStartupSplashProps = {
  backgroundColor?: string;
  imageUrl: string;
  label?: string;
};

export default function ShellStartupSplash({
  backgroundColor,
  imageUrl,
  label = "Starting application",
}: ShellStartupSplashProps) {
  const overlayRef = useRef<HTMLDivElement>(null);
  const imageRef = useRef<HTMLImageElement>(null);

  useEffect(() => {
    const overlay = overlayRef.current;
    const image = imageRef.current;
    if (!overlay || !image) {
      return undefined;
    }

    if (!isStandaloneDisplayMode()) {
      overlay.setAttribute("data-standalone", "false");
      overlay.setAttribute("data-active", "false");
      return undefined;
    }

    let pageReady = document.readyState === "complete";
    let imageSettled = image.complete;
    let minimumElapsed = false;
    let dismissed = false;
    let exitTimer: ReturnType<typeof setTimeout> | undefined;

    overlay.setAttribute("data-standalone", "true");
    overlay.setAttribute("aria-hidden", "false");
    document.documentElement.classList.add("shell-startup-loading");

    const markImageSettled = () => {
      imageSettled = true;
      if (image.naturalWidth > 0) {
        overlay.setAttribute("data-image-ready", "true");
      }
      maybeDismiss();
    };

    const dismiss = () => {
      if (dismissed) {
        return;
      }
      dismissed = true;
      overlay.setAttribute("data-active", "false");
      overlay.setAttribute("aria-hidden", "true");
      exitTimer = setTimeout(() => {
        document.documentElement.classList.remove("shell-startup-loading");
      }, EXIT_TRANSITION_MS);
    };

    function maybeDismiss() {
      if (pageReady && imageSettled && minimumElapsed) {
        dismiss();
      }
    }

    const handlePageReady = () => {
      pageReady = true;
      maybeDismiss();
    };

    image.addEventListener("load", markImageSettled);
    image.addEventListener("error", markImageSettled);
    window.addEventListener("load", handlePageReady, { once: true });

    if (image.complete) {
      markImageSettled();
    }

    const minimumTimer = setTimeout(() => {
      minimumElapsed = true;
      maybeDismiss();
    }, MINIMUM_VISIBLE_MS);
    const maximumTimer = setTimeout(dismiss, MAXIMUM_VISIBLE_MS);

    return () => {
      image.removeEventListener("load", markImageSettled);
      image.removeEventListener("error", markImageSettled);
      window.removeEventListener("load", handlePageReady);
      clearTimeout(minimumTimer);
      clearTimeout(maximumTimer);
      if (exitTimer) {
        clearTimeout(exitTimer);
      }
      document.documentElement.classList.remove("shell-startup-loading");
    };
  }, []);

  return (
    <div
      ref={overlayRef}
      className="shell-startup-splash"
      data-active="true"
      data-image-ready="false"
      data-standalone="unknown"
      aria-hidden="true"
      style={backgroundColor ? { backgroundColor } : undefined}
    >
      {/* This is CMS-controlled shell branding, not meaningful page content. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        ref={imageRef}
        className="shell-startup-splash__image"
        src={imageUrl}
        alt=""
        aria-hidden="true"
        decoding="async"
        fetchPriority="high"
      />
      <div className="shell-startup-splash__progress" aria-hidden="true" />
      <span className="shell-visually-hidden" role="status" aria-live="polite">
        {label}
      </span>
    </div>
  );
}
