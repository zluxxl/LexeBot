// LexeBot: this file is new, not part of OpenMausBot.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { formatAppFeedbackMarkdown } from "../shared/app-feedback.ts";
import { AppFeedbackStore, formatAppFeedbackForTool } from "./app-feedback.ts";

let dir = "";

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "lexebot-feedback-"));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("AppFeedbackStore", () => {
  it("stores user bugs/changes and bot issue reports, redacts secrets, and exports open markdown", () => {
    let now = 1_000;
    const store = new AppFeedbackStore(dir, { now: () => (now += 100) });

    const userBug = store.add({
      kind: "bug",
      severity: "important",
      title: "Menü schneidet rechts ab",
      description: "Passiert auf dem Handy bei schmalem Bildschirm mit sk-1234567890abcdef1234567890abcdef",
      area: "Handy",
      source: "user",
      author: "alex",
      platform: "Android",
      appVersion: "1.10.1",
    });
    expect(userBug.item.description).not.toContain("sk-1234567890abcdef1234567890abcdef");
    expect(userBug.response.openCount).toBe(1);
    expect(userBug.response.bugCount).toBe(1);

    const botIssue = store.add({
      kind: "bot_issue",
      severity: "critical",
      title: "Browser-Tool hängt bei Login-Redirect",
      description: "Timeout nach 30 Sekunden",
      source: "bot",
      author: "Business",
      botId: "bot-business",
      botName: "Business",
      threadId: "thread-1",
    });
    expect(botIssue.response.openCount).toBe(2);
    expect(botIssue.response.botIssueCount).toBe(1);

    // Same bot repeating the exact same title within 24h appends a note instead of duplicating.
    const dup = store.add({
      kind: "bot_issue",
      title: "Browser-Tool hängt bei Login-Redirect",
      description: "Erneut aufgetreten beim zweiten Versuch",
      source: "bot",
      author: "Business",
      botId: "bot-business",
      botName: "Business",
      threadId: "thread-1",
    });
    expect(dup.deduplicated).toBe(true);
    expect(dup.response.items).toHaveLength(2);
    expect(dup.item.notes).toHaveLength(1);

    const md = formatAppFeedbackMarkdown(dup.response.items);
    expect(md).toContain("[BOT-PROBLEM · CRITICAL · Bot: Business] Browser-Tool hängt bei Login-Redirect");
    expect(md).toContain("Erneut aufgetreten beim zweiten Versuch");

    const done = store.update(userBug.item.id, { status: "done" });
    expect(done.response.doneCount).toBe(1);
    expect(done.response.openCount).toBe(1);

    const cleared = store.clearDone();
    expect(cleared.items).toHaveLength(1);
    expect(formatAppFeedbackForTool(cleared)).toContain("Browser-Tool hängt bei Login-Redirect");
  });
});
