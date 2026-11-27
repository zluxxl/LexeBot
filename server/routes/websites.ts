// LexeBot: this file is new, not part of OpenMausBot.
// LexeBot: public REST routes (`/api/websites`) and internal bot-tool route (`/api/internal/websites`)
// for the Website Hub.
import type { ServerResponse } from "node:http";
import { z } from "zod";

import {
  WEBSITE_LIMITS,
  WEBSITE_STATUSES,
  type WebsiteCatalogResponse,
} from "../../shared/websites.ts";
import {
  formatWebsitesForTool,
  WebsiteCatalogError,
  WebsiteCatalogStore,
} from "../websites.ts";
import type { HelperToolContext } from "./helper-tools.ts";
import { PASS, type RouteHandler } from "./table.ts";

export const WEBSITES_INTERNAL_PATH = "/api/internal/websites";

const statusSchema = z.enum(WEBSITE_STATUSES);

const createWebsiteSchema = z.object({
  title: z.string().min(1).max(WEBSITE_LIMITS.titleMax),
  category: z.string().max(WEBSITE_LIMITS.categoryMax).optional(),
  client: z.string().max(WEBSITE_LIMITS.clientMax).optional(),
  purpose: z.string().max(WEBSITE_LIMITS.purposeMax).optional(),
  status: statusSchema.optional(),
  url: z.string().max(WEBSITE_LIMITS.urlMax).optional(),
  localPath: z.string().max(WEBSITE_LIMITS.localPathMax).optional(),
  tags: z.array(z.string().max(WEBSITE_LIMITS.tagMax)).max(WEBSITE_LIMITS.maxTags).optional(),
  notes: z.string().max(WEBSITE_LIMITS.notesMax).optional(),
  order: z.number().finite().optional(),
});

const patchWebsiteSchema = z.object({
  title: z.string().min(1).max(WEBSITE_LIMITS.titleMax).optional(),
  category: z.string().max(WEBSITE_LIMITS.categoryMax).optional(),
  client: z.string().max(WEBSITE_LIMITS.clientMax).optional(),
  purpose: z.string().max(WEBSITE_LIMITS.purposeMax).optional(),
  status: statusSchema.optional(),
  url: z.string().max(WEBSITE_LIMITS.urlMax).nullable().optional(),
  localPath: z.string().max(WEBSITE_LIMITS.localPathMax).nullable().optional(),
  tags: z.array(z.string().max(WEBSITE_LIMITS.tagMax)).max(WEBSITE_LIMITS.maxTags).optional(),
  notes: z.string().max(WEBSITE_LIMITS.notesMax).optional(),
  order: z.number().finite().optional(),
});

const organizeItemSchema = z.object({
  id: z.string().min(1).max(64),
  title: z.string().max(WEBSITE_LIMITS.titleMax).optional(),
  category: z.string().max(WEBSITE_LIMITS.categoryMax).optional(),
  client: z.string().max(WEBSITE_LIMITS.clientMax).optional(),
  purpose: z.string().max(WEBSITE_LIMITS.purposeMax).optional(),
  status: statusSchema.optional(),
  tags: z.array(z.string().max(WEBSITE_LIMITS.tagMax)).max(WEBSITE_LIMITS.maxTags).optional(),
  order: z.number().finite().optional(),
});

const organizeSchema = z.object({
  items: z.array(organizeItemSchema).min(1).max(WEBSITE_LIMITS.maxEntries),
});

export type WebsitesBroadcast = (frame: {
  kind: "websites.changed";
  count: number;
  updatedAt: number;
}, opts?: { adminOnly?: boolean }) => void;

export interface WebsitesRouteDeps {
  store: WebsiteCatalogStore;
  broadcast: WebsitesBroadcast;
}

function emitChanged(broadcast: WebsitesBroadcast, response: WebsiteCatalogResponse): void {
  broadcast({
    kind: "websites.changed",
    count: response.websites.length,
    updatedAt: response.updatedAt,
  }, { adminOnly: true });
}

function replyWebsiteError(
  reply: (res: ServerResponse, status: number, body: unknown) => void,
  res: ServerResponse,
  error: unknown,
): void {
  if (!(error instanceof WebsiteCatalogError)) throw error;
  reply(res, error.status, { error: error.message, code: error.code });
}

export function createWebsitesRoutes(deps: WebsitesRouteDeps): RouteHandler {
  return async ({ req, res, path, method, json: reply, readBody }) => {
    if (path === "/api/websites") {
      if (method === "GET") {
        return reply(res, 200, deps.store.list());
      }
      if (method === "POST") {
        const parsed = createWebsiteSchema.safeParse(await readBody(req));
        if (!parsed.success) return reply(res, 400, { error: "Invalid website entry." });
        try {
          const { response, item } = deps.store.upsert(parsed.data);
          emitChanged(deps.broadcast, response);
          return reply(res, 201, { ok: true, item, ...response });
        } catch (error) {
          return replyWebsiteError(reply, res, error);
        }
      }
      return reply(res, 405, { error: "method not allowed" });
    }

    if (path === "/api/websites/organize") {
      if (method !== "POST") return reply(res, 405, { error: "method not allowed" });
      const parsed = organizeSchema.safeParse(await readBody(req));
      if (!parsed.success) return reply(res, 400, { error: "Invalid organize payload." });
      const { response, changed } = deps.store.organize(parsed.data.items);
      emitChanged(deps.broadcast, response);
      return reply(res, 200, { ok: true, changed, ...response });
    }

    const itemMatch = path.match(/^\/api\/websites\/([\w-]+)$/);
    if (itemMatch) {
      const id = itemMatch[1]!;
      if (method === "GET") {
        const item = deps.store.get(id);
        return item ? reply(res, 200, { item }) : reply(res, 404, { error: "Website not found." });
      }
      if (method === "PATCH") {
        const parsed = patchWebsiteSchema.safeParse(await readBody(req));
        if (!parsed.success) return reply(res, 400, { error: "Invalid website update." });
        try {
          const { response, item } = deps.store.update(id, parsed.data);
          emitChanged(deps.broadcast, response);
          return reply(res, 200, { ok: true, item, ...response });
        } catch (error) {
          return replyWebsiteError(reply, res, error);
        }
      }
      if (method === "DELETE") {
        try {
          const response = deps.store.remove(id);
          emitChanged(deps.broadcast, response);
          return reply(res, 200, { ok: true, ...response });
        } catch (error) {
          return replyWebsiteError(reply, res, error);
        }
      }
      return reply(res, 405, { error: "method not allowed" });
    }

    return PASS;
  };
}

export interface WebsitesInternalDeps {
  store: WebsiteCatalogStore;
  botName(botId: string): string;
  rootsFor(botId: string, threadId: string): readonly string[];
  broadcast: WebsitesBroadcast;
  allowed?(botId: string, threadId: string): boolean;
  team?: boolean;
}

const internalWebsiteSchema = z.object({
  action: z.enum(["list", "register", "update", "organize", "remove"]),
  id: z.string().min(1).max(64).optional(),
  title: z.string().max(WEBSITE_LIMITS.titleMax).optional(),
  category: z.string().max(WEBSITE_LIMITS.categoryMax).optional(),
  client: z.string().max(WEBSITE_LIMITS.clientMax).optional(),
  purpose: z.string().max(WEBSITE_LIMITS.purposeMax).optional(),
  status: statusSchema.optional(),
  url: z.string().max(WEBSITE_LIMITS.urlMax).nullable().optional(),
  local_path: z.string().max(WEBSITE_LIMITS.localPathMax).nullable().optional(),
  tags: z.array(z.string().max(WEBSITE_LIMITS.tagMax)).max(WEBSITE_LIMITS.maxTags).optional(),
  notes: z.string().max(WEBSITE_LIMITS.notesMax).optional(),
  order: z.number().finite().optional(),
  items: z.array(organizeItemSchema).max(WEBSITE_LIMITS.maxEntries).optional(),
});

export function createWebsitesInternalRoutes(deps: WebsitesInternalDeps) {
  return async (ctx: HelperToolContext & { threadId?: string }): Promise<typeof PASS | void> => {
    if (ctx.method !== "POST" || ctx.path !== WEBSITES_INTERNAL_PATH) return PASS;
    if (deps.allowed && !deps.allowed(ctx.botId, ctx.threadId ?? "")) {
      return void ctx.json(ctx.res, 403, { error: "Website hub tools are disabled for this bot." });
    }
    const parsed = internalWebsiteSchema.safeParse(await ctx.readBody());
    if (!parsed.success) return void ctx.json(ctx.res, 400, { error: "Invalid website_catalog arguments." });
    const data = parsed.data;
    const botName = deps.botName(ctx.botId) || "Bot";
    const scopedRoots = deps.rootsFor(ctx.botId, ctx.threadId ?? "");
    const mutationOpts = { scopedRoots, actorBotId: ctx.botId, team: deps.team === true };

    try {
      if (data.action === "list") {
        return void ctx.json(ctx.res, 200, { text: formatWebsitesForTool(deps.store.list(), { viewerBotId: ctx.botId }) });
      }
      if (data.action === "register") {
        const { response, item, updated } = deps.store.upsert(
          {
            id: data.id,
            title: data.title ?? "",
            category: data.category,
            client: data.client,
            purpose: data.purpose,
            status: data.status,
            url: data.url,
            localPath: data.local_path,
            tags: data.tags,
            notes: data.notes,
            order: data.order,
            botId: ctx.botId,
            botName,
            threadId: ctx.threadId,
          },
          mutationOpts,
        );
        emitChanged(deps.broadcast, response);
        const verb = updated ? "Updated website" : "Registered website";
        return void ctx.json(ctx.res, 200, {
          text: `${verb} ${item.id}: "${item.title}" [${item.category}] (${item.status})${item.client ? ` for ${item.client}` : ""}. It is now visible and previewable on the Websites page.\n\n${formatWebsitesForTool(response, { viewerBotId: ctx.botId })}`,
        });
      }
      if (data.action === "update") {
        if (!data.id) return void ctx.json(ctx.res, 400, { error: "Provide id for update." });
        const { response, item } = deps.store.update(
          data.id,
          {
            title: data.title,
            category: data.category,
            client: data.client,
            purpose: data.purpose,
            status: data.status,
            url: data.url,
            localPath: data.local_path,
            tags: data.tags,
            notes: data.notes,
            order: data.order,
          },
          mutationOpts,
        );
        emitChanged(deps.broadcast, response);
        return void ctx.json(ctx.res, 200, {
          text: `Updated ${item.id}: "${item.title}" [${item.category}] (${item.status}).`,
        });
      }
      if (data.action === "organize") {
        if (!data.items?.length) return void ctx.json(ctx.res, 400, { error: "Provide items array for organize." });
        const { response, changed } = deps.store.organize(data.items, { actorBotId: ctx.botId, team: deps.team === true });
        emitChanged(deps.broadcast, response);
        return void ctx.json(ctx.res, 200, {
          text: `Organized ${changed} website(s).\n\n${formatWebsitesForTool(response, { viewerBotId: ctx.botId })}`,
        });
      }
      if (!data.id) return void ctx.json(ctx.res, 400, { error: "Provide id for remove." });
      const response = deps.store.remove(data.id, { actorBotId: ctx.botId });
      emitChanged(deps.broadcast, response);
      return void ctx.json(ctx.res, 200, {
        text: `Removed ${data.id} from Website Hub.\n\n${formatWebsitesForTool(response, { viewerBotId: ctx.botId })}`,
      });
    } catch (error) {
      if (error instanceof WebsiteCatalogError) return void ctx.json(ctx.res, error.status, { error: error.message });
      throw error;
    }
  };
}
