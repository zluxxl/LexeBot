// LexeBot: this file is new, not part of OpenMausBot.
import { randomUUID } from "node:crypto";
import { rmSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";

import { botSheetPath } from "../bot-sheet.ts";
import { createBotSheetInternalRoutes, createBotSheetRoutes, BOT_SHEET_INTERNAL_PATH } from "./bot-sheet.ts";
import { PASS } from "./table.ts";

const createdIds: string[] = [];
const freshBot = (prefix: string) => {
  const id = `${prefix}-${randomUUID().slice(0, 8)}`;
  createdIds.push(id);
  return id;
};

afterEach(() => {
  for (const id of createdIds.splice(0)) rmSync(botSheetPath(id), { force: true });
});

describe("bot-sheet REST and internal bot tool routes", () => {
  it("handles GET, action POST, PUT with conflict detection, and emits live broadcasts", async () => {
    const botId = freshBot("pesto");
    const broadcasts: unknown[] = [];
    const route = createBotSheetRoutes({
      bot: (id) => (id === botId ? { id } : null),
      visible: (_auth, id) => id === botId,
      broadcast: (frame) => broadcasts.push(frame),
    });

    const invoke = async (method: string, path: string, body?: unknown) => {
      let result: { status: number; body: unknown } | null = null;
      const out = await route({
        req: {} as IncomingMessage,
        res: {} as ServerResponse,
        url: new URL(`http://127.0.0.1${path}`),
        path,
        method,
        auth: { kind: "loopback", scopes: ["admin"] },
        json: (_res, status, data) => { result = { status, body: data }; },
        readBody: async () => body ?? {},
      });
      return out === PASS ? PASS : result!;
    };

    const missing = await invoke("GET", "/api/bots/unknown/sheet");
    expect(missing).toEqual({ status: 404, body: { error: "no such bot" } });

    const initial = await invoke("GET", `/api/bots/${botId}/sheet`);
    expect((initial as { status: number }).status).toBe(200);

    const added = await invoke("POST", `/api/bots/${botId}/sheet/action`, {
      action: "add_item",
      title: "Check server logs",
      priority: "needs_user",
    }) as { status: number; body: { openCount: number; urgentCount: number; hash: string; item: { id: string } } };
    expect(added.status).toBe(200);
    expect(added.body.openCount).toBe(1);
    expect(added.body.urgentCount).toBe(1);
    expect(broadcasts).toHaveLength(1);
    expect(broadcasts[0]).toMatchObject({ kind: "bot.sheet", botId, openCount: 1, urgentCount: 1 });

    const saved = await invoke("PUT", `/api/bots/${botId}/sheet`, {
      notes: "# Daily Notes\nAll good.",
      expectedHash: added.body.hash,
    }) as { status: number; body: { hash: string; sheet: { notes: string } } };
    expect(saved.status).toBe(200);
    expect(saved.body.sheet.notes).toContain("# Daily Notes");

    const conflict = await invoke("PUT", `/api/bots/${botId}/sheet`, {
      notes: "stale write",
      expectedHash: added.body.hash,
    }) as { status: number; body: { code: string } };
    expect(conflict.status).toBe(409);
    expect(conflict.body.code).toBe("conflict");
  });

  it("lets a bot read and update its own sheet via /api/internal/bot-sheet and broadcasts changes", async () => {
    const botId = freshBot("turnip");
    const broadcast = vi.fn();
    const internal = createBotSheetInternalRoutes({ broadcast });

    const call = async (body: unknown) => {
      let reply: { status: number; body: Record<string, unknown> } | null = null;
      await internal({
        botId,
        method: "POST",
        path: BOT_SHEET_INTERNAL_PATH,
        res: {} as ServerResponse,
        json: (_res, status, data) => { reply = { status, body: data as Record<string, unknown> }; },
        readBody: async () => body,
        folders: async () => ({ roots: [], vmWorkspace: null }),
      });
      return reply!;
    };

    const add = await call({ action: "add_item", title: "Deploy v2", note: "Wait for green CI", priority: "important" });
    expect(add.status).toBe(200);
    expect(String(add.body.text)).toContain("Deploy v2");
    expect(broadcast).toHaveBeenCalledWith(expect.objectContaining({ kind: "bot.sheet", botId, openCount: 1, urgentCount: 1 }));

    const read = await call({ action: "read" });
    expect(read.status).toBe(200);
    expect(String(read.body.text)).toContain("(IMPORTANT) Deploy v2 — Wait for green CI");
  });

  it("aggregates all visible non-hidden bots via GET /api/bot-sheets", async () => {
    const botA = freshBot("alpha");
    const botB = freshBot("beta");
    const hiddenBot = freshBot("hidden");
    const route = createBotSheetRoutes({
      bot: (id) => ([botA, botB, hiddenBot].includes(id) ? { id } : null),
      bots: () => [{ id: botA }, { id: botB }, { id: hiddenBot, hidden: true }],
      visible: (_auth, id) => id !== botB,
      broadcast: () => {},
    });

    const invoke = async (method: string, path: string, body?: unknown) => {
      let result: { status: number; body: unknown } | null = null;
      const out = await route({
        req: {} as IncomingMessage,
        res: {} as ServerResponse,
        url: new URL(`http://127.0.0.1${path}`),
        path,
        method,
        auth: { kind: "loopback", scopes: ["admin"] },
        json: (_res, status, data) => { result = { status, body: data }; },
        readBody: async () => body ?? {},
      });
      return out === PASS ? PASS : result!;
    };

    await invoke("POST", `/api/bots/${botA}/sheet/action`, {
      action: "add_item",
      title: "Needs decision",
      priority: "needs_user",
    });

    const overview = await invoke("GET", "/api/bot-sheets") as {
      status: number;
      body: { sheets: Array<{ botId: string; openCount: number; needsUserCount: number }>; totalOpen: number; totalUrgent: number; totalNeedsUser: number };
    };
    expect(overview.status).toBe(200);
    expect(overview.body.sheets).toHaveLength(1);
    expect(overview.body.sheets[0]).toMatchObject({ botId: botA, openCount: 1, needsUserCount: 1 });
    expect(overview.body.totalOpen).toBe(1);
    expect(overview.body.totalUrgent).toBe(1);
    expect(overview.body.totalNeedsUser).toBe(1);
  });
});
