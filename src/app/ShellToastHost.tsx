"use client";

import {
  SUNCOAST_SHELL_BROWSER_API_READY_EVENT,
  SUNCOAST_SHELL_CONTRACT_NAME,
  SUNCOAST_SHELL_CONTRACT_VERSION,
} from "@dotcomrow/shell-contract";
import type {
  SuncoastShellBrowserApiV1,
  ToastSnapshot,
  ToastTone,
} from "@dotcomrow/shell-contract";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  createShellToastService,
  dismissShellToast,
  getShellToastSnapshots,
  selectShellToastAction,
  subscribeToShellToastHost,
} from "@lib/cms/modules/shell-toast-service";

type ShellBrowserWindow = Window & {
  SuncoastShell?: SuncoastShellBrowserApiV1;
};

type PresentedToast = {
  toast: ToastSnapshot;
  exiting: boolean;
};

const TOAST_EXIT_FALLBACK_MS = 500;

function toneGlyph(tone: ToastTone): string {
  if (tone === "success") return "✓";
  if (tone === "warning") return "!";
  if (tone === "error") return "×";
  if (tone === "info") return "i";
  return "•";
}

function ShellToastCard({
  toast,
  exiting,
  onExited,
}: {
  toast: ToastSnapshot;
  exiting: boolean;
  onExited: (id: string) => void;
}) {
  const cardRef = useRef<HTMLElement | null>(null);
  const timerRef = useRef<number | null>(null);
  const remainingRef = useRef(toast.durationMs);
  const startedAtRef = useRef(0);

  useEffect(() => {
    const clearTimer = () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
    const pauseTimer = () => {
      if (timerRef.current === null) return;
      remainingRef.current = Math.max(0, remainingRef.current - (Date.now() - startedAtRef.current));
      clearTimer();
    };
    const startTimer = () => {
      clearTimer();
      if (toast.persistent || toast.durationMs <= 0 || document.visibilityState !== "visible") return;
      if (remainingRef.current <= 0) {
        dismissShellToast(toast.id, "expired");
        return;
      }
      startedAtRef.current = Date.now();
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        dismissShellToast(toast.id, "expired");
      }, remainingRef.current);
    };
    const handleVisibility = () => {
      if (document.visibilityState === "visible") startTimer();
      else pauseTimer();
    };
    const handleFocusOut = (event: FocusEvent) => {
      if (card?.contains(event.relatedTarget as Node | null)) return;
      startTimer();
    };

    if (exiting) {
      clearTimer();
      return;
    }
    remainingRef.current = toast.durationMs;
    startTimer();
    document.addEventListener("visibilitychange", handleVisibility);
    const card = cardRef.current;
    card?.addEventListener("mouseenter", pauseTimer);
    card?.addEventListener("mouseleave", startTimer);
    card?.addEventListener("focusin", pauseTimer);
    card?.addEventListener("focusout", handleFocusOut);

    return () => {
      clearTimer();
      document.removeEventListener("visibilitychange", handleVisibility);
      card?.removeEventListener("mouseenter", pauseTimer);
      card?.removeEventListener("mouseleave", startTimer);
      card?.removeEventListener("focusin", pauseTimer);
      card?.removeEventListener("focusout", handleFocusOut);
    };
  }, [exiting, toast.durationMs, toast.id, toast.persistent, toast.updatedAt]);

  useEffect(() => {
    if (!exiting) return;
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const handle = window.setTimeout(
      () => onExited(toast.id),
      reducedMotion ? 0 : TOAST_EXIT_FALLBACK_MS,
    );
    return () => window.clearTimeout(handle);
  }, [exiting, onExited, toast.id]);

  return (
    <article
      ref={cardRef}
      className="shell-toast"
      data-shell-toast-id={toast.id}
      data-tone={toast.tone}
      data-state={exiting ? "exiting" : "visible"}
      role={toast.ariaLive === "assertive" ? "alert" : "status"}
      aria-live={toast.ariaLive}
      aria-atomic="true"
      aria-hidden={exiting ? "true" : undefined}
      onAnimationEnd={() => {
        if (exiting) onExited(toast.id);
      }}
    >
      <div className="shell-toast__icon" aria-hidden="true">{toneGlyph(toast.tone)}</div>
      <div className="shell-toast__content">
        <p className="shell-toast__subject">{toast.subject}</p>
        {toast.body ? <p className="shell-toast__body">{toast.body}</p> : null}
        {toast.actions.length > 0 ? (
          <div className="shell-toast__actions">
            {toast.actions.map((action) => (
              <button
                key={action.id}
                type="button"
                className="shell-toast__button"
                data-appearance={action.appearance || "default"}
                disabled={action.disabled === true}
                onClick={() => void selectShellToastAction(toast.id, action.id)}
              >
                {action.label}
              </button>
            ))}
          </div>
        ) : null}
      </div>
      <button
        type="button"
        className="shell-toast__dismiss"
        aria-label={`Dismiss ${toast.subject}`}
        onClick={() => dismissShellToast(toast.id, "api")}
      >
        <span aria-hidden="true">×</span>
      </button>
    </article>
  );
}

export default function ShellToastHost() {
  const [toasts, setToasts] = useState<PresentedToast[]>(() => (
    getShellToastSnapshots().map((toast) => ({ toast, exiting: false }))
  ));

  const removeExitedToast = useCallback((id: string) => {
    setToasts((current) => current.filter((entry) => entry.toast.id !== id));
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const browserWindow = window as ShellBrowserWindow;
    const api: SuncoastShellBrowserApiV1 = {
      contract: {
        name: SUNCOAST_SHELL_CONTRACT_NAME,
        version: SUNCOAST_SHELL_CONTRACT_VERSION,
      },
      services: {
        toasts: createShellToastService({
          ownerId: "cms-page:browser",
          signal: controller.signal,
        }),
      },
    };
    browserWindow.SuncoastShell = api;
    window.dispatchEvent(new CustomEvent(SUNCOAST_SHELL_BROWSER_API_READY_EVENT, { detail: api }));

    return () => {
      controller.abort();
      if (browserWindow.SuncoastShell === api) delete browserWindow.SuncoastShell;
    };
  }, []);

  useEffect(() => subscribeToShellToastHost((snapshots) => {
    setToasts((current) => {
      const incoming = new Map(snapshots.map((toast) => [toast.id, toast]));
      const currentIds = new Set(current.map((entry) => entry.toast.id));
      return [
        ...current.map((entry) => {
          const updated = incoming.get(entry.toast.id);
          return updated
            ? { toast: updated, exiting: false }
            : { ...entry, exiting: true };
        }),
        ...snapshots
          .filter((toast) => !currentIds.has(toast.id))
          .map((toast) => ({ toast, exiting: false })),
      ];
    });
  }), []);

  if (toasts.length === 0) return null;

  return (
    <section className="shell-toast-region" aria-label="Application notifications">
      {toasts.map(({ toast, exiting }) => (
        <ShellToastCard
          key={toast.id}
          toast={toast}
          exiting={exiting}
          onExited={removeExitedToast}
        />
      ))}
    </section>
  );
}
