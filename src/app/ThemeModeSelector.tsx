"use client";

import { useEffect, useRef, useState } from "react";
import * as Select from "@radix-ui/react-select";
import { getBrowserLanguageTag, getShellUiText } from "./shellUiText";

type ThemeMode = "auto" | "light" | "dark";

const STORAGE_KEY = "suncoast:cms:theme-mode";
const LIGHT_STYLE_ID = "cms-theme-css-light";
const DARK_STYLE_ID = "cms-theme-css-dark";

function normalizeThemeMode(value: string | null | undefined): ThemeMode {
  const normalized = (value ?? "").trim().toLowerCase();
  if (normalized === "light" || normalized === "dark") {
    return normalized;
  }
  return "auto";
}

function resolveThemeMedia(mode: ThemeMode): { light: string; dark: string } {
  if (mode === "light") {
    return { light: "all", dark: "not all" };
  }
  if (mode === "dark") {
    return { light: "not all", dark: "all" };
  }
  return { light: "all", dark: "(prefers-color-scheme: dark)" };
}

function applyThemeMode(mode: ThemeMode): void {
  const lightStyle = document.getElementById(LIGHT_STYLE_ID) as HTMLStyleElement | null;
  const darkStyle = document.getElementById(DARK_STYLE_ID) as HTMLStyleElement | null;
  const html = document.documentElement;

  if (!lightStyle && !darkStyle) {
    html.dataset.themeMode = mode;
    return;
  }

  if (!lightStyle && darkStyle) {
    darkStyle.media = "all";
    html.dataset.themeMode = mode;
    return;
  }
  if (lightStyle && !darkStyle) {
    lightStyle.media = "all";
    html.dataset.themeMode = mode;
    return;
  }

  const media = resolveThemeMedia(mode);
  if (lightStyle) {
    lightStyle.media = media.light;
  }
  if (darkStyle) {
    darkStyle.media = media.dark;
  }
  html.dataset.themeMode = mode;
}

export default function ThemeModeSelector({
  defaultMode,
  enabled,
  nonce,
}: {
  defaultMode: ThemeMode;
  enabled: boolean;
  nonce?: string;
}) {
  const [mode, setMode] = useState<ThemeMode>(normalizeThemeMode(defaultMode));
  const [open, setOpen] = useState(false);
  const [languageTag, setLanguageTag] = useState("en");
  const selectorRef = useRef<HTMLDivElement | null>(null);
  const uiText = getShellUiText(languageTag);
  const toggleLabel = open ? uiText.themeToggleClose : uiText.themeToggleOpen;

  useEffect(() => {
    setLanguageTag(getBrowserLanguageTag());
  }, []);

  useEffect(() => {
    const persisted = window.localStorage.getItem(STORAGE_KEY);
    const resolved =
      persisted === null ? normalizeThemeMode(defaultMode) : normalizeThemeMode(persisted);
    setMode(resolved);
    applyThemeMode(resolved);
  }, [defaultMode]);

  const handleModeChange = (value: string) => {
    if (!enabled) {
      return;
    }
    const nextMode = normalizeThemeMode(value);
    setMode(nextMode);
    window.localStorage.setItem(STORAGE_KEY, nextMode);
    applyThemeMode(nextMode);
  };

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
      if (selectorRef.current && !selectorRef.current.contains(target)) {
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

  return (
    <div
      ref={selectorRef}
      className="shell-theme-selector"
      data-enabled={enabled ? "true" : "false"}
      data-open={open ? "true" : "false"}
    >
      <button
        type="button"
        className="shell-theme-selector-toggle"
        aria-label={toggleLabel}
        aria-expanded={open}
        aria-controls="shell-theme-selector-panel"
        title={toggleLabel}
        onClick={() => setOpen((current) => !current)}
      >
        <svg
          className="shell-theme-selector-toggle__icon"
          viewBox="0 0 24 24"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          aria-hidden="true"
        >
          <path
            d="M12 3a9 9 0 1 0 9 9c0-.55-.45-1-1-1h-2.2a2.8 2.8 0 0 1-2.8-2.8V6a1 1 0 0 0-1-1h-2z"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle cx="7.5" cy="9" r="1.2" fill="currentColor" />
          <circle cx="9.5" cy="14.5" r="1" fill="currentColor" />
          <circle cx="14.5" cy="14.5" r="1" fill="currentColor" />
        </svg>
      </button>
      {open ? (
        <div id="shell-theme-selector-panel" className="shell-theme-selector-panel">
          <div className="shell-theme-selector-panel__header">
            <label className="shell-theme-selector__label" htmlFor="shell-theme-selector-trigger">
              {uiText.themePanelLabel}
            </label>
            <button
              type="button"
              className="shell-theme-selector-panel__close"
              aria-label={uiText.themePanelClose}
              title={uiText.themePanelClose}
              onClick={() => setOpen(false)}
            >
              {uiText.themePanelClose}
            </button>
          </div>
          <Select.Root value={mode} onValueChange={handleModeChange} disabled={!enabled}>
            <Select.Trigger
              id="shell-theme-selector-trigger"
              className="shell-theme-selector__trigger"
              aria-label={uiText.themeSelectLabel}
              aria-describedby="shell-theme-selector-help"
              title={uiText.themeSelectLabel}
            >
              <Select.Value />
              <Select.Icon className="shell-theme-selector__icon">v</Select.Icon>
            </Select.Trigger>
            <Select.Portal>
              <Select.Content className="shell-theme-selector__content" position="popper" sideOffset={6}>
                <Select.Viewport className="shell-theme-selector__viewport" nonce={nonce}>
                  <Select.Item className="shell-theme-selector__item" value="auto">
                    <Select.ItemText>{uiText.themeOptionAuto}</Select.ItemText>
                  </Select.Item>
                  <Select.Item className="shell-theme-selector__item" value="light">
                    <Select.ItemText>{uiText.themeOptionLight}</Select.ItemText>
                  </Select.Item>
                  <Select.Item className="shell-theme-selector__item" value="dark">
                    <Select.ItemText>{uiText.themeOptionDark}</Select.ItemText>
                  </Select.Item>
                </Select.Viewport>
              </Select.Content>
            </Select.Portal>
          </Select.Root>
          <p id="shell-theme-selector-help" className="shell-theme-selector__hint">
            {uiText.themeHelpText}
          </p>
          {!enabled ? (
            <p className="shell-theme-selector__hint">{uiText.themeMissingVariantsHint}</p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
