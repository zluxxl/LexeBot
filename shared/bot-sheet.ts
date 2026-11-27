// LexeBot: this file is new, not part of OpenMausBot.
//
// Shared data contract for each bot's Notion-style focus sheet ("Blatt"):
// interactive open/important items on top plus a free Markdown notes surface below.

export type BotSheetPriority = "important" | "needs_user" | "normal";
export type BotSheetActor = "bot" | "user";

export interface BotSheetItem {
  id: string;
  title: string;
  note?: string;
  priority: BotSheetPriority;
  done: boolean;
  createdAt: number;
  updatedAt: number;
  completedAt?: number;
  updatedBy: BotSheetActor;
}

export interface BotSheet {
  version: 1;
  title?: string;
  items: BotSheetItem[];
  notes: string;
  updatedAt: number;
  updatedBy: BotSheetActor;
}

export interface BotSheetResponse {
  sheet: BotSheet;
  hash: string;
  openCount: number;
  urgentCount: number;
}

export interface BotSheetOverviewEntry extends BotSheetResponse {
  botId: string;
  needsUserCount: number;
}

export interface BotSheetsOverviewResponse {
  sheets: BotSheetOverviewEntry[];
  totalOpen: number;
  totalUrgent: number;
  totalNeedsUser: number;
}

export type BotSheetAction =
  | { action: "add_item"; title: string; note?: string; priority?: BotSheetPriority }
  | { action: "update_item"; id: string; title?: string; note?: string | null; priority?: BotSheetPriority; done?: boolean }
  | { action: "toggle_item"; id: string; done?: boolean }
  | { action: "remove_item"; id: string }
  | { action: "clear_done" }
  | { action: "set_notes"; notes: string; mode?: "replace" | "append" }
  | { action: "set_title"; title: string };

export const BOT_SHEET_LIMITS = Object.freeze({
  maxItems: 100,
  titleMax: 120,
  itemTitleMax: 240,
  itemNoteMax: 1_000,
  notesMax: 120_000,
});

export const BOT_SHEET_PRIORITIES: readonly BotSheetPriority[] = ["needs_user", "important", "normal"] as const;

export function emptyBotSheet(now = 0): BotSheet {
  return { version: 1, items: [], notes: "", updatedAt: now, updatedBy: "user" };
}

export function isBotSheetPriority(value: unknown): value is BotSheetPriority {
  return value === "important" || value === "needs_user" || value === "normal";
}

const PRIORITY_RANK: Record<BotSheetPriority, number> = {
  needs_user: 0,
  important: 1,
  normal: 2,
};

/** Open items ordered so items waiting on the user and important items always surface first. */
export function sortOpenSheetItems(items: readonly BotSheetItem[]): BotSheetItem[] {
  return items
    .filter((item) => !item.done)
    .sort((a, b) => PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] || b.updatedAt - a.updatedAt);
}

/** Completed items ordered newest-completed first. */
export function sortDoneSheetItems(items: readonly BotSheetItem[]): BotSheetItem[] {
  return items
    .filter((item) => item.done)
    .sort((a, b) => (b.completedAt ?? b.updatedAt) - (a.completedAt ?? a.updatedAt));
}

export function sheetCounts(sheet: Pick<BotSheet, "items">): { openCount: number; urgentCount: number } {
  let openCount = 0;
  let urgentCount = 0;
  for (const item of sheet.items) {
    if (item.done) continue;
    openCount++;
    if (item.priority === "important" || item.priority === "needs_user") urgentCount++;
  }
  return { openCount, urgentCount };
}

export function sheetNeedsUserCount(sheet: Pick<BotSheet, "items">): number {
  let count = 0;
  for (const item of sheet.items) {
    if (!item.done && item.priority === "needs_user") count++;
  }
  return count;
}

export function sheetHasContent(sheet: Pick<BotSheet, "items" | "notes">): boolean {
  return sheet.items.some((item) => !item.done) || sheet.notes.trim().length > 0;
}

/** Orders bots on the dedicated overview page so bots waiting on the user or carrying important notes surface first. */
export function sortBotSheetOverview<T extends Pick<BotSheetOverviewEntry, "openCount" | "urgentCount" | "needsUserCount" | "sheet">>(
  entries: readonly T[],
): T[] {
  return [...entries].sort((a, b) => {
    const aNeeds = a.needsUserCount > 0 ? 1 : 0;
    const bNeeds = b.needsUserCount > 0 ? 1 : 0;
    if (aNeeds !== bNeeds) return bNeeds - aNeeds;
    const aUrgent = a.urgentCount > 0 ? 1 : 0;
    const bUrgent = b.urgentCount > 0 ? 1 : 0;
    if (aUrgent !== bUrgent) return bUrgent - aUrgent;
    const aOpen = a.openCount > 0 ? 1 : 0;
    const bOpen = b.openCount > 0 ? 1 : 0;
    if (aOpen !== bOpen) return bOpen - aOpen;
    const aNotes = a.sheet.notes.trim().length > 0 ? 1 : 0;
    const bNotes = b.sheet.notes.trim().length > 0 ? 1 : 0;
    if (aNotes !== bNotes) return bNotes - aNotes;
    return b.sheet.updatedAt - a.sheet.updatedAt;
  });
}
