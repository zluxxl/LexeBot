// LexeBot: this file is new, not part of OpenMausBot.
// LexeBot: renderer-side live SSE state & REST client for the in-app Bugs & Changes board.
import { useCallback, useEffect, useState } from "react";

import type {
  AppFeedbackItem,
  AppFeedbackKind,
  AppFeedbackResponse,
  AppFeedbackSeverity,
  AppFeedbackStatus,
} from "../../shared/app-feedback";
import { api } from "@/state/store";
import { listenLiveFrames } from "./live-events";
import { closeAppFeedbackPage, openAppFeedbackPage, useAppFeedbackPage } from "./app-feedback-nav";

export { closeAppFeedbackPage, openAppFeedbackPage, useAppFeedbackPage };

export interface AppFeedbackSummaryCounts {
  openCount: number;
  bugCount: number;
  updatedAt: number;
}

const EMPTY_COUNTS: AppFeedbackSummaryCounts = { openCount: 0, bugCount: 0, updatedAt: 0 };

let boardCache: AppFeedbackResponse | null = null;
let countCache: AppFeedbackSummaryCounts = EMPTY_COUNTS;
const boardListeners = new Set<() => void>();
const countListeners = new Set<() => void>();

function notifyBoard(): void {
  for (const listener of boardListeners) listener();
}

function notifyCounts(): void {
  for (const listener of countListeners) listener();
}

function updateFromResponse(next: AppFeedbackResponse): void {
  boardCache = next;
  const openTotal = next.openCount + next.inProgressCount;
  const bugTotal = next.bugCount + next.botIssueCount;
  if (
    countCache.openCount !== openTotal ||
    countCache.bugCount !== bugTotal ||
    countCache.updatedAt !== next.updatedAt
  ) {
    countCache = { openCount: openTotal, bugCount: bugTotal, updatedAt: next.updatedAt };
    notifyCounts();
  }
  notifyBoard();
}

function updateCountsOnly(next: AppFeedbackSummaryCounts): void {
  if (
    countCache.openCount === next.openCount &&
    countCache.bugCount === next.bugCount &&
    countCache.updatedAt === next.updatedAt
  ) {
    return;
  }
  countCache = next;
  notifyCounts();
}

let inFlightFetch: Promise<AppFeedbackResponse> | null = null;

export async function fetchAppFeedback(): Promise<AppFeedbackResponse> {
  if (inFlightFetch) return inFlightFetch;
  const req = api<AppFeedbackResponse>("/api/app-feedback")
    .then((res) => {
      updateFromResponse(res);
      return res;
    })
    .finally(() => {
      if (inFlightFetch === req) inFlightFetch = null;
    });
  inFlightFetch = req;
  return req;
}

export async function createAppFeedback(input: {
  kind: AppFeedbackKind;
  severity: AppFeedbackSeverity;
  title: string;
  description?: string;
  area?: string;
  botId?: string;
  botName?: string;
  platform?: string;
  appVersion?: string;
}): Promise<{ item: AppFeedbackItem; board: AppFeedbackResponse }> {
  const res = await api<AppFeedbackResponse & { ok: true; item: AppFeedbackItem }>("/api/app-feedback", {
    method: "POST",
    body: JSON.stringify(input),
  });
  updateFromResponse(res);
  return { item: res.item, board: res };
}

export async function patchAppFeedback(
  id: string,
  patch: {
    kind?: AppFeedbackKind;
    status?: AppFeedbackStatus;
    severity?: AppFeedbackSeverity;
    title?: string;
    description?: string;
    area?: string | null;
  },
): Promise<AppFeedbackResponse> {
  const res = await api<AppFeedbackResponse & { ok: true }>(`/api/app-feedback/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: JSON.stringify(patch),
  });
  updateFromResponse(res);
  return res;
}

export async function addAppFeedbackNote(id: string, text: string): Promise<AppFeedbackResponse> {
  const res = await api<AppFeedbackResponse & { ok: true }>(`/api/app-feedback/${encodeURIComponent(id)}/notes`, {
    method: "POST",
    body: JSON.stringify({ text }),
  });
  updateFromResponse(res);
  return res;
}

export async function deleteAppFeedback(id: string): Promise<AppFeedbackResponse> {
  const res = await api<AppFeedbackResponse & { ok: true }>(`/api/app-feedback/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
  updateFromResponse(res);
  return res;
}

export async function clearDoneAppFeedback(): Promise<AppFeedbackResponse> {
  const res = await api<AppFeedbackResponse & { ok: true }>("/api/app-feedback/clear-done", {
    method: "POST",
    body: "{}",
  });
  updateFromResponse(res);
  return res;
}

/** Live open counts for menus and badges, refreshed on `app.feedback` SSE frames. */
export function useAppFeedbackCounts(enabled: boolean): AppFeedbackSummaryCounts {
  const [, setTick] = useState(0);

  useEffect(() => {
    const bump = () => setTick((n) => n + 1);
    countListeners.add(bump);
    return () => { countListeners.delete(bump); };
  }, []);

  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    const load = () => {
      void fetchAppFeedback().catch(() => {});
    };
    load();
    const stop = listenLiveFrames({
      onFrame: (frame) => {
        if (!alive || frame.kind !== "app.feedback") return;
        updateCountsOnly({ openCount: frame.openCount, bugCount: frame.bugCount, updatedAt: frame.updatedAt });
      },
      onMissedFrames: () => { if (alive) load(); },
    });
    return () => {
      alive = false;
      stop();
    };
  }, [enabled]);

  return countCache;
}

/** Full Bugs & Changes board with live SSE refresh. */
export function useAppFeedbackBoard(enabled: boolean): {
  board: AppFeedbackResponse | null;
  loading: boolean;
  error: string | null;
  refresh: () => void;
} {
  const [, setTick] = useState(0);
  const [loading, setLoading] = useState(!boardCache);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const bump = () => setTick((n) => n + 1);
    boardListeners.add(bump);
    return () => { boardListeners.delete(bump); };
  }, []);

  const load = useCallback((showSpinner: boolean) => {
    if (showSpinner) setLoading(true);
    setError(null);
    void fetchAppFeedback()
      .then(() => setLoading(false))
      .catch((cause) => {
        setLoading(false);
        setError(cause instanceof Error ? cause.message : String(cause));
      });
  }, []);

  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    load(!boardCache);
    const stop = listenLiveFrames({
      onFrame: (frame) => {
        if (alive && frame.kind === "app.feedback") load(false);
      },
      onMissedFrames: () => { if (alive) load(false); },
    });
    return () => {
      alive = false;
      stop();
    };
  }, [enabled, load]);

  return {
    board: boardCache,
    loading,
    error,
    refresh: () => load(false),
  };
}
