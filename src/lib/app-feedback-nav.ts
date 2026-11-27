// LexeBot: this file is new, not part of OpenMausBot.
// LexeBot: zero-dependency navigation store for the dedicated "Bugs & Änderungen" full-page view,
// safe to import from state/thread-navigation without cycles.
import { useSyncExternalStore } from "react";

let openState = false;
const listeners = new Set<() => void>();

function setOpen(next: boolean): void {
  if (openState === next) return;
  openState = next;
  for (const listener of listeners) listener();
}

export function openAppFeedbackPage(): void {
  setOpen(true);
}

export function closeAppFeedbackPage(): void {
  setOpen(false);
}

export function useAppFeedbackPage(): boolean {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    () => openState,
    () => false,
  );
}
