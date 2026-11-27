// LexeBot: this file is new, not part of OpenMausBot.
import { describe, expect, it } from "vitest";

import {
  emptyBotSheet,
  sheetCounts,
  sheetHasContent,
  sheetNeedsUserCount,
  sortBotSheetOverview,
  sortDoneSheetItems,
  sortOpenSheetItems,
  type BotSheetItem,
} from "../../shared/bot-sheet";

const makeItem = (patch: Partial<BotSheetItem> & Pick<BotSheetItem, "id" | "title">): BotSheetItem => ({
  priority: "normal",
  done: false,
  createdAt: 100,
  updatedAt: 100,
  updatedBy: "bot",
  ...patch,
});

describe("shared bot-sheet sorting and counts", () => {
  it("orders needs_user before important before normal, newest updated first", () => {
    const items: BotSheetItem[] = [
      makeItem({ id: "n1", title: "Normal older", priority: "normal", updatedAt: 10 }),
      makeItem({ id: "i1", title: "Important", priority: "important", updatedAt: 20 }),
      makeItem({ id: "u1", title: "Needs user", priority: "needs_user", updatedAt: 5 }),
      makeItem({ id: "n2", title: "Normal newer", priority: "normal", updatedAt: 30 }),
      makeItem({ id: "d1", title: "Done item", priority: "needs_user", done: true, completedAt: 50 }),
    ];

    expect(sortOpenSheetItems(items).map((item) => item.id)).toEqual(["u1", "i1", "n2", "n1"]);
    expect(sortDoneSheetItems(items).map((item) => item.id)).toEqual(["d1"]);
    expect(sheetCounts({ items })).toEqual({ openCount: 4, urgentCount: 2 });
    expect(sheetNeedsUserCount({ items })).toBe(1);
    expect(sheetHasContent({ items, notes: "" })).toBe(true);
    expect(sheetHasContent({ items: [], notes: "Some note" })).toBe(true);
    expect(sheetHasContent(emptyBotSheet())).toBe(false);
    expect(sheetCounts(emptyBotSheet())).toEqual({ openCount: 0, urgentCount: 0 });
  });

  it("orders overview entries by needs_user, urgent, open items, notes, then updatedAt", () => {
    const entries = [
      { id: "empty", openCount: 0, urgentCount: 0, needsUserCount: 0, sheet: emptyBotSheet(500) },
      { id: "notes", openCount: 0, urgentCount: 0, needsUserCount: 0, sheet: { ...emptyBotSheet(100), notes: "Memo" } },
      { id: "normal", openCount: 1, urgentCount: 0, needsUserCount: 0, sheet: emptyBotSheet(200) },
      { id: "important", openCount: 1, urgentCount: 1, needsUserCount: 0, sheet: emptyBotSheet(150) },
      { id: "waiting", openCount: 1, urgentCount: 1, needsUserCount: 1, sheet: emptyBotSheet(50) },
    ];
    expect(sortBotSheetOverview(entries).map((entry) => entry.id)).toEqual([
      "waiting",
      "important",
      "normal",
      "notes",
      "empty",
    ]);
  });
});
