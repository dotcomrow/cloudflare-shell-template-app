export type ShellDirtyState = {
  dirty: boolean;
  reason?: string;
};

const listeners = new Set<(state: ShellDirtyState) => void>();
let state: ShellDirtyState = { dirty: false };

export function getShellDirtyState(): ShellDirtyState {
  return { ...state };
}

export function getShellUpdateBlockingReason(): string | undefined {
  return state.dirty
    ? state.reason || "The application has unsaved work."
    : undefined;
}

export function setShellDirtyState(next: ShellDirtyState): void {
  const normalized: ShellDirtyState = {
    dirty: next.dirty === true,
    ...(next.dirty === true && next.reason?.trim() ? { reason: next.reason.trim() } : {}),
  };
  if (normalized.dirty === state.dirty && normalized.reason === state.reason) return;
  state = normalized;
  listeners.forEach((listener) => listener(getShellDirtyState()));
}

export function subscribeToShellDirtyState(
  listener: (state: ShellDirtyState) => void,
): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
