"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { formatShellUiText, getShellUiText, type ShellUiTextOverrides } from "./shellUiText";

export type WidgetDockPosition = "top-right" | "top-left" | "bottom-right" | "bottom-left";
export type WidgetDockDirection = "vertical" | "horizontal";

const STORAGE_KEY = "suncoast:cms:widget-dock-open";
const EVENT_NAME = "shell-widget-dock:set-notification-count";
const WIDGET_ANIMATION_DURATION_MS = 220;

type WidgetAnimationPhase = "open" | "opening" | "closing" | "closed";

function normalizePosition(value: string | null | undefined): WidgetDockPosition {
  const normalized = (value ?? "").trim().toLowerCase();
  if (
    normalized === "top-right" ||
    normalized === "top-left" ||
    normalized === "bottom-right" ||
    normalized === "bottom-left"
  ) {
    return normalized;
  }
  return "top-right";
}

function normalizeDirection(value: string | null | undefined): WidgetDockDirection {
  const normalized = (value ?? "").trim().toLowerCase();
  if (normalized === "horizontal") {
    return "horizontal";
  }
  return "vertical";
}

function normalizeNotificationCount(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) {
    return Math.max(0, Math.floor(value));
  }
  if (typeof value === "string") {
    const parsed = Number.parseInt(value, 10);
    if (Number.isFinite(parsed)) {
      return Math.max(0, parsed);
    }
  }
  return 0;
}

export default function FloatingWidgetDock({
  position,
  direction,
  accessory,
  children,
  languageTag,
  uiText: uiTextOverrides,
}: {
  position: string | null | undefined;
  direction: string | null | undefined;
  accessory?: ReactNode;
  children: ReactNode;
  languageTag?: string | null;
  uiText?: ShellUiTextOverrides | null;
}) {
  const resolvedPosition = normalizePosition(position);
  const resolvedDirection = normalizeDirection(direction);
  const [open, setOpen] = useState(true);
  const [widgetsVisible, setWidgetsVisible] = useState(true);
  const [widgetAnimationPhase, setWidgetAnimationPhase] = useState<WidgetAnimationPhase>("open");
  const [notificationCount, setNotificationCount] = useState(0);
  const [portalReady, setPortalReady] = useState(false);
  const dockRef = useRef<HTMLDivElement | null>(null);
  const uiText = useMemo(
    () => getShellUiText(languageTag, uiTextOverrides),
    [languageTag, uiTextOverrides],
  );
  // Keep profile accessory at the outer browser edge for each dock corner.
  const isRightEdgeDock =
    resolvedPosition === "top-right" || resolvedPosition === "bottom-right";
  const toggleLabel = open ? uiText.dockToggleCollapse : uiText.dockToggleExpand;
  const notificationLabel =
    notificationCount > 0
      ? formatShellUiText(uiText.dockNotificationsCount, { count: notificationCount })
      : uiText.dockNotificationsNone;
  const badgeLabel = useMemo(() => {
    if (notificationCount <= 0) {
      return "";
    }
    if (notificationCount > 99) {
      return "99+";
    }
    return String(notificationCount);
  }, [notificationCount]);

  useEffect(() => {
    setPortalReady(true);
  }, []);

  useEffect(() => {
    const persisted = window.localStorage.getItem(STORAGE_KEY);
    if (persisted === "false") {
      setOpen(false);
      setWidgetsVisible(false);
      setWidgetAnimationPhase("closed");
      return;
    }
    setOpen(true);
    setWidgetsVisible(true);
    setWidgetAnimationPhase("open");
  }, []);

  useEffect(() => {
    window.localStorage.setItem(STORAGE_KEY, open ? "true" : "false");
  }, [open]);

  useEffect(() => {
    if (open) {
      setWidgetsVisible(true);
      setWidgetAnimationPhase("opening");
      const frame = window.requestAnimationFrame(() => {
        setWidgetAnimationPhase("open");
      });
      return () => {
        window.cancelAnimationFrame(frame);
      };
    }

    setWidgetAnimationPhase("closing");
    const timeout = window.setTimeout(() => {
      setWidgetsVisible(false);
      setWidgetAnimationPhase("closed");
    }, WIDGET_ANIMATION_DURATION_MS);
    return () => {
      window.clearTimeout(timeout);
    };
  }, [open]);

  useEffect(() => {
    const handleNotificationUpdate = (event: Event) => {
      const customEvent = event as CustomEvent<{ count?: number | string }>;
      setNotificationCount(normalizeNotificationCount(customEvent.detail?.count));
    };
    window.addEventListener(EVENT_NAME, handleNotificationUpdate as EventListener);
    return () => {
      window.removeEventListener(EVENT_NAME, handleNotificationUpdate as EventListener);
    };
  }, []);

  useEffect(() => {
    if (!open) {
      return;
    }

    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Element)) {
        return;
      }
      if (target.closest(".shell-theme-selector__content")) {
        return;
      }
      if (dockRef.current && !dockRef.current.contains(target)) {
        setOpen(false);
      }
    };

    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
      }
    };

    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleEscape);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleEscape);
    };
  }, [open]);

  const dockFrame = (
    <div
      className="shell-widget-dock__frame"
      data-position={resolvedPosition}
      data-direction={resolvedDirection}
      data-open={open ? "true" : "false"}
    >
      <div className="shell-widget-dock__toggle-shell">
        <button
          type="button"
          className="shell-widget-dock__toggle"
          aria-label={toggleLabel}
          aria-describedby="shell-widget-dock-description"
          aria-expanded={open}
          title={toggleLabel}
          onClick={() => setOpen((current) => !current)}
        >
          <svg
            className="shell-widget-dock__toggle-icon"
            viewBox="0 0 24 24"
            fill="none"
            xmlns="http://www.w3.org/2000/svg"
            aria-hidden="true"
          >
            <rect x="4" y="4" width="6" height="6" rx="1.5" stroke="currentColor" strokeWidth="1.6" />
            <rect x="14" y="4" width="6" height="6" rx="1.5" stroke="currentColor" strokeWidth="1.6" />
            <rect x="4" y="14" width="6" height="6" rx="1.5" stroke="currentColor" strokeWidth="1.6" />
            <rect x="14" y="14" width="6" height="6" rx="1.5" stroke="currentColor" strokeWidth="1.6" />
          </svg>
          <span
            id="shell-widget-dock-notification-anchor"
            className="shell-widget-dock__notification-anchor"
            data-count={badgeLabel}
            aria-label={notificationLabel}
            title={notificationLabel}
            aria-live="polite"
          >
            {badgeLabel}
          </span>
        </button>
      </div>
      <span id="shell-widget-dock-description" className="shell-visually-hidden">
        {uiText.dockDescription}
      </span>
      {widgetsVisible ? (
        <div
          className="shell-widget-dock__widgets"
          data-phase={widgetAnimationPhase}
          aria-hidden={open ? "false" : "true"}
        >
          {children}
        </div>
      ) : null}
    </div>
  );

  const dockAccessory = accessory ? <div className="shell-widget-dock__accessory">{accessory}</div> : null;

  const dock = (
    <div
      ref={dockRef}
      className="shell-widget-dock"
      data-position={resolvedPosition}
    >
      <div
        className="shell-widget-dock__cluster"
        data-position={resolvedPosition}
        style={{ flexDirection: "row", direction: "ltr" }}
      >
        {isRightEdgeDock ? (
          <>
            {dockFrame}
            {dockAccessory}
          </>
        ) : (
          <>
            {dockAccessory}
            {dockFrame}
          </>
        )}
      </div>
      <span
        className="shell-visually-hidden"
        aria-live="polite"
      >
        {notificationCount > 0 ? notificationLabel : ""}
      </span>
    </div>
  );

  if (!portalReady || typeof document === "undefined") {
    return null;
  }

  return createPortal(dock, document.body);
}
