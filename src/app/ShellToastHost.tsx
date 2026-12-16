"use client";

import {
  SUNCOAST_SHELL_BROWSER_API_READY_EVENT,
  SUNCOAST_SHELL_CONTRACT_NAME,
  SUNCOAST_SHELL_CONTRACT_VERSION,
} from "@dotcomrow/shell-contract";
import type {
  SuncoastShellBrowserApiV1,
  ToastAction,
  ToastSnapshot,
  ToastTone,
} from "@dotcomrow/shell-contract";
import { resolveNotificationNavigation } from "../../worker/notification-delivery.js";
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
const FOREGROUND_TOAST_PRESENTATION_TIMEOUT_MS = 700;

function isDocumentForeground(): boolean {
  return document.visibilityState === "visible" && document.hasFocus();
}

function isToastPresented(id: string): boolean {
  if (!isDocumentForeground()) return false;
  const toast = Array.from(document.querySelectorAll<HTMLElement>("[data-shell-toast-id]"))
    .find((candidate) => candidate.dataset.shellToastId === id);
  if (!toast?.isConnected || toast.dataset.state !== "visible") return false;
  const style = window.getComputedStyle(toast);
  return style.display !== "none"
    && style.visibility !== "hidden"
    && toast.getClientRects().length > 0;
}

function waitForToastPresentation(id: string, signal: AbortSignal): Promise<boolean> {
  if (isToastPresented(id)) return Promise.resolve(true);

  return new Promise((resolve) => {
    let frame: number | null = null;
    let settled = false;
    const finish = (presented: boolean) => {
      if (settled) return;
      settled = true;
      if (frame !== null) window.cancelAnimationFrame(frame);
      window.clearTimeout(timeout);
      signal.removeEventListener("abort", handleAbort);
      resolve(presented);
    };
    const check = () => {
      if (isToastPresented(id)) {
        finish(true);
        return;
      }
      frame = window.requestAnimationFrame(check);
    };
    const handleAbort = () => finish(false);
    const timeout = window.setTimeout(
      () => finish(false),
      FOREGROUND_TOAST_PRESENTATION_TIMEOUT_MS,
    );
    signal.addEventListener("abort", handleAbort, { once: true });
    frame = window.requestAnimationFrame(check);
  });
}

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
      <div className="shell-toast__icon" aria-hidden="true">
        {toast.iconUrl ? (
          // Notification icons may be supplied by the platform notification engine.
          // eslint-disable-next-line @next/next/no-img-element
          <img className="shell-toast__icon-image" src={toast.iconUrl} alt="" />
        ) : toneGlyph(toast.tone)}
      </div>
      <div className="shell-toast__content">
        <p className="shell-toast__subject">{toast.subject}</p>
        {toast.body ? <p className="shell-toast__body">{toast.body}</p> : null}
        {toast.imageUrl ? (
          // Notification imagery is remote and intentionally retains its source dimensions.
          // eslint-disable-next-line @next/next/no-img-element
          <img className="shell-toast__image" src={toast.imageUrl} alt={toast.imageAlt || ""} />
        ) : null}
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

  useEffect(() => {
    if (!("serviceWorker" in navigator)) return undefined;
    const controller = new AbortController();
    const foregroundToasts = createShellToastService({
      ownerId: "shell:foreground-notifications",
      signal: controller.signal,
    });
    const handleMessage = async (event: MessageEvent) => {
      const message = event.data as Record<string, unknown> | null;
      if (!message || message.type !== "suncoast-shell:notification-received") return;
      const notification = message.notification as Record<string, unknown> | undefined;
      const acknowledge = (handled: boolean) => {
        event.ports[0]?.postMessage({ handled });
      };
      if (!notification || typeof notification.title !== "string") {
        acknowledge(false);
        return;
      }
      // iOS can retain a suspended standalone PWA as a visible WindowClient.
      // Never let that stale client suppress the native notification unless
      // its document is both visible and actually focused.
      if (!isDocumentForeground()) {
        acknowledge(false);
        return;
      }
      const notificationData = notification.data as Record<string, unknown> | undefined;
      const navigationKind = notificationData?.navigation_kind;
      const actions: ToastAction[] = Array.isArray(notification.actions)
        ? notification.actions.flatMap((candidate) => {
          if (!candidate || typeof candidate !== "object") return [];
          const action = candidate as Record<string, unknown>;
          if (
            typeof action.id !== "string"
            || typeof action.label !== "string"
            || typeof action.url !== "string"
          ) return [];
          return resolveNotificationNavigation(action.url, window.location.origin, navigationKind)
            ? [{ id: action.id, label: action.label, appearance: "default" as const }]
            : [];
        }).slice(0, 3)
        : [];
      const result = await foregroundToasts.show({
        tone: notification.tone === "success" || notification.tone === "warning" || notification.tone === "error" || notification.tone === "info"
          ? notification.tone
          : "info",
        subject: notification.title,
        ...(typeof notification.body === "string" ? { body: notification.body } : {}),
        ...(typeof notification.iconUrl === "string" ? { iconUrl: notification.iconUrl } : {}),
        ...(typeof notification.imageUrl === "string" ? { imageUrl: notification.imageUrl } : {}),
        ...(typeof notification.imageAlt === "string" ? { imageAlt: notification.imageAlt } : {}),
        actions,
        persistent: actions.length > 0,
        dedupeKey: typeof notification.tag === "string" ? notification.tag : undefined,
      }, {
        onAction: ({ actionId }) => {
          const selected = Array.isArray(notification.actions)
            ? notification.actions.find((candidate) => (
              candidate && typeof candidate === "object" && (candidate as Record<string, unknown>).id === actionId
            )) as Record<string, unknown> | undefined
            : undefined;
          const target = selected && typeof selected.url === "string" ? selected.url : undefined;
          if (!target) return;
          const navigation = resolveNotificationNavigation(target, window.location.origin, navigationKind);
          if (navigation) window.location.assign(navigation);
        },
      });
      if (!result.ok) {
        acknowledge(false);
        return;
      }

      // Only suppress the native notification after React has committed a
      // visibly laid-out toast. Accepting it into the toast store is not proof
      // that the user can see it, especially in an iOS standalone PWA.
      const presented = await waitForToastPresentation(result.value.id, controller.signal);
      const handled = presented && isDocumentForeground();
      if (!handled) dismissShellToast(result.value.id, "api");
      acknowledge(handled);
    };
    navigator.serviceWorker.addEventListener("message", handleMessage);
    return () => {
      navigator.serviceWorker.removeEventListener("message", handleMessage);
      controller.abort();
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
