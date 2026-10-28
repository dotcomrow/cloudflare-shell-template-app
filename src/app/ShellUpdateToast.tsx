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

function updateEngagesToast(snapshot: UpdateSnapshot): boolean {
  return snapshot.state === "available"
    || snapshot.state === "downloading"
    || snapshot.state === "ready"
    || snapshot.state === "activating";
}

function toastContent(snapshot: UpdateSnapshot, blockingReason?: string) {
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
    subject: "Shell update available",
    body: blockingReason
      ? `Finish the current work before applying this update. ${blockingReason}`
      : "A new version of the application shell is ready to install.",
    actions: [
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
