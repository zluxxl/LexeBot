// LexeBot: this file is new, not part of OpenMausBot.
// LexeBot: renderer-side live store for Tab ghost-text reply suggestions (`reply.suggestion` SSE frames).
import { useEffect, useState } from "react";

import { api } from "@/state/api";
import { listenLiveFrames } from "./live-events";

export interface ReplySuggestion {
  threadId: string;
  messageId: string;
  text: string;
}

const MAX_CACHED_THREADS = 100;
const byThread = new Map<string, ReplySuggestion>();
const versionByThread = new Map<string, number>();
const listeners = new Set<() => void>();
let unsubscribeFrames: (() => void) | null = null;

function emit(): void {
  for (const listener of listeners) listener();
}

function bumpVersion(threadId: string): number {
  const next = (versionByThread.get(threadId) ?? 0) + 1;
  versionByThread.set(threadId, next);
  if (versionByThread.size > MAX_CACHED_THREADS * 2) {
    const oldest = versionByThread.keys().next().value;
    if (oldest !== undefined && oldest !== threadId) versionByThread.delete(oldest);
  }
  return next;
}

function setCached(threadId: string, suggestion: ReplySuggestion): void {
  byThread.delete(threadId);
  byThread.set(threadId, suggestion);
  while (byThread.size > MAX_CACHED_THREADS) {
    const oldest = byThread.keys().next().value;
    if (oldest === undefined) break;
    byThread.delete(oldest);
  }
}

function ensureSubscribed(): void {
  if (unsubscribeFrames) return;
  unsubscribeFrames = listenLiveFrames({
    onFrame: (frame) => {
      if (frame.kind !== "reply.suggestion") return;
      bumpVersion(frame.threadId);
      if (!frame.text) {
        if (byThread.delete(frame.threadId)) emit();
        return;
      }
      setCached(frame.threadId, {
        threadId: frame.threadId,
        messageId: frame.messageId,
        text: frame.text,
      });
      emit();
    },
  });
}

function maybeUnsubscribe(): void {
  if (listeners.size === 0 && unsubscribeFrames) {
    unsubscribeFrames();
    unsubscribeFrames = null;
  }
}

export function clearLocalReplySuggestion(threadId: string | null | undefined): void {
  if (!threadId) return;
  bumpVersion(threadId);
  if (byThread.delete(threadId)) emit();
}

export function setLocalReplySuggestionForTest(suggestion: ReplySuggestion | null, threadId?: string): void {
  if (!suggestion) {
    if (threadId) {
      bumpVersion(threadId);
      byThread.delete(threadId);
    } else {
      for (const id of byThread.keys()) bumpVersion(id);
      byThread.clear();
    }
  } else {
    bumpVersion(suggestion.threadId);
    setCached(suggestion.threadId, suggestion);
  }
  emit();
}

export function useReplySuggestion(threadId: string | null | undefined, fetchFromServer = true): ReplySuggestion | null {
  const [current, setCurrent] = useState<ReplySuggestion | null>(() => (threadId ? byThread.get(threadId) ?? null : null));

  useEffect(() => {
    if (!threadId) {
      setCurrent(null);
      return;
    }
    setCurrent(byThread.get(threadId) ?? null);
    const sync = () => setCurrent(byThread.get(threadId) ?? null);
    listeners.add(sync);
    ensureSubscribed();

    let live = true;
    if (fetchFromServer) {
      const startVersion = versionByThread.get(threadId) ?? 0;
      void api<{ suggestion: ReplySuggestion | null }>(`/api/threads/${encodeURIComponent(threadId)}/reply-suggestion`)
        .then((res) => {
          if (!live || (versionByThread.get(threadId) ?? 0) !== startVersion) return;
          if (res?.suggestion?.text) {
            setCached(threadId, res.suggestion);
          } else {
            byThread.delete(threadId);
          }
          sync();
        })
        .catch(() => undefined);
    }

    return () => {
      live = false;
      listeners.delete(sync);
      maybeUnsubscribe();
    };
  }, [threadId, fetchFromServer]);

  return current;
}
