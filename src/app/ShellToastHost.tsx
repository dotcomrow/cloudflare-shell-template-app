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
import { useEffect, useRef, useState } from "react";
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

function toneGlyph(tone: ToastTone): string {
  if (tone === "success") return "✓";
  if (tone === "warning") return "!";
  if (tone === "error") return "×";
  if (tone === "info") return "i";
  return "•";
}

function ShellToastCard({ toast }: { toast: ToastSnapshot }) {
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
  }, [toast.durationMs, toast.id, toast.persistent, toast.updatedAt]);

  return (
    <article
      ref={cardRef}
      className="shell-toast"
      data-shell-toast-id={toast.id}
      data-tone={toast.tone}
      role={toast.ariaLive === "assertive" ? "alert" : "status"}
      aria-live={toast.ariaLive}
      aria-atomic="true"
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
  const [toasts, setToasts] = useState<ToastSnapshot[]>(() => getShellToastSnapshots());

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

  useEffect(() => subscribeToShellToastHost(setToasts), []);

  if (toasts.length === 0) return null;

  return (
    <section className="shell-toast-region" aria-label="Application notifications">
      {toasts.map((toast) => <ShellToastCard key={toast.id} toast={toast} />)}
    </section>
  );
}
