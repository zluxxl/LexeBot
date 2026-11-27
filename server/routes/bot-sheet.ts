// LexeBot: this file is new, not part of OpenMausBot.
//
// Public REST routes (`/api/bots/:botId/sheet`, `/api/bots/:botId/sheet/action`) and the internal
// bot-tool route (`/api/internal/bot-sheet`) for each bot's Notion-style focus sheet.
import type { ServerResponse } from "node:http";
import { z } from "zod";

import {
  BOT_SHEET_LIMITS,
  sheetNeedsUserCount,
  type BotSheetAction,
  type BotSheetItem,
  type BotSheetOverviewEntry,
  type BotSheetPriority,
  type BotSheetResponse,
  type BotSheetsOverviewResponse,
} from "../../shared/bot-sheet.ts";
import {
  BotSheetError,
  applyBotSheetAction,
  formatBotSheetForTool,
  readBotSheet,
  saveBotSheet,
} from "../bot-sheet.ts";
import type { RequestAuth } from "../request-auth.ts";
import type { HelperToolContext } from "./helper-tools.ts";
import { PASS, type RouteHandler } from "./table.ts";

export const BOT_SHEET_INTERNAL_PATH = "/api/internal/bot-sheet";

const prioritySchema = z.enum(["important", "needs_user", "normal"]);

const itemSchema = z.object({
  id: z.string().min(1).max(64),
  title: z.string().min(1).max(BOT_SHEET_LIMITS.itemTitleMax),
  note: z.string().max(BOT_SHEET_LIMITS.itemNoteMax).optional(),
  priority: prioritySchema.default("normal"),
  done: z.boolean().default(false),
  createdAt: z.number().finite(),
  updatedAt: z.number().finite(),
  completedAt: z.number().finite().optional(),
  updatedBy: z.enum(["bot", "user"]).default("user"),
});

const putSheetSchema = z.object({
  title: z.string().max(BOT_SHEET_LIMITS.titleMax).nullable().optional(),
  items: z.array(itemSchema).max(BOT_SHEET_LIMITS.maxItems).optional(),
  notes: z.string().max(BOT_SHEET_LIMITS.notesMax).optional(),
  expectedHash: z.string().optional(),
});

const actionSchema: z.ZodType<BotSheetAction> = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("add_item"),
    title: z.string().min(1).max(BOT_SHEET_LIMITS.itemTitleMax),
    note: z.string().max(BOT_SHEET_LIMITS.itemNoteMax).optional(),
    priority: prioritySchema.optional(),
  }),
  z.object({
    action: z.literal("update_item"),
    id: z.string().min(1).max(64),
    title: z.string().min(1).max(BOT_SHEET_LIMITS.itemTitleMax).optional(),
    note: z.string().max(BOT_SHEET_LIMITS.itemNoteMax).nullable().optional(),
    priority: prioritySchema.optional(),
    done: z.boolean().optional(),
  }),
  z.object({
    action: z.literal("toggle_item"),
    id: z.string().min(1).max(64),
    done: z.boolean().optional(),
  }),
  z.object({
    action: z.literal("remove_item"),
    id: z.string().min(1).max(64),
  }),
  z.object({ action: z.literal("clear_done") }),
  z.object({
    action: z.literal("set_notes"),
    notes: z.string().max(BOT_SHEET_LIMITS.notesMax),
    mode: z.enum(["replace", "append"]).optional(),
  }),
  z.object({
    action: z.literal("set_title"),
    title: z.string().max(BOT_SHEET_LIMITS.titleMax),
  }),
]);

export type BotSheetBroadcast = (frame: {
  kind: "bot.sheet";
  botId: string;
  openCount: number;
  urgentCount: number;
  updatedAt: number;
}) => void;

export interface BotSheetRouteDeps {
  bot(id: string): { id: string } | null | undefined;
  bots?(): ReadonlyArray<{ id: string; hidden?: boolean }>;
  visible?(auth: RequestAuth, botId: string): boolean;
  broadcast: BotSheetBroadcast;
}

function replySheetError(
  reply: (res: ServerResponse, status: number, body: unknown) => void,
  res: ServerResponse,
  error: unknown,
): void {
  if (!(error instanceof BotSheetError)) throw error;
  if (error.code === "conflict") {
    reply(res, error.status, {
      error: error.message,
      code: error.code,
      current: error.current,
      currentHash: error.currentHash,
    });
    return;
  }
  reply(res, error.status, { error: error.message, code: error.code });
}

function emitChanged(broadcast: BotSheetBroadcast, botId: string, result: BotSheetResponse): void {
  broadcast({
    kind: "bot.sheet",
    botId,
    openCount: result.openCount,
    urgentCount: result.urgentCount,
    updatedAt: result.sheet.updatedAt,
  });
}

export function createBotSheetRoutes(deps: BotSheetRouteDeps): RouteHandler {
  return async ({ req, res, path, method, auth, json: reply, readBody }) => {
    if (path === "/api/bot-sheets") {
      if (method !== "GET") return reply(res, 405, { error: "method not allowed" });
      const list = deps.bots ? deps.bots() : [];
      const sheets: BotSheetOverviewEntry[] = [];
      let totalOpen = 0;
      let totalUrgent = 0;
      let totalNeedsUser = 0;
      for (const candidate of list) {
        if (candidate.hidden) continue;
        if (deps.visible && !deps.visible(auth, candidate.id)) continue;
        const result = readBotSheet(candidate.id);
        const needsUserCount = sheetNeedsUserCount(result.sheet);
        sheets.push({ botId: candidate.id, ...result, needsUserCount });
        totalOpen += result.openCount;
        totalUrgent += result.urgentCount;
        totalNeedsUser += needsUserCount;
      }
      const payload: BotSheetsOverviewResponse = { sheets, totalOpen, totalUrgent, totalNeedsUser };
      return reply(res, 200, payload);
    }

    const base = path.match(/^\/api\/bots\/([\w-]+)\/sheet$/);
    if (base) {
      const botId = base[1]!;
      if (!deps.bot(botId) || (deps.visible && !deps.visible(auth, botId))) {
        return reply(res, 404, { error: "no such bot" });
      }
      if (method === "GET") {
        try {
          return reply(res, 200, readBotSheet(botId));
        } catch (error) {
          return replySheetError(reply, res, error);
        }
      }
      if (method === "PUT") {
        const parsed = putSheetSchema.safeParse(await readBody(req));
        if (!parsed.success) return reply(res, 400, { error: "Invalid sheet payload." });
        try {
          const result = saveBotSheet(
            botId,
            {
              ...(parsed.data.title !== undefined ? { title: parsed.data.title } : {}),
              ...(parsed.data.items !== undefined ? { items: parsed.data.items as BotSheetItem[] } : {}),
              ...(parsed.data.notes !== undefined ? { notes: parsed.data.notes } : {}),
            },
            { actor: "user", expectedHash: parsed.data.expectedHash },
          );
          emitChanged(deps.broadcast, botId, result);
          return reply(res, 200, { ok: true, ...result });
        } catch (error) {
          return replySheetError(reply, res, error);
        }
      }
      return reply(res, 405, { error: "method not allowed" });
    }

    const act = path.match(/^\/api\/bots\/([\w-]+)\/sheet\/action$/);
    if (act) {
      const botId = act[1]!;
      if (!deps.bot(botId) || (deps.visible && !deps.visible(auth, botId))) {
        return reply(res, 404, { error: "no such bot" });
      }
      if (method !== "POST") return reply(res, 405, { error: "method not allowed" });
      const parsed = actionSchema.safeParse(await readBody(req));
      if (!parsed.success) return reply(res, 400, { error: "Invalid sheet action." });
      try {
        const { response, item } = applyBotSheetAction(botId, parsed.data, { actor: "user" });
        emitChanged(deps.broadcast, botId, response);
        return reply(res, 200, { ok: true, ...response, ...(item ? { item } : {}) });
      } catch (error) {
        return replySheetError(reply, res, error);
      }
    }

    return PASS;
  };
}

export interface BotSheetInternalDeps {
  broadcast: BotSheetBroadcast;
  refusal?(ctx: { botId: string; threadId: string }): string | null;
}

const internalSheetSchema = z.object({
  action: z.enum(["read", "add_item", "update_item", "complete_item", "reopen_item", "remove_item", "clear_done", "set_notes", "set_title"]),
  id: z.string().min(1).max(64).optional(),
  title: z.string().max(BOT_SHEET_LIMITS.itemTitleMax).optional(),
  note: z.string().max(BOT_SHEET_LIMITS.itemNoteMax).nullable().optional(),
  priority: prioritySchema.optional(),
  done: z.boolean().optional(),
  notes: z.string().max(BOT_SHEET_LIMITS.notesMax).optional(),
  mode: z.enum(["replace", "append"]).optional(),
});

export function createBotSheetInternalRoutes(deps: BotSheetInternalDeps) {
  return async (ctx: HelperToolContext & { threadId?: string }): Promise<typeof PASS | void> => {
    if (ctx.method !== "POST" || ctx.path !== BOT_SHEET_INTERNAL_PATH) return PASS;
    const refused = deps.refusal?.({ botId: ctx.botId, threadId: ctx.threadId ?? "" }) ?? null;
    if (refused) return void ctx.json(ctx.res, 403, { error: refused });
    const raw = await ctx.readBody();
    const parsed = internalSheetSchema.safeParse(raw);
    if (!parsed.success) return void ctx.json(ctx.res, 400, { error: "Invalid bot_sheet arguments." });
    const data = parsed.data;
    try {
      if (data.action === "read") {
        const { sheet } = readBotSheet(ctx.botId);
        return void ctx.json(ctx.res, 200, { text: formatBotSheetForTool(sheet) });
      }
      let mapped: BotSheetAction;
      if (data.action === "add_item") {
        mapped = { action: "add_item", title: data.title ?? "", ...(data.note ? { note: data.note } : {}), ...(data.priority ? { priority: data.priority as BotSheetPriority } : {}) };
      } else if (data.action === "update_item") {
        if (!data.id) return void ctx.json(ctx.res, 400, { error: "Provide id for update_item." });
        mapped = { action: "update_item", id: data.id, ...(data.title !== undefined ? { title: data.title } : {}), ...(data.note !== undefined ? { note: data.note } : {}), ...(data.priority ? { priority: data.priority } : {}), ...(data.done !== undefined ? { done: data.done } : {}) };
      } else if (data.action === "complete_item") {
        if (!data.id) return void ctx.json(ctx.res, 400, { error: "Provide id for complete_item." });
        mapped = { action: "toggle_item", id: data.id, done: true };
      } else if (data.action === "reopen_item") {
        if (!data.id) return void ctx.json(ctx.res, 400, { error: "Provide id for reopen_item." });
        mapped = { action: "toggle_item", id: data.id, done: false };
      } else if (data.action === "remove_item") {
        if (!data.id) return void ctx.json(ctx.res, 400, { error: "Provide id for remove_item." });
        mapped = { action: "remove_item", id: data.id };
      } else if (data.action === "clear_done") {
        mapped = { action: "clear_done" };
      } else if (data.action === "set_notes") {
        mapped = { action: "set_notes", notes: data.notes ?? "", ...(data.mode ? { mode: data.mode } : {}) };
      } else {
        mapped = { action: "set_title", title: data.title ?? "" };
      }
      const { response, item } = applyBotSheetAction(ctx.botId, mapped, { actor: "bot" });
      emitChanged(deps.broadcast, ctx.botId, response);
      const summary = item
        ? `Updated sheet (${data.action}: [${item.id}] ${item.title}).\n\n${formatBotSheetForTool(response.sheet)}`
        : `Updated sheet (${data.action}).\n\n${formatBotSheetForTool(response.sheet)}`;
      return void ctx.json(ctx.res, 200, { text: summary });
    } catch (error) {
      if (error instanceof BotSheetError) return void ctx.json(ctx.res, error.status, { error: error.message });
      throw error;
    }
  };
}
