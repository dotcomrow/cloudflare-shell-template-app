export type ShellUpdateRegistrationState =
  | "missing"
  | "initializing"
  | "installing"
  | "waiting"
  | "updatable"
  | "idle";

type RegistrationLike = {
  installing: unknown;
  waiting: unknown;
  active: unknown;
};

export class ShellUpdateTimeoutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ShellUpdateTimeoutError";
  }
}

export class ShellUpdateAbortedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ShellUpdateAbortedError";
  }
}

export function classifyShellUpdateRegistration(
  registration: RegistrationLike | null,
  hasController: boolean,
): ShellUpdateRegistrationState {
  if (!registration) return "missing";
  if (!hasController) return "initializing";
  if (registration.waiting) return "waiting";
  if (registration.installing) return "installing";
  if (registration.active) return "updatable";
  return "idle";
}

export function shouldSurfaceShellUpdateWorker(hasController: boolean): boolean {
  return hasController;
}

export function waitForShellUpdateResult<T>(
  promise: Promise<T>,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<T> {
  if (signal?.aborted) {
    return Promise.reject(new ShellUpdateAbortedError("Shell update check was aborted."));
  }

  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const finish = (callback: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutId);
      signal?.removeEventListener("abort", handleAbort);
      callback();
    };
    const handleAbort = () => finish(() => reject(
      new ShellUpdateAbortedError("Shell update check was aborted."),
    ));
    const timeoutId = setTimeout(() => finish(() => reject(
      new ShellUpdateTimeoutError("Timed out while checking for a shell update."),
    )), Math.max(1, timeoutMs));

    signal?.addEventListener("abort", handleAbort, { once: true });
    promise.then(
      (value) => finish(() => resolve(value)),
      (error) => finish(() => reject(error)),
    );
  });
}
