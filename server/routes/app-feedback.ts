// LexeBot: this file is new, not part of OpenMausBot.
// LexeBot: public REST routes (`/api/app-feedback`) and internal bot-tool route (`/api/internal/app-feedback`)
// for the in-app Bugs & Changes board.
import type { ServerResponse } from "node:http";
import { z } from "zod";

import {
  APP_FEEDBACK_KINDS,
  APP_FEEDBACK_LIMITS,
  APP_FEEDBACK_SEVERITIES,
  APP_FEEDBACK_STATUSES,
  type AppFeedbackResponse,
} from "../../shared/app-feedback.ts";
import { AppFeedbackError, AppFeedbackStore, formatAppFeedbackForTool } from "../app-feedback.ts";
import type { RequestAuth } from "../request-auth.ts";
import type { HelperToolContext } from "./helper-tools.ts";
import { PASS, type RouteHandler } from "./table.ts";

export const APP_FEEDBACK_INTERNAL_PATH = "/api/internal/app-feedback";

const kindSchema = z.enum(APP_FEEDBACK_KINDS);
const statusSchema = z.enum(APP_FEEDBACK_STATUSES);
const severitySchema = z.enum(APP_FEEDBACK_SEVERITIES);

const createSchema = z.object({
  kind: kindSchema.optional(),
  severity: severitySchema.optional(),
  title: z.string().min(1).max(APP_FEEDBACK_LIMITS.titleMax),
  description: z.string().max(APP_FEEDBACK_LIMITS.descriptionMax).optional(),
  area: z.string().max(APP_FEEDBACK_LIMITS.areaMax).optional(),
  author: z.string().max(APP_FEEDBACK_LIMITS.authorMax).optional(),
  botId: z.string().max(64).optional(),
  botName: z.string().max(APP_FEEDBACK_LIMITS.authorMax).optional(),
  threadId: z.string().max(128).optional(),
  platform: z.string().max(APP_FEEDBACK_LIMITS.platformMax).optional(),
  appVersion: z.string().max(APP_FEEDBACK_LIMITS.appVersionMax).optional(),
});

const patchSchema = z.object({
  kind: kindSchema.optional(),
  status: statusSchema.optional(),
  severity: severitySchema.optional(),
  title: z.string().min(1).max(APP_FEEDBACK_LIMITS.titleMax).optional(),
  description: z.string().max(APP_FEEDBACK_LIMITS.descriptionMax).optional(),
  area: z.string().max(APP_FEEDBACK_LIMITS.areaMax).nullable().optional(),
});

const noteSchema = z.object({
  text: z.string().min(1).max(APP_FEEDBACK_LIMITS.noteMax),
  author: z.string().max(APP_FEEDBACK_LIMITS.authorMax).optional(),
});

export type AppFeedbackBroadcast = (frame: {
  kind: "app.feedback";
  openCount: number;
  bugCount: number;
  updatedAt: number;
}, opts?: { adminOnly?: boolean }) => void;

export interface AppFeedbackRouteDeps {
  store: AppFeedbackStore;
  broadcast: AppFeedbackBroadcast;
  authorFor?(auth: RequestAuth): string;
}

function emitChanged(broadcast: AppFeedbackBroadcast, response: AppFeedbackResponse): void {
  broadcast({
    kind: "app.feedback",
    openCount: response.openCount + response.inProgressCount,
    bugCount: response.bugCount + response.botIssueCount,
    updatedAt: response.updatedAt,
  }, { adminOnly: true });
}

function replyFeedbackError(
  reply: (res: ServerResponse, status: number, body: unknown) => void,
  res: ServerResponse,
  error: unknown,
): void {
  if (!(error instanceof AppFeedbackError)) throw error;
  reply(res, error.status, { error: error.message, code: error.code });
}

export function createAppFeedbackRoutes(deps: AppFeedbackRouteDeps): RouteHandler {
  return async ({ req, res, path, method, auth, json: reply, readBody }) => {
    if (path === "/api/app-feedback") {
      if (method === "GET") {
        return reply(res, 200, deps.store.list());
      }
      if (method === "POST") {
        const parsed = createSchema.safeParse(await readBody(req));
        if (!parsed.success) return reply(res, 400, { error: "Invalid bug/change entry." });
        try {
          const author = parsed.data.author?.trim() || deps.authorFor?.(auth) || "Nutzer";
          const { response, item } = deps.store.add({
            ...parsed.data,
            source: "user",
            author,
          });
          emitChanged(deps.broadcast, response);
          return reply(res, 201, { ok: true, item, ...response });
        } catch (error) {
          return replyFeedbackError(reply, res, error);
        }
      }
      return reply(res, 405, { error: "method not allowed" });
    }

    if (path === "/api/app-feedback/clear-done") {
      if (method !== "POST") return reply(res, 405, { error: "method not allowed" });
      const response = deps.store.clearDone();
      emitChanged(deps.broadcast, response);
      return reply(res, 200, { ok: true, ...response });
    }

    const noteMatch = path.match(/^\/api\/app-feedback\/([\w-]+)\/notes$/);
    if (noteMatch) {
      if (method !== "POST") return reply(res, 405, { error: "method not allowed" });
      const parsed = noteSchema.safeParse(await readBody(req));
      if (!parsed.success) return reply(res, 400, { error: "Invalid note." });
      try {
        const author = parsed.data.author?.trim() || deps.authorFor?.(auth) || "Nutzer";
        const { response, item, note } = deps.store.addNote(noteMatch[1]!, {
          text: parsed.data.text,
          author,
          source: "user",
        });
        emitChanged(deps.broadcast, response);
        return reply(res, 200, { ok: true, item, note, ...response });
      } catch (error) {
        return replyFeedbackError(reply, res, error);
      }
    }

    const itemMatch = path.match(/^\/api\/app-feedback\/([\w-]+)$/);
    if (itemMatch) {
      const id = itemMatch[1]!;
      if (method === "PATCH") {
        const parsed = patchSchema.safeParse(await readBody(req));
        if (!parsed.success) return reply(res, 400, { error: "Invalid update payload." });
        try {
          const { response, item } = deps.store.update(id, parsed.data);
          emitChanged(deps.broadcast, response);
          return reply(res, 200, { ok: true, item, ...response });
        } catch (error) {
          return replyFeedbackError(reply, res, error);
        }
      }
      if (method === "DELETE") {
        try {
          const response = deps.store.remove(id);
          emitChanged(deps.broadcast, response);
          return reply(res, 200, { ok: true, ...response });
        } catch (error) {
          return replyFeedbackError(reply, res, error);
        }
      }
      return reply(res, 405, { error: "method not allowed" });
    }

    return PASS;
  };
}

export interface AppFeedbackInternalDeps {
  store: AppFeedbackStore;
  botName(botId: string): string;
  broadcast: AppFeedbackBroadcast;
  allowed?(botId: string, threadId: string): boolean;
}

const internalFeedbackSchema = z.object({
  action: z.enum(["list", "add", "add_note", "set_status"]),
  id: z.string().min(1).max(64).optional(),
  kind: kindSchema.optional(),
  severity: severitySchema.optional(),
  status: statusSchema.optional(),
  title: z.string().max(APP_FEEDBACK_LIMITS.titleMax).optional(),
  description: z.string().max(APP_FEEDBACK_LIMITS.descriptionMax).optional(),
  area: z.string().max(APP_FEEDBACK_LIMITS.areaMax).optional(),
  note: z.string().max(APP_FEEDBACK_LIMITS.noteMax).optional(),
  include_done: z.boolean().optional(),
});

export function createAppFeedbackInternalRoutes(deps: AppFeedbackInternalDeps) {
  return async (ctx: HelperToolContext & { threadId?: string }): Promise<typeof PASS | void> => {
    if (ctx.method !== "POST" || ctx.path !== APP_FEEDBACK_INTERNAL_PATH) return PASS;
    if (deps.allowed && !deps.allowed(ctx.botId, ctx.threadId ?? "")) {
      return void ctx.json(ctx.res, 403, { error: "Bugs & changes tools are disabled for this bot." });
    }
    const parsed = internalFeedbackSchema.safeParse(await ctx.readBody());
    if (!parsed.success) return void ctx.json(ctx.res, 400, { error: "Invalid app_feedback arguments." });
    const data = parsed.data;
    const botName = deps.botName(ctx.botId) || "Bot";
    try {
      if (data.action === "list") {
        return void ctx.json(ctx.res, 200, { text: formatAppFeedbackForTool(deps.store.list(), data.include_done === true) });
      }
      if (data.action === "add") {
        const { response, item, deduplicated } = deps.store.add({
          kind: data.kind ?? "bot_issue",
          severity: data.severity ?? "normal",
          title: data.title ?? "",
          description: data.description ?? "",
          area: data.area,
          source: "bot",
          author: botName,
          botId: ctx.botId,
          botName,
          threadId: ctx.threadId,
        });
        emitChanged(deps.broadcast, response);
        const prefix = deduplicated
          ? `Existing open entry updated (${item.id}): ${item.title}`
          : `Added to Bugs & Changes (${item.id}): [${item.kind}] ${item.title}`;
        return void ctx.json(ctx.res, 200, { text: `${prefix}\n\n${formatAppFeedbackForTool(response)}` });
      }
      if (data.action === "add_note") {
        if (!data.id) return void ctx.json(ctx.res, 400, { error: "Provide id for add_note." });
        const { response, item } = deps.store.addNote(data.id, {
          text: data.note ?? data.description ?? "",
          author: botName,
          source: "bot",
          botId: ctx.botId,
        });
        emitChanged(deps.broadcast, response);
        return void ctx.json(ctx.res, 200, { text: `Added note to ${item.id} (${item.title}).` });
      }
      if (!data.id || !data.status) return void ctx.json(ctx.res, 400, { error: "Provide id and status for set_status." });
      const target = deps.store.list().items.find((entry) => entry.id === data.id);
      if (target && (target.source === "user" || (target.botId && target.botId !== ctx.botId))) {
        return void ctx.json(ctx.res, 403, { error: "Bots can only change the status of their own reported entries." });
      }
      const { response, item } = deps.store.update(data.id, { status: data.status });
      emitChanged(deps.broadcast, response);
      return void ctx.json(ctx.res, 200, { text: `Updated ${item.id} (${item.title}) to ${item.status}.` });
    } catch (error) {
      if (error instanceof AppFeedbackError) return void ctx.json(ctx.res, error.status, { error: error.message });
      throw error;
    }
  };
}
