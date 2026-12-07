export const SHELL_ACCESS_STATE_ATTRIBUTE = "data-shell-access-state";
export const SHELL_MODULES_STATE_ATTRIBUTE = "data-shell-modules-state";

export type ShellAccessState = "pending" | "ready" | "blocked";
export type ShellModulesState = "waiting-access" | "loading" | "ready";

export function accessReadyForHydration(waitForAccess: boolean, accessState: string | null): boolean {
  return !waitForAccess || accessState === "ready";
}

export function startupSurfaceReady(input: {
  accessState: string | null;
  imageSettled: boolean;
  minimumElapsed: boolean;
  modulesState: string | null;
}): boolean {
  if (!input.imageSettled || !input.minimumElapsed) {
    return false;
  }
  if (input.accessState === "blocked") {
    return true;
  }
  return input.accessState === "ready" && input.modulesState === "ready";
}

export function setShellAccessState(state: ShellAccessState): void {
  document.documentElement.setAttribute(SHELL_ACCESS_STATE_ATTRIBUTE, state);
}

export function setShellModulesState(state: ShellModulesState): void {
  document.documentElement.setAttribute(SHELL_MODULES_STATE_ATTRIBUTE, state);
}
