"use client";

import type { UpdateService, UpdateSnapshot } from "@dotcomrow/shell-contract";
import { useEffect, useRef, useState } from "react";
import {
  getShellDirtyState,
  getShellUpdateBlockingReason,
  subscribeToShellDirtyState,
  type ShellDirtyState,
} from "@lib/cms/modules/shell-dirty-state";
import { createShellUpdateService } from "@lib/cms/modules/shell-update-service";

type ToastAction = "apply" | "later" | "retry" | null;

function updateKey(snapshot: UpdateSnapshot): string {
  return `${snapshot.currentVersion}:${snapshot.availableVersion || "pending"}`;
}

function updateInProgress(snapshot: UpdateSnapshot): boolean {
  return snapshot.state === "downloading" || snapshot.state === "activating";
}

function updateAvailable(snapshot: UpdateSnapshot): boolean {
  return snapshot.state === "available" || snapshot.state === "ready";
}

function shouldEngageToast(snapshot: UpdateSnapshot): boolean {
  return updateInProgress(snapshot) || updateAvailable(snapshot);
}

function updateTitle(snapshot: UpdateSnapshot): string {
  if (snapshot.state === "downloading") return "Preparing shell update";
  if (snapshot.state === "activating") return "Applying shell update";
  if (snapshot.state === "failed") return "Shell update failed";
  return "Shell update available";
}

function updateMessage(snapshot: UpdateSnapshot, blockingReason?: string): string {
  if (snapshot.state === "downloading") return "The new shell is downloading in the background.";
  if (snapshot.state === "activating") return "The new shell is being activated. This window will refresh shortly.";
  if (snapshot.state === "failed") return snapshot.errorMessage || "The shell update could not be completed.";
  if (blockingReason) return `Finish the current work before applying this update. ${blockingReason}`;
  return "A new version of the application shell is ready to install.";
}

export default function ShellUpdateToast({ currentVersion }: { currentVersion: string }) {
  const serviceRef = useRef<UpdateService | null>(null);
  const [snapshot, setSnapshot] = useState<UpdateSnapshot>({
    state: "idle",
    currentVersion,
    mandatory: false,
  });
  const [dirtyState, setDirtyState] = useState<ShellDirtyState>(() => getShellDirtyState());
  const [engaged, setEngaged] = useState(false);
  const [dismissedKey, setDismissedKey] = useState<string | null>(null);
  const [action, setAction] = useState<ToastAction>(null);
  const [actionError, setActionError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    const service = createShellUpdateService({
      currentVersion,
      signal: controller.signal,
      getBlockingReason: getShellUpdateBlockingReason,
    });
    serviceRef.current = service;

    const initial = service.getSnapshot();
    queueMicrotask(() => {
      if (controller.signal.aborted) return;
      setSnapshot(initial);
      setEngaged(shouldEngageToast(initial));
    });

    const unsubscribeUpdates = service.subscribe((next) => {
      setSnapshot(next);
      if (shouldEngageToast(next)) setEngaged(true);
      if (next.state === "idle") {
        setEngaged(false);
        setDismissedKey(null);
        setActionError("");
      }
    });
    const unsubscribeDirtyState = subscribeToShellDirtyState(setDirtyState);

    return () => {
      serviceRef.current = null;
      unsubscribeUpdates();
      unsubscribeDirtyState();
      controller.abort();
    };
  }, [currentVersion]);

  const blockingReason = dirtyState.dirty
    ? dirtyState.reason || "The application has unsaved work."
    : undefined;
  const key = updateKey(snapshot);
  const visible = engaged && dismissedKey !== key && snapshot.state !== "idle" && snapshot.state !== "checking";

  const deferUpdate = async () => {
    const service = serviceRef.current;
    if (!service || action) return;
    setAction("later");
    setActionError("");
    const result = await service.defer();
    if (result.ok) setDismissedKey(key);
    else setActionError(result.error.message || "Unable to defer the shell update.");
    setAction(null);
  };

  const retryUpdate = async () => {
    const service = serviceRef.current;
    if (!service || action) return;
    setAction("retry");
    setActionError("");
    const result = await service.check();
    if (!result.ok) setActionError(result.error.message || "Unable to check for the shell update.");
    setAction(null);
  };

  const applyUpdate = async () => {
    const service = serviceRef.current;
    if (!service || action || blockingReason) return;
    setAction("apply");
    setActionError("");

    const prepared = await service.prepare();
    if (!prepared.ok) {
      setActionError(prepared.error.message || "Unable to prepare the shell update.");
      setAction(null);
      return;
    }
    if (prepared.value.state !== "ready") {
      setActionError("No prepared shell update is ready to apply.");
      setAction(null);
      return;
    }

    const activated = await service.activate({ reload: true });
    if (!activated.ok) {
      setActionError(activated.error.message || "Unable to apply the shell update.");
      setAction(null);
    }
  };

  if (!visible) return null;

  const busy = action !== null || updateInProgress(snapshot);
  const message = actionError || updateMessage(snapshot, blockingReason);

  return (
    <aside
      className="shell-update-toast"
      data-state={snapshot.state}
      role={snapshot.state === "failed" || actionError ? "alert" : "status"}
      aria-live={snapshot.state === "failed" || actionError ? "assertive" : "polite"}
      aria-atomic="true"
    >
      <div className="shell-update-toast__icon" aria-hidden="true">
        <svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
          <path d="M12 3v12m0 0 4-4m-4 4-4-4" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M5 17.5v1.25A2.25 2.25 0 0 0 7.25 21h9.5A2.25 2.25 0 0 0 19 18.75V17.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
        </svg>
      </div>
      <div className="shell-update-toast__content">
        <p className="shell-update-toast__title">{updateTitle(snapshot)}</p>
        <p className="shell-update-toast__message">{message}</p>
        <div className="shell-update-toast__actions">
          {snapshot.state === "failed" ? (
            <button type="button" className="shell-update-toast__button" disabled={busy} onClick={() => void retryUpdate()}>
              {action === "retry" ? "Checking..." : "Retry"}
            </button>
          ) : null}
          {updateAvailable(snapshot) && !snapshot.mandatory ? (
            <button type="button" className="shell-update-toast__button" disabled={busy} onClick={() => void deferUpdate()}>
              {action === "later" ? "Dismissing..." : "Later"}
            </button>
          ) : null}
          {updateAvailable(snapshot) ? (
            <button
              type="button"
              className="shell-update-toast__button shell-update-toast__button--primary"
              disabled={busy || Boolean(blockingReason)}
              onClick={() => void applyUpdate()}
            >
              {action === "apply" || snapshot.state === "activating" ? "Applying..." : "Apply update"}
            </button>
          ) : null}
        </div>
      </div>
    </aside>
  );
}
