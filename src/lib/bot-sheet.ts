// LexeBot: this file is new, not part of OpenMausBot.
//
// Renderer-side state, live SSE sync, and API client for each bot's Notion-style focus sheet
// as well as the dedicated full-page "Notizblätter" workspace across all bots.
import { useEffect, useState } from "react";

import type {
  BotSheet,
  BotSheetAction,
  BotSheetOverviewEntry,
  BotSheetResponse,
  BotSheetsOverviewResponse,
} from "../../shared/bot-sheet";
import { api, ApiError, type Action } from "@/state/store";
import { closeAppPreview } from "./app-preview";
import {
  closeBotSheet,
  closeBotSheetsPage,
  currentBotSheetPanel,
  openBotSheet,
  openBotSheetsPage,
  selectBotSheetsPageBot,
  setBotSheetExpanded,
  toggleBotSheetsPage,
  useBotSheetPanel,
  useBotSheetsPage,
  type BotSheetPanelState,
  type BotSheetsPageState,
} from "./bot-sheet-nav";
import { closeFilePreview } from "./file-preview";
import { listenLiveFrames } from "./live-events";
import { closeSidePanels } from "./page-open";
import { closeRoomPanel } from "./room-panel";

export {
  closeBotSheet,
  closeBotSheetsPage,
  openBotSheet,
  openBotSheetsPage,
  selectBotSheetsPageBot,
  setBotSheetExpanded,
  toggleBotSheetsPage,
  useBotSheetPanel,
  useBotSheetsPage,
  type BotSheetPanelState,
  type BotSheetsPageState,
};

export function toggleBotSheet(botId: string, dispatch: (action: Action) => void, opener: HTMLElement | null = null): void {
  if (currentBotSheetPanel()?.botId === botId) {
    closeBotSheet();
    return;
  }
  closeSidePanels(dispatch);
  closeFilePreview();
  closeAppPreview();
  closeRoomPanel();
  openBotSheet(botId, opener);
}

// ── Live counts & API helpers ─────────────────────────────────────────────────

export interface BotSheetCounts {
  openCount: number;
  urgentCount: number;
  updatedAt: number;
}

const countsByBot = new Map<string, BotSheetCounts>();
const countListeners = new Set<() => void>();

function notifyCounts(): void {
  for (const listener of countListeners) listener();
}

export function noteBotSheetCounts(botId: string, counts: BotSheetCounts): void {
  const prev = countsByBot.get(botId);
  if (prev && prev.openCount === counts.openCount && prev.urgentCount === counts.urgentCount && prev.updatedAt === counts.updatedAt) {
    return;
  }
  countsByBot.set(botId, counts);
  notifyCounts();
}

let overviewCache: BotSheetsOverviewResponse | null = null;
const overviewListeners = new Set<() => void>();

function setOverviewCache(next: BotSheetsOverviewResponse): void {
  overviewCache = next;
  let changed = false;
  for (const entry of next.sheets) {
    const prev = countsByBot.get(entry.botId);
    if (!prev || prev.openCount !== entry.openCount || prev.urgentCount !== entry.urgentCount || prev.updatedAt !== entry.sheet.updatedAt) {
      countsByBot.set(entry.botId, {
        openCount: entry.openCount,
        urgentCount: entry.urgentCount,
        updatedAt: entry.sheet.updatedAt,
      });
      changed = true;
    }
  }
  if (changed) notifyCounts();
  for (const listener of overviewListeners) listener();
}

function patchOverviewEntry(botId: string, response: BotSheetResponse): void {
  if (!overviewCache) return;
  let needsUserCount = 0;
  for (const item of response.sheet.items) {
    if (!item.done && item.priority === "needs_user") needsUserCount++;
  }
  const updatedEntry: BotSheetOverviewEntry = { botId, ...response, needsUserCount };
  const exists = overviewCache.sheets.some((entry) => entry.botId === botId);
  const sheets = exists
    ? overviewCache.sheets.map((entry) => (entry.botId === botId ? updatedEntry : entry))
    : [...overviewCache.sheets, updatedEntry];
  let totalOpen = 0;
  let totalUrgent = 0;
  let totalNeedsUser = 0;
  for (const entry of sheets) {
    totalOpen += entry.openCount;
    totalUrgent += entry.urgentCount;
    totalNeedsUser += entry.needsUserCount;
  }
  overviewCache = { sheets, totalOpen, totalUrgent, totalNeedsUser };
  for (const listener of overviewListeners) listener();
}

let overviewInFlight: Promise<BotSheetsOverviewResponse> | null = null;

export function fetchBotSheetsOverview(background = false): Promise<BotSheetsOverviewResponse> {
  if (overviewInFlight) return overviewInFlight;
  overviewInFlight = api<BotSheetsOverviewResponse>("/api/bot-sheets", background ? { background: true } : undefined)
    .then((res) => {
      setOverviewCache(res);
      return res;
    })
    .finally(() => {
      overviewInFlight = null;
    });
  return overviewInFlight;
}

export function fetchBotSheet(botId: string): Promise<BotSheetResponse> {
  return api<BotSheetResponse>(`/api/bots/${encodeURIComponent(botId)}/sheet`).then((res) => {
    noteBotSheetCounts(botId, { openCount: res.openCount, urgentCount: res.urgentCount, updatedAt: res.sheet.updatedAt });
    patchOverviewEntry(botId, res);
    return res;
  });
}

export function runBotSheetAction(botId: string, action: BotSheetAction): Promise<BotSheetResponse> {
  return api<BotSheetResponse & { ok: true }>(`/api/bots/${encodeURIComponent(botId)}/sheet/action`, {
    method: "POST",
    body: JSON.stringify(action),
  }).then((res) => {
    noteBotSheetCounts(botId, { openCount: res.openCount, urgentCount: res.urgentCount, updatedAt: res.sheet.updatedAt });
    patchOverviewEntry(botId, res);
    return res;
  });
}

export type SheetNotesSaveResult =
  | { ok: true; data: BotSheetResponse }
  | { ok: false; current: BotSheet; currentHash: string };

export async function saveBotSheetNotes(
  botId: string,
  notes: string,
  expectedHash: string,
): Promise<SheetNotesSaveResult> {
  try {
    const res = await api<BotSheetResponse & { ok: true }>(`/api/bots/${encodeURIComponent(botId)}/sheet`, {
      method: "PUT",
      body: JSON.stringify({ notes, expectedHash }),
    });
    noteBotSheetCounts(botId, { openCount: res.openCount, urgentCount: res.urgentCount, updatedAt: res.sheet.updatedAt });
    patchOverviewEntry(botId, res);
    return { ok: true, data: res };
  } catch (error) {
    if (error instanceof ApiError && error.status === 409 && error.body && typeof error.body === "object") {
      const body = error.body as { current?: BotSheet; currentHash?: string };
      if (body.current && typeof body.currentHash === "string") {
        return { ok: false, current: body.current, currentHash: body.currentHash };
      }
    }
    throw error;
  }
}

const EMPTY_COUNTS: BotSheetCounts = { openCount: 0, urgentCount: 0, updatedAt: 0 };

/** Live open/urgent item counts for one bot's sheet, updated immediately on `bot.sheet` SSE frames. */
export function useBotSheetCounts(botId: string): BotSheetCounts {
  const [tick, setTick] = useState(0);

  useEffect(() => {
    const onCount = () => setTick((n) => n + 1);
    countListeners.add(onCount);
    return () => { countListeners.delete(onCount); };
  }, []);

  useEffect(() => {
    let alive = true;
    const load = () => {
      void fetchBotSheet(botId).catch(() => {});
    };
    load();
    const stop = listenLiveFrames({
      onFrame: (frame) => {
        if (!alive) return;
        if (frame.kind === "bot.sheet" && frame.botId === botId) {
          noteBotSheetCounts(botId, { openCount: frame.openCount, urgentCount: frame.urgentCount, updatedAt: frame.updatedAt });
        }
      },
      onMissedFrames: () => { if (alive) load(); },
    });
    return () => {
      alive = false;
      stop();
    };
  }, [botId]);

  void tick;
  return countsByBot.get(botId) ?? EMPTY_COUNTS;
}

/** Live overview of every visible bot's sheet, synced via `/api/bot-sheets` and `bot.sheet` SSE frames. */
export function useBotSheetsOverview(enabled: boolean, botKey: string): {
  overview: BotSheetsOverviewResponse | null;
  loading: boolean;
  refresh: () => void;
} {
  const [tick, setTick] = useState(0);
  const [loading, setLoading] = useState(() => enabled && overviewCache === null);

  useEffect(() => {
    const onOverview = () => setTick((n) => n + 1);
    overviewListeners.add(onOverview);
    return () => { overviewListeners.delete(onOverview); };
  }, []);

  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    const load = (background: boolean) => {
      if (!overviewCache) setLoading(true);
      void fetchBotSheetsOverview(background)
        .catch(() => {})
        .finally(() => {
          if (alive) setLoading(false);
        });
    };
    load(overviewCache !== null);
    const onFocus = () => { if (alive) load(true); };
    window.addEventListener("focus", onFocus);
    const stop = listenLiveFrames({
      onFrame: (frame) => {
        if (!alive) return;
        if (frame.kind === "bot.sheet") {
          noteBotSheetCounts(frame.botId, {
            openCount: frame.openCount,
            urgentCount: frame.urgentCount,
            updatedAt: frame.updatedAt,
          });
          load(true);
        }
      },
      onMissedFrames: () => { if (alive) load(true); },
    });
    return () => {
      alive = false;
      window.removeEventListener("focus", onFocus);
      stop();
    };
  }, [enabled, botKey]);

  void tick;
  return {
    overview: overviewCache,
    loading: loading && overviewCache === null,
    refresh: () => { void fetchBotSheetsOverview(false).catch(() => {}); },
  };
}
