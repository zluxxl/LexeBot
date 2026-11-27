// LexeBot: this file is new, not part of OpenMausBot.
import { randomUUID } from "node:crypto";
import { rmSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";

import { sortDoneSheetItems, sortOpenSheetItems } from "../shared/bot-sheet.ts";
import {
  BotSheetError,
  applyBotSheetAction,
  botSheetPath,
  botSheetPrompt,
  formatBotSheetForTool,
  readBotSheet,
  saveBotSheet,
} from "./bot-sheet.ts";

const createdIds: string[] = [];
const freshBot = (prefix: string) => {
  const id = `${prefix}-${randomUUID().slice(0, 8)}`;
  createdIds.push(id);
  return id;
};

afterEach(() => {
  for (const id of createdIds.splice(0)) rmSync(botSheetPath(id), { force: true });
});

describe("bot-sheet storage and mutations", () => {
  it("starts empty and supports adding, prioritizing, completing, updating, and clearing items plus notes", () => {
    const botId = freshBot("pesto");
    const initial = readBotSheet(botId);
    expect(initial.sheet.items).toEqual([]);
    expect(initial.openCount).toBe(0);
    expect(initial.urgentCount).toBe(0);

    const a = applyBotSheetAction(botId, { action: "add_item", title: "Normal task" }, { actor: "bot", now: 100 });
    const b = applyBotSheetAction(botId, { action: "add_item", title: "Important decision", note: "Confirm API key", priority: "important" }, { actor: "bot", now: 200 });
    const c = applyBotSheetAction(botId, { action: "add_item", title: "Approve invoice", priority: "needs_user" }, { actor: "bot", now: 300 });

    expect(c.response.openCount).toBe(3);
    expect(c.response.urgentCount).toBe(2);
    expect(sortOpenSheetItems(c.response.sheet.items).map((item) => item.title)).toEqual([
      "Approve invoice",
      "Important decision",
      "Normal task",
    ]);

    const toggled = applyBotSheetAction(botId, { action: "toggle_item", id: c.item!.id }, { actor: "user", now: 400 });
    expect(toggled.response.openCount).toBe(2);
    expect(toggled.response.urgentCount).toBe(1);
    expect(sortDoneSheetItems(toggled.response.sheet.items).map((item) => item.title)).toEqual(["Approve invoice"]);

    const updated = applyBotSheetAction(botId, { action: "update_item", id: a.item!.id, title: "Updated task", priority: "important" }, { actor: "user", now: 500 });
    expect(updated.item?.title).toBe("Updated task");
    expect(updated.response.urgentCount).toBe(2);

    const noted = applyBotSheetAction(botId, { action: "set_notes", notes: "# Project Brief\n\n- Key metric: 99%" }, { actor: "bot", now: 600 });
    expect(noted.response.sheet.notes).toContain("# Project Brief");

    const appended = applyBotSheetAction(botId, { action: "set_notes", notes: "## Next Steps\n- Ship v1", mode: "append" }, { actor: "bot", now: 700 });
    expect(appended.response.sheet.notes).toContain("# Project Brief\n\n- Key metric: 99%\n\n## Next Steps");

    const cleared = applyBotSheetAction(botId, { action: "clear_done" }, { actor: "user", now: 800 });
    expect(cleared.response.sheet.items.every((item) => !item.done)).toBe(true);
    expect(cleared.response.sheet.items).toHaveLength(2);
    expect(b.item?.id).toBeTruthy();
  });

  it("detects stale hash conflicts on saveBotSheet", () => {
    const botId = freshBot("conflict");
    const first = saveBotSheet(botId, { notes: "v1" }, { actor: "user", now: 10 });
    const second = saveBotSheet(botId, { notes: "v2" }, { actor: "bot", now: 20 });
    expect(second.hash).not.toBe(first.hash);

    expect(() => saveBotSheet(botId, { notes: "stale" }, { actor: "user", expectedHash: first.hash })).toThrow(BotSheetError);
  });

  it("formats tool output and compact system prompt with current open items", () => {
    const botId = freshBot("prompt");
    applyBotSheetAction(botId, { action: "add_item", title: "Review pricing", note: "Q4 update", priority: "needs_user" }, { actor: "bot", now: 100 });
    applyBotSheetAction(botId, { action: "set_notes", notes: "Pricing draft lives in docs." }, { actor: "bot", now: 110 });

    const prompt = botSheetPrompt(botId, { enabled: true });
    expect(prompt).toContain("bot_sheet");
    expect(prompt).toContain("(NEEDS_USER) Review pricing — Q4 update");
    expect(prompt).toContain("Pricing draft lives in docs.");
    expect(botSheetPrompt(botId, { enabled: false })).toBe("");

    const toolText = formatBotSheetForTool(readBotSheet(botId).sheet);
    expect(toolText).toContain("Open items (1):");
    expect(toolText).toContain("Pricing draft lives in docs.");
  });

  it("redacts secrets before persisting or rendering the sheet", () => {
    const botId = freshBot("secret");
    const secret = "sk-proj-1234567890abcdefghijklmnop";
    const added = applyBotSheetAction(botId, { action: "add_item", title: `Key ${secret}`, note: `Bearer ${secret}` }, { actor: "bot", now: 100 });
    expect(added.item?.title).not.toContain(secret);
    expect(added.item?.note).not.toContain(secret);
    const noted = applyBotSheetAction(botId, { action: "set_notes", notes: `Token: ${secret}` }, { actor: "bot", now: 110 });
    expect(noted.response.sheet.notes).not.toContain(secret);
  });
});
