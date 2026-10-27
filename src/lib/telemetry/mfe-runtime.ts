"use client";

export type MfeBuildInfo = {
  moduleKey: string;
  moduleVersion?: string;
  buildVersion?: string;
  buildCommit?: string;
  buildTimestamp?: string;
  buildMode?: string;
};

export type MfeRuntimeErrorReporter = (
  error: unknown,
  context?: Record<string, unknown>,
) => void;

const buildInfoByModuleKey = new Map<string, MfeBuildInfo>();
let activeErrorReporter: MfeRuntimeErrorReporter | null = null;

function normalizedModuleKey(value: string): string {
  return value.trim().toLowerCase();
}

export function registerMfeBuildInfo(buildInfo: MfeBuildInfo): void {
  const key = normalizedModuleKey(buildInfo.moduleKey);
  if (!key) return;
  buildInfoByModuleKey.set(key, {
    ...buildInfo,
    moduleKey: buildInfo.moduleKey.trim(),
  });
}

export function getMfeBuildInfo(moduleKey: string): MfeBuildInfo | null {
  const key = normalizedModuleKey(moduleKey);
  return key ? buildInfoByModuleKey.get(key) ?? null : null;
}

export function installMfeRuntimeErrorReporter(
  reporter: MfeRuntimeErrorReporter,
): () => void {
  activeErrorReporter = reporter;
  return () => {
    if (activeErrorReporter === reporter) {
      activeErrorReporter = null;
    }
  };
}

export function reportMfeRuntimeError(
  error: unknown,
  context?: Record<string, unknown>,
): boolean {
  if (!activeErrorReporter) return false;
  activeErrorReporter(error, context);
  return true;
}
