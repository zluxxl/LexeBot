// LexeBot: this file is new, not part of OpenMausBot.
// LexeBot: lightweight in-app event channel for mobile finish-summary banners.
import type { NotificationLogEntry } from "../../shared/notification";
import { finishedNotificationsEnabled } from "./notification-preferences";

export interface PhoneBannerEvent {
  entry: NotificationLogEntry;
  visibleThreadId: string | null;
}

type Listener = (event: PhoneBannerEvent) => void;
const listeners = new Set<Listener>();

const BANNER_KINDS: ReadonlySet<NotificationLogEntry["kind"]> = new Set([
  "done",
  "approval",
  "question",
  "sign-in",
  "secret",
  "turn-failed",
  "routine-failed",
  "incident",
  "mention",
  "wait",
]);

export function subscribePhoneBanner(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function emitPhoneBanner(entry: NotificationLogEntry, visibleThreadId: string | null): void {
  if (!BANNER_KINDS.has(entry.kind)) return;
  if (entry.kind === "done" && !finishedNotificationsEnabled()) return;
  for (const listener of listeners) listener({ entry, visibleThreadId });
}
