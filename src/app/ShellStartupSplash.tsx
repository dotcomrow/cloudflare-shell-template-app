"use client";

import { useEffect, useRef } from "react";
import {
  SHELL_ACCESS_STATE_ATTRIBUTE,
  SHELL_MODULES_STATE_ATTRIBUTE,
  startupSurfaceReady,
} from "./startupReadiness";

const MINIMUM_VISIBLE_MS = 350;
const EXIT_TRANSITION_MS = 420;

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

    let imageSettled = image.complete;
    let minimumElapsed = false;
    let dismissed = false;
    let exitTimer: ReturnType<typeof setTimeout> | undefined;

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
      document.documentElement.classList.add("shell-startup-revealing");
      overlay.setAttribute("data-active", "false");
      overlay.setAttribute("aria-hidden", "true");
      exitTimer = setTimeout(() => {
        document.documentElement.classList.remove("shell-startup-loading");
        document.documentElement.classList.remove("shell-startup-revealing");
      }, EXIT_TRANSITION_MS);
    };

    function maybeDismiss() {
      const root = document.documentElement;
      if (startupSurfaceReady({
        accessState: root.getAttribute(SHELL_ACCESS_STATE_ATTRIBUTE),
        imageSettled,
        minimumElapsed,
        modulesState: root.getAttribute(SHELL_MODULES_STATE_ATTRIBUTE),
      })) {
        dismiss();
      }
    }

    image.addEventListener("load", markImageSettled);
    image.addEventListener("error", markImageSettled);
    const readinessObserver = new MutationObserver(maybeDismiss);
    readinessObserver.observe(document.documentElement, {
      attributeFilter: [SHELL_ACCESS_STATE_ATTRIBUTE, SHELL_MODULES_STATE_ATTRIBUTE],
      attributes: true,
    });

    if (image.complete) {
      markImageSettled();
    }

    const minimumTimer = setTimeout(() => {
      minimumElapsed = true;
      maybeDismiss();
    }, MINIMUM_VISIBLE_MS);

    return () => {
      image.removeEventListener("load", markImageSettled);
      image.removeEventListener("error", markImageSettled);
      readinessObserver.disconnect();
      clearTimeout(minimumTimer);
      if (exitTimer) {
        clearTimeout(exitTimer);
      }
      document.documentElement.classList.remove("shell-startup-loading");
      document.documentElement.classList.remove("shell-startup-revealing");
    };
  }, []);

  return (
    <div
      ref={overlayRef}
      className="shell-startup-splash"
      data-active="true"
      data-image-ready="false"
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
