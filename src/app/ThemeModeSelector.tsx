"use client";

import { useEffect, useState } from "react";
import * as Select from "@radix-ui/react-select";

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
}: {
  defaultMode: ThemeMode;
  enabled: boolean;
}) {
  const [mode, setMode] = useState<ThemeMode>(normalizeThemeMode(defaultMode));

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

  return (
    <div className="shell-theme-selector" data-enabled={enabled ? "true" : "false"}>
      <label className="shell-theme-selector__label" htmlFor="shell-theme-selector-trigger">
        Theme
      </label>
      <Select.Root value={mode} onValueChange={handleModeChange} disabled={!enabled}>
        <Select.Trigger
          id="shell-theme-selector-trigger"
          className="shell-theme-selector__trigger"
          aria-label="Theme mode"
        >
          <Select.Value />
          <Select.Icon className="shell-theme-selector__icon">▾</Select.Icon>
        </Select.Trigger>
        <Select.Portal>
          <Select.Content className="shell-theme-selector__content" position="popper" sideOffset={6}>
            <Select.Viewport className="shell-theme-selector__viewport">
              <Select.Item className="shell-theme-selector__item" value="auto">
                <Select.ItemText>Auto (System)</Select.ItemText>
              </Select.Item>
              <Select.Item className="shell-theme-selector__item" value="light">
                <Select.ItemText>Light</Select.ItemText>
              </Select.Item>
              <Select.Item className="shell-theme-selector__item" value="dark">
                <Select.ItemText>Dark</Select.ItemText>
              </Select.Item>
            </Select.Viewport>
          </Select.Content>
        </Select.Portal>
      </Select.Root>
      {!enabled ? (
        <p className="shell-theme-selector__hint">Theme package missing light/dark variants.</p>
      ) : null}
    </div>
  );
}
