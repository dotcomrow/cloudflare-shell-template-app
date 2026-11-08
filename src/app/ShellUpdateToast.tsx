"use client";

import type { UpdateSnapshot } from "@dotcomrow/shell-contract";
import { useEffect, useRef } from "react";
import {
  getShellUpdateBlockingReason,
  subscribeToShellDirtyState,
} from "@lib/cms/modules/shell-dirty-state";
import { createShellToastService } from "@lib/cms/modules/shell-toast-service";
import { createShellUpdateService } from "@lib/cms/modules/shell-update-service";

const UPDATE_TOAST_KEY = "shell-update";

type ReleaseMetadata = {
  version: string;
  summary?: string;
  commits: Array<{
    shortSha?: string;
    summary: string;
  }>;
};

function displayAvailableVersion(snapshot: UpdateSnapshot): string | undefined {
  const version = snapshot.availableVersion?.trim();
  return version && version !== "pending-service-worker" ? version : undefined;
}

async function fetchReleaseMetadata(url: string): Promise<ReleaseMetadata> {
  const target = new URL(url, window.location.origin);
  if (target.origin !== window.location.origin) throw new Error("Release metadata must use the application origin.");
  const response = await fetch(target, {
    method: "GET",
    cache: "no-store",
    credentials: "same-origin",
    headers: { accept: "application/json" },
  });
  if (!response.ok) throw new Error(`Release notes returned HTTP ${response.status}.`);
  const payload = await response.json() as Record<string, unknown>;
  const version = typeof payload.version === "string" ? payload.version.trim() : "";
  const commits = Array.isArray(payload.commits)
    ? payload.commits.flatMap((entry) => {
      if (!entry || typeof entry !== "object") return [];
      const candidate = entry as Record<string, unknown>;
      const summary = typeof candidate.summary === "string" ? candidate.summary.trim() : "";
      if (!summary) return [];
      return [{
        summary,
        ...(typeof candidate.shortSha === "string" ? { shortSha: candidate.shortSha } : {}),
      }];
    })
    : [];
  if (!version) throw new Error("Release metadata does not include a version.");
  return {
    version,
    ...(typeof payload.summary === "string" && payload.summary.trim()
      ? { summary: payload.summary.trim() }
      : {}),
    commits,
  };
}

function releaseNotesBody(metadata: ReleaseMetadata): string {
  const lines = metadata.commits.slice(0, 6).map((commit) => (
    `• ${commit.summary}${commit.shortSha ? ` (${commit.shortSha})` : ""}`
  ));
  if (metadata.commits.length > lines.length) {
    lines.push(`• ${metadata.commits.length - lines.length} more change(s) in this build`);
  }
  return [metadata.summary, lines.length > 0 ? `Changes:\n${lines.join("\n")}` : undefined]
    .filter(Boolean)
    .join("\n\n")
    .slice(0, 1000);
}

function updateEngagesToast(snapshot: UpdateSnapshot): boolean {
  return snapshot.state === "available"
    || snapshot.state === "downloading"
    || snapshot.state === "ready"
    || snapshot.state === "activating";
}

function toastContent(snapshot: UpdateSnapshot, blockingReason?: string) {
  const availableVersion = displayAvailableVersion(snapshot);
  if (snapshot.state === "downloading") {
    return {
      tone: "info" as const,
      subject: "Preparing shell update",
      body: "The new shell is downloading in the background.",
      actions: [],
    };
  }
  if (snapshot.state === "activating") {
    return {
      tone: "info" as const,
      subject: "Applying shell update",
      body: "The new shell is being activated. This window will refresh shortly.",
      actions: [],
    };
  }
  if (snapshot.state === "failed") {
    return {
      tone: "error" as const,
      subject: "Shell update failed",
      body: snapshot.errorMessage || "The shell update could not be completed.",
      actions: [{ id: "retry", label: "Retry", appearance: "primary" as const, dismissOnSelect: false }],
    };
  }
  return {
    tone: blockingReason ? "warning" as const : "info" as const,
    subject: availableVersion ? `Shell update ${availableVersion} available` : "Shell update available",
    body: blockingReason
      ? `Finish the current work before applying this update. ${blockingReason}`
      : availableVersion
        ? `Version ${availableVersion} is ready to install. Current version: ${snapshot.currentVersion}.`
        : "A new version of the application shell is ready to install.",
    actions: [
      ...(snapshot.releaseNotesUrl ? [{
        id: "details",
        label: "What’s new",
        dismissOnSelect: false,
      }] : []),
      { id: "later", label: "Later" },
      {
        id: "apply",
        label: "Apply update",
        appearance: "primary" as const,
        dismissOnSelect: false,
        ...(blockingReason ? { disabled: true } : {}),
      },
    ],
  };
}

export default function ShellUpdateToast({ currentVersion }: { currentVersion: string }) {
  const toastIdRef = useRef<string | null>(null);
  const snapshotRef = useRef<UpdateSnapshot>({ state: "idle", currentVersion, mandatory: false });
  const engagedRef = useRef(false);
  const deferredRef = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    const updateService = createShellUpdateService({
      currentVersion,
      signal: controller.signal,
      getBlockingReason: getShellUpdateBlockingReason,
    });
    const toastService = createShellToastService({ ownerId: "shell:update", signal: controller.signal });

    const dismissToast = async () => {
      const toastId = toastIdRef.current;
      toastIdRef.current = null;
      if (toastId) await toastService.dismiss(toastId);
    };

    const showActionError = async (message: string) => {
      const toastId = toastIdRef.current;
      if (!toastId) return;
      await toastService.update(toastId, {
        tone: "error",
        subject: "Shell update failed",
        body: message,
        actions: [{ id: "retry", label: "Retry", appearance: "primary", dismissOnSelect: false }],
        persistent: true,
        ariaLive: "assertive",
      });
    };

    const handleAction = async (actionId: string) => {
      if (actionId === "later") {
        deferredRef.current = true;
        toastIdRef.current = null;
        await updateService.defer();
        return;
      }
      if (actionId === "retry") {
        deferredRef.current = false;
        const toastId = toastIdRef.current;
        if (toastId) {
          await toastService.update(toastId, {
            tone: "info",
            subject: "Checking for shell update",
            body: "Looking for the latest shell version...",
            actions: [],
            persistent: true,
            ariaLive: "polite",
          });
        }
        const checked = await updateService.check();
        if (!checked.ok) await showActionError(checked.error.message || "Unable to check for the shell update.");
        return;
      }
      if (actionId === "details") {
        const toastId = toastIdRef.current;
        const releaseNotesUrl = snapshotRef.current.releaseNotesUrl;
        if (!toastId || !releaseNotesUrl) return;
        await toastService.update(toastId, {
          tone: "info",
          subject: "Loading release notes",
          body: "Retrieving the changes included in this shell build...",
          actions: [],
          persistent: true,
          ariaLive: "polite",
        });
        try {
          const metadata = await fetchReleaseMetadata(releaseNotesUrl);
          const blockingReason = getShellUpdateBlockingReason();
          await toastService.update(toastId, {
            tone: blockingReason ? "warning" : "info",
            subject: `What’s new in ${metadata.version}`,
            body: releaseNotesBody(metadata),
            actions: [
              { id: "back", label: "Back", dismissOnSelect: false },
              { id: "later", label: "Later" },
              {
                id: "apply",
                label: "Apply update",
                appearance: "primary",
                dismissOnSelect: false,
                ...(blockingReason ? { disabled: true } : {}),
              },
            ],
            persistent: true,
            ariaLive: "polite",
          });
        } catch (error) {
          const blockingReason = getShellUpdateBlockingReason();
          await toastService.update(toastId, {
            tone: "warning",
            subject: "Release notes unavailable",
            body: error instanceof Error ? error.message : "Unable to load release notes.",
            actions: [
              { id: "back", label: "Back", dismissOnSelect: false },
              { id: "later", label: "Later" },
              {
                id: "apply",
                label: "Apply update",
                appearance: "primary",
                dismissOnSelect: false,
                ...(blockingReason ? { disabled: true } : {}),
              },
            ],
            persistent: true,
            ariaLive: "polite",
          });
        }
        return;
      }
      if (actionId === "back") {
        const toastId = toastIdRef.current;
        if (!toastId) return;
        await toastService.update(toastId, {
          ...toastContent(snapshotRef.current, getShellUpdateBlockingReason()),
          persistent: true,
          ariaLive: "polite",
        });
        return;
      }
      if (actionId !== "apply" || getShellUpdateBlockingReason()) return;
      deferredRef.current = false;

      const toastId = toastIdRef.current;
      if (toastId) {
        await toastService.update(toastId, {
          tone: "info",
          subject: "Preparing shell update",
          body: "The new shell is downloading in the background.",
          actions: [],
          persistent: true,
          ariaLive: "polite",
        });
      }
      const prepared = await updateService.prepare();
      if (!prepared.ok) {
        await showActionError(prepared.error.message || "Unable to prepare the shell update.");
        return;
      }
      if (prepared.value.state !== "ready") {
        await showActionError("No prepared shell update is ready to apply.");
        return;
      }
      const activated = await updateService.activate({ reload: true });
      if (!activated.ok) await showActionError(activated.error.message || "Unable to apply the shell update.");
    };

    const syncToast = async (snapshot: UpdateSnapshot) => {
      snapshotRef.current = snapshot;
      if (deferredRef.current && (snapshot.state === "available" || snapshot.state === "ready")) {
        await dismissToast();
        return;
      }
      if (updateEngagesToast(snapshot)) engagedRef.current = true;
      if (snapshot.state === "idle") {
        engagedRef.current = false;
        deferredRef.current = false;
        await dismissToast();
        return;
      }
      if (snapshot.state === "checking" || (snapshot.state === "failed" && !engagedRef.current)) return;
      if (!updateEngagesToast(snapshot) && snapshot.state !== "failed") return;

      const content = toastContent(snapshot, getShellUpdateBlockingReason());
      const toastId = toastIdRef.current;
      if (toastId) {
        const updated = await toastService.update(toastId, {
          ...content,
          persistent: true,
          ariaLive: snapshot.state === "failed" ? "assertive" : "polite",
        });
        if (updated.ok) return;
        toastIdRef.current = null;
      }
      const shown = await toastService.show({
        ...content,
        persistent: true,
        dedupeKey: UPDATE_TOAST_KEY,
        ariaLive: snapshot.state === "failed" ? "assertive" : "polite",
      }, {
        signal: controller.signal,
        onAction: ({ actionId }) => handleAction(actionId),
      });
      if (shown.ok) toastIdRef.current = shown.value.id;
    };

    const initial = updateService.getSnapshot();
    void syncToast(initial);
    const unsubscribeUpdates = updateService.subscribe((snapshot) => void syncToast(snapshot));
    const unsubscribeDirtyState = subscribeToShellDirtyState(() => void syncToast(snapshotRef.current));
    const unsubscribeToasts = toastService.subscribe((toasts) => {
      const currentId = toastIdRef.current;
      if (currentId && !toasts.some((toast) => toast.id === currentId)) toastIdRef.current = null;
    });

    return () => {
      unsubscribeUpdates();
      unsubscribeDirtyState();
      unsubscribeToasts();
      controller.abort();
    };
  }, [currentVersion]);

  return null;
}
