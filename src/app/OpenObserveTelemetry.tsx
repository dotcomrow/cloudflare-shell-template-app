"use client";

import { useEffect, useMemo } from "react";
import { openobserveLogs, type LogsInitConfiguration } from "@openobserve/browser-logs";
import { openobserveRum, type RumInitConfiguration } from "@openobserve/browser-rum";
import { ensureSuncoastAuth } from "@lib/auth/runtime";
import type { AuthProfile, AuthRuntimeConfig, AuthState } from "@lib/auth/types";
import { createClientLogger } from "@lib/cms/logging";

type OpenObserveTelemetryProps = {
  authConfig: AuthRuntimeConfig;
  config: Record<string, unknown>;
  logsEndpoint: string;
  rumEndpoint: string;
};

type OpenObserveUser = {
  id: string;
  name?: string;
  email?: string;
};

type OpenObserveProxyOptions = {
  path?: string;
  parameters?: string;
};

const log = createClientLogger("openobserve-telemetry");

type WindowWithOpenObserve = Window & {
  OO_LOGS?: typeof openobserveLogs;
  OO_RUM?: typeof openobserveRum;
  openobserveLogs?: typeof openobserveLogs;
  openobserveRum?: typeof openobserveRum;
};

function asNonEmptyString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function asNumberInRange(value: unknown, fallback: number, min: number, max: number): number {
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(parsed)) {
    return fallback;
  }
  return Math.max(min, Math.min(max, parsed));
}

function asBoolean(value: unknown, fallback: boolean): boolean {
  if (typeof value === "boolean") {
    return value;
  }
  if (typeof value !== "string") {
    return fallback;
  }
  const normalized = value.trim().toLowerCase();
  if (["1", "true", "yes", "on"].includes(normalized)) {
    return true;
  }
  if (["0", "false", "no", "off"].includes(normalized)) {
    return false;
  }
  return fallback;
}

function sanitizeSdkConfig(config: Record<string, unknown>): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(config)) {
    if (!key || key.startsWith("__")) {
      continue;
    }
    if (
      key === "endpoint" ||
      key === "ingestUrl" ||
      key === "ingest_url" ||
      key === "endpointUrl" ||
      key === "url" ||
      key === "logsEndpoint" ||
      key === "logsIngestUrl" ||
      key === "logs_ingest_url" ||
      key === "logsEndpointUrl" ||
      key === "logsUrl" ||
      key === "logsScriptUrl" ||
      key === "browserLogsScriptUrl" ||
      key === "openObserveLogsScriptUrl"
    ) {
      continue;
    }
    if (value === undefined || value === null) {
      continue;
    }
    result[key] = value;
  }
  return result;
}

function buildOpenObserveProxy(
  rumEndpoint: string,
  logsEndpoint: string,
  site: string,
): (options: OpenObserveProxyOptions) => string {
  return ({ path = "", parameters = "" }: OpenObserveProxyOptions): string => {
    const targetPath = path.trim();
    const target = parameters ? `${targetPath}?${parameters}` : targetPath;
    const localEndpoint = /\/logs(?:$|[/?#])/.test(targetPath) ? logsEndpoint : rumEndpoint;
    const separator = localEndpoint.includes("?") ? "&" : "?";
    const siteQuery = site ? `&o2site=${encodeURIComponent(site)}` : "";
    return `${localEndpoint}${separator}o2forward=${encodeURIComponent(target)}${siteQuery}`;
  };
}

function buildRumConfig(
  config: Record<string, unknown>,
  rumEndpoint: string,
  logsEndpoint: string,
): RumInitConfiguration | null {
  const sanitized = sanitizeSdkConfig(config);
  const clientToken = asNonEmptyString(sanitized.clientToken);
  const applicationId = asNonEmptyString(sanitized.applicationId);
  const site = asNonEmptyString(sanitized.site);
  if (!clientToken || !applicationId || !site) {
    return null;
  }

  return {
    ...sanitized,
    applicationId,
    clientToken,
    site,
    proxy: buildOpenObserveProxy(rumEndpoint, logsEndpoint, site),
    trackResources: asBoolean(sanitized.trackResources, true),
    trackLongTasks: asBoolean(sanitized.trackLongTasks, true),
    trackUserInteractions: asBoolean(sanitized.trackUserInteractions, true),
    sessionSampleRate: asNumberInRange(sanitized.sessionSampleRate, 100, 0, 100),
    sessionReplaySampleRate: asNumberInRange(sanitized.sessionReplaySampleRate, 100, 0, 100),
    defaultPrivacyLevel: asNonEmptyString(sanitized.defaultPrivacyLevel) || "allow",
    silentMultipleInit: true,
  } as RumInitConfiguration;
}

function buildLogsConfig(
  config: Record<string, unknown>,
  rumEndpoint: string,
  logsEndpoint: string,
): LogsInitConfiguration | null {
  const sanitized = sanitizeSdkConfig(config);
  const clientToken = asNonEmptyString(sanitized.clientToken);
  const site = asNonEmptyString(sanitized.site);
  if (!clientToken || !site) {
    return null;
  }

  return {
    ...sanitized,
    clientToken,
    site,
    proxy: buildOpenObserveProxy(rumEndpoint, logsEndpoint, site),
    forwardErrorsToLogs: asBoolean(sanitized.forwardErrorsToLogs, true),
    sessionSampleRate: asNumberInRange(sanitized.sessionSampleRate, 100, 0, 100),
    silentMultipleInit: true,
  } as LogsInitConfiguration;
}

function userFromProfile(profile: AuthProfile | null | undefined): OpenObserveUser | null {
  if (!profile) {
    return null;
  }
  const id =
    asNonEmptyString(profile.sub) ||
    asNonEmptyString(profile.email) ||
    asNonEmptyString(profile.preferredUsername);
  if (!id) {
    return null;
  }

  const user: OpenObserveUser = { id };
  const name = asNonEmptyString(profile.name) || asNonEmptyString(profile.preferredUsername);
  const email = asNonEmptyString(profile.email);
  if (name) {
    user.name = name;
  }
  if (email) {
    user.email = email;
  }
  return user;
}

function applyUserContext(state: AuthState): void {
  const user = state.isAuthenticated ? userFromProfile(state.profile) : null;
  try {
    if (user) {
      openobserveRum.setUser(user);
      openobserveLogs.setUser(user);
      return;
    }
    openobserveRum.clearUser();
    openobserveLogs.clearUser();
  } catch {
    log.warn("user_context_update_failed");
  }
}

export default function OpenObserveTelemetry({
  authConfig,
  config,
  logsEndpoint,
  rumEndpoint,
}: OpenObserveTelemetryProps) {
  const configKey = useMemo(
    () => JSON.stringify({ config, logsEndpoint, rumEndpoint }),
    [config, logsEndpoint, rumEndpoint],
  );

  useEffect(() => {
    const rumConfig = buildRumConfig(config, rumEndpoint, logsEndpoint);
    const logsConfig = buildLogsConfig(config, rumEndpoint, logsEndpoint);
    if (!rumConfig || !logsConfig) {
      log.warn("sdk_init_skipped_missing_config", {
        hasRumConfig: Boolean(rumConfig),
        hasLogsConfig: Boolean(logsConfig),
      });
      return undefined;
    }

    try {
      const openObserveWindow = window as WindowWithOpenObserve;
      openObserveWindow.openobserveRum = openobserveRum;
      openObserveWindow.OO_RUM = openobserveRum;
      openObserveWindow.openobserveLogs = openobserveLogs;
      openObserveWindow.OO_LOGS = openobserveLogs;
      openobserveRum.init(rumConfig);
      openobserveLogs.init(logsConfig);
      openobserveRum.startSessionReplayRecording();
      log.info("sdk_initialized");
    } catch {
      log.warn("sdk_init_failed");
    }

    const auth = ensureSuncoastAuth(authConfig);
    applyUserContext(auth.getState());
    return auth.subscribe((state) => {
      applyUserContext(state);
    });
  }, [authConfig, config, configKey, logsEndpoint, rumEndpoint]);

  return null;
}
