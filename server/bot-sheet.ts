// LexeBot: this file is new, not part of OpenMausBot.
//
// Persistent per-bot Notion-style sheet stored as `sheet.json` inside each bot's workspace folder
// (travels automatically with backups and bot moves). Supports conflict-safe hash saves, atomic
// item mutations, and a compact live prompt block so the bot stays aligned with the user's sheet.
import { createHash, randomBytes } from "node:crypto";
import { copyFileSync, existsSync, lstatSync, readFileSync, realpathSync } from "node:fs";
import { isAbsolute, join, relative } from "node:path";

import {
  BOT_SHEET_LIMITS,
  emptyBotSheet,
  isBotSheetPriority,
  sheetCounts,
  sortDoneSheetItems,
  sortOpenSheetItems,
  type BotSheet,
  type BotSheetAction,
  type BotSheetActor,
  type BotSheetItem,
  type BotSheetPriority,
  type BotSheetResponse,
} from "../shared/bot-sheet.ts";
import { writeFileAtomic } from "./atomic.ts";
import { redactSecretsInText } from "./redact.ts";
import { ensureWorkspace, workspaceDir } from "./workspace.ts";

const BOT_ID = /^[\w-]{1,128}$/;
const SHEET_FILE = "sheet.json";
const MAX_SHEET_FILE_BYTES = 512_000;
const PROMPT_MAX_OPEN_ITEMS = 15;
const PROMPT_NOTES_EXCERPT_CHARS = 400;

export type BotSheetErrorCode = "invalid" | "not_found" | "conflict" | "too_large";

export class BotSheetError extends Error {
  readonly status: number;
  readonly code: BotSheetErrorCode;
  readonly current?: BotSheet;
  readonly currentHash?: string;
  constructor(status: number, code: BotSheetErrorCode, message: string, conflict?: { current: BotSheet; currentHash: string }) {
    super(message);
    this.name = "BotSheetError";
    this.status = status;
    this.code = code;
    if (conflict) {
      this.current = conflict.current;
      this.currentHash = conflict.currentHash;
    }
  }
}

function assertBotId(botId: string): void {
  if (!BOT_ID.test(botId)) throw new BotSheetError(400, "invalid", "Invalid bot id.");
}

export function botSheetPath(botId: string): string {
  assertBotId(botId);
  return join(workspaceDir(botId), SHEET_FILE);
}

function cleanLine(raw: unknown, max: number): string {
  if (typeof raw !== "string") return "";
  return redactSecretsInText(raw).replace(/\s+/g, " ").trim().slice(0, max);
}

function cleanNote(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = redactSecretsInText(raw).replace(/\r\n/g, "\n").trim().slice(0, BOT_SHEET_LIMITS.itemNoteMax);
  return trimmed || undefined;
}

function cleanNotes(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return redactSecretsInText(raw).replace(/\r\n/g, "\n").slice(0, BOT_SHEET_LIMITS.notesMax);
}

function cleanTitle(raw: unknown): string | undefined {
  const value = cleanLine(raw, BOT_SHEET_LIMITS.titleMax);
  return value || undefined;
}

function cleanActor(raw: unknown, fallback: BotSheetActor = "user"): BotSheetActor {
  return raw === "bot" || raw === "user" ? raw : fallback;
}

function makeItemId(existing: readonly BotSheetItem[]): string {
  const taken = new Set(existing.map((item) => item.id));
  for (let i = 0; i < 10; i++) {
    const candidate = randomBytes(4).toString("hex");
    if (!taken.has(candidate)) return candidate;
  }
  return `${Date.now().toString(36)}-${randomBytes(3).toString("hex")}`;
}

function parseItem(raw: unknown): BotSheetItem | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  const id = typeof record.id === "string" && /^[\w-]{1,64}$/.test(record.id) ? record.id : null;
  const title = cleanLine(record.title, BOT_SHEET_LIMITS.itemTitleMax);
  if (!id || !title) return null;
  const createdAt = typeof record.createdAt === "number" && Number.isFinite(record.createdAt) ? record.createdAt : Date.now();
  const updatedAt = typeof record.updatedAt === "number" && Number.isFinite(record.updatedAt) ? record.updatedAt : createdAt;
  const done = record.done === true;
  const completedAt = done && typeof record.completedAt === "number" && Number.isFinite(record.completedAt) ? record.completedAt : undefined;
  const note = cleanNote(record.note);
  return {
    id,
    title,
    ...(note ? { note } : {}),
    priority: isBotSheetPriority(record.priority) ? record.priority : "normal",
    done,
    createdAt,
    updatedAt,
    ...(completedAt !== undefined ? { completedAt } : {}),
    updatedBy: cleanActor(record.updatedBy),
  };
}

export function normalizeBotSheet(raw: unknown): BotSheet {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return emptyBotSheet();
  const record = raw as Record<string, unknown>;
  const seen = new Set<string>();
  const items: BotSheetItem[] = [];
  if (Array.isArray(record.items)) {
    for (const candidate of record.items) {
      const parsed = parseItem(candidate);
      if (!parsed || seen.has(parsed.id)) continue;
      seen.add(parsed.id);
      items.push(parsed);
      if (items.length >= BOT_SHEET_LIMITS.maxItems) break;
    }
  }
  const title = cleanTitle(record.title);
  const updatedAt = typeof record.updatedAt === "number" && Number.isFinite(record.updatedAt) ? record.updatedAt : 0;
  return {
    version: 1,
    ...(title ? { title } : {}),
    items,
    notes: cleanNotes(record.notes),
    updatedAt,
    updatedBy: cleanActor(record.updatedBy),
  };
}

export function hashBotSheet(sheet: BotSheet): string {
  return createHash("sha256").update(JSON.stringify(sheet)).digest("hex").slice(0, 16);
}

function toResponse(sheet: BotSheet): BotSheetResponse {
  const { openCount, urgentCount } = sheetCounts(sheet);
  return { sheet, hash: hashBotSheet(sheet), openCount, urgentCount };
}

const MAX_SHEET_CACHE_ENTRIES = 200;
const sheetReadCache = new Map<string, { mtimeMs: number; size: number; response: BotSheetResponse }>();

function cacheSheetRead(file: string, mtimeMs: number, size: number, response: BotSheetResponse): void {
  sheetReadCache.delete(file);
  sheetReadCache.set(file, { mtimeMs, size, response });
  while (sheetReadCache.size > MAX_SHEET_CACHE_ENTRIES) {
    const oldest = sheetReadCache.keys().next().value;
    if (oldest === undefined) break;
    sheetReadCache.delete(oldest);
  }
}

export function readBotSheet(botId: string): BotSheetResponse {
  const file = botSheetPath(botId);
  if (!existsSync(file)) {
    sheetReadCache.delete(file);
    return toResponse(emptyBotSheet());
  }
  try {
    const stat = lstatSync(file);
    if (stat.isSymbolicLink() || !stat.isFile() || stat.size > MAX_SHEET_FILE_BYTES) {
      sheetReadCache.delete(file);
      return toResponse(emptyBotSheet());
    }
    const cached = sheetReadCache.get(file);
    if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
      return cached.response;
    }
    const rootReal = realpathSync(workspaceDir(botId));
    const fileReal = realpathSync(file);
    const rel = relative(rootReal, fileReal);
    if (!rel || rel.startsWith("..") || isAbsolute(rel)) {
      sheetReadCache.delete(file);
      return toResponse(emptyBotSheet());
    }
    const parsed = JSON.parse(readFileSync(fileReal, "utf8"));
    const response = toResponse(normalizeBotSheet(parsed));
    cacheSheetRead(file, stat.mtimeMs, stat.size, response);
    return response;
  } catch (error) {
    sheetReadCache.delete(file);
    if ((error as NodeJS.ErrnoException)?.code !== "ENOENT") {
      const backup = `${file}.corrupt-${Date.now()}`;
      try { copyFileSync(file, backup); } catch {}
      console.warn(`bot sheet: failed to read ${file} (backed up to ${backup}):`, error instanceof Error ? error.message : String(error));
    }
    return toResponse(emptyBotSheet());
  }
}

export function saveBotSheet(
  botId: string,
  patch: { title?: string | null; items?: BotSheetItem[]; notes?: string },
  options: { actor: BotSheetActor; expectedHash?: string; now?: number },
): BotSheetResponse {
  const current = readBotSheet(botId);
  if (options.expectedHash && options.expectedHash !== current.hash) {
    throw new BotSheetError(409, "conflict", "The sheet changed while you were editing.", {
      current: current.sheet,
      currentHash: current.hash,
    });
  }
  if (typeof patch.notes === "string" && patch.notes.length > BOT_SHEET_LIMITS.notesMax) {
    throw new BotSheetError(413, "too_large", `Notes may be at most ${BOT_SHEET_LIMITS.notesMax} characters.`);
  }
  if (patch.items && patch.items.length > BOT_SHEET_LIMITS.maxItems) {
    throw new BotSheetError(413, "too_large", `A sheet holds at most ${BOT_SHEET_LIMITS.maxItems} items.`);
  }
  const now = options.now ?? Date.now();
  const nextTitle = patch.title === undefined ? current.sheet.title : patch.title === null ? undefined : cleanTitle(patch.title);
  const nextItems = patch.items === undefined ? current.sheet.items : normalizeBotSheet({ items: patch.items }).items;
  const nextNotes = patch.notes === undefined ? current.sheet.notes : cleanNotes(patch.notes);
  const next: BotSheet = {
    version: 1,
    ...(nextTitle ? { title: nextTitle } : {}),
    items: nextItems,
    notes: nextNotes,
    updatedAt: now,
    updatedBy: options.actor,
  };
  ensureWorkspace(botId);
  const file = botSheetPath(botId);
  sheetReadCache.delete(file);
  writeFileAtomic(file, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 });
  return toResponse(next);
}

export function applyBotSheetAction(
  botId: string,
  action: BotSheetAction,
  options: { actor: BotSheetActor; now?: number },
): { response: BotSheetResponse; item?: BotSheetItem } {
  const current = readBotSheet(botId).sheet;
  const now = options.now ?? Date.now();
  const actor = options.actor;

  switch (action.action) {
    case "add_item": {
      const title = cleanLine(action.title, BOT_SHEET_LIMITS.itemTitleMax);
      if (!title) throw new BotSheetError(400, "invalid", "Give the item a title.");
      if (current.items.length >= BOT_SHEET_LIMITS.maxItems) {
        throw new BotSheetError(413, "too_large", `The sheet already has ${BOT_SHEET_LIMITS.maxItems} items. Clear completed items first.`);
      }
      const priority: BotSheetPriority = isBotSheetPriority(action.priority) ? action.priority : "normal";
      const note = cleanNote(action.note);
      const item: BotSheetItem = {
        id: makeItemId(current.items),
        title,
        ...(note ? { note } : {}),
        priority,
        done: false,
        createdAt: now,
        updatedAt: now,
        updatedBy: actor,
      };
      const response = saveBotSheet(botId, { items: [item, ...current.items] }, { actor, now });
      return { response, item };
    }
    case "update_item": {
      const existing = current.items.find((entry) => entry.id === action.id);
      if (!existing) throw new BotSheetError(404, "not_found", `No item with id "${action.id}".`);
      const nextTitle = action.title === undefined ? existing.title : cleanLine(action.title, BOT_SHEET_LIMITS.itemTitleMax);
      if (!nextTitle) throw new BotSheetError(400, "invalid", "Give the item a title.");
      const nextNote = action.note === undefined ? existing.note : action.note === null ? undefined : cleanNote(action.note);
      const nextDone = action.done === undefined ? existing.done : action.done === true;
      const updated: BotSheetItem = {
        ...existing,
        title: nextTitle,
        priority: action.priority && isBotSheetPriority(action.priority) ? action.priority : existing.priority,
        done: nextDone,
        updatedAt: now,
        updatedBy: actor,
        ...(nextDone ? { completedAt: existing.completedAt ?? now } : {}),
      };
      if (nextNote) updated.note = nextNote;
      else delete updated.note;
      if (!nextDone) delete updated.completedAt;
      const items = current.items.map((entry) => (entry.id === existing.id ? updated : entry));
      return { response: saveBotSheet(botId, { items }, { actor, now }), item: updated };
    }
    case "toggle_item": {
      const existing = current.items.find((entry) => entry.id === action.id);
      if (!existing) throw new BotSheetError(404, "not_found", `No item with id "${action.id}".`);
      const nextDone = action.done === undefined ? !existing.done : action.done === true;
      const updated: BotSheetItem = {
        ...existing,
        done: nextDone,
        updatedAt: now,
        updatedBy: actor,
        ...(nextDone ? { completedAt: now } : {}),
      };
      if (!nextDone) delete updated.completedAt;
      const items = current.items.map((entry) => (entry.id === existing.id ? updated : entry));
      return { response: saveBotSheet(botId, { items }, { actor, now }), item: updated };
    }
    case "remove_item": {
      if (!current.items.some((entry) => entry.id === action.id)) {
        throw new BotSheetError(404, "not_found", `No item with id "${action.id}".`);
      }
      const items = current.items.filter((entry) => entry.id !== action.id);
      return { response: saveBotSheet(botId, { items }, { actor, now }) };
    }
    case "clear_done": {
      const items = current.items.filter((entry) => !entry.done);
      return { response: saveBotSheet(botId, { items }, { actor, now }) };
    }
    case "set_notes": {
      const incoming = typeof action.notes === "string" ? action.notes : "";
      const nextNotes = action.mode === "append" && current.notes.trim()
        ? `${current.notes.replace(/\s+$/, "")}\n\n${incoming.trim()}`
        : incoming;
      return { response: saveBotSheet(botId, { notes: nextNotes }, { actor, now }) };
    }
    case "set_title": {
      const cleaned = cleanTitle(action.title);
      return { response: saveBotSheet(botId, { title: cleaned ?? null }, { actor, now }) };
    }
  }
}

const PRIORITY_TAG: Record<BotSheetPriority, string> = {
  needs_user: "NEEDS_USER",
  important: "IMPORTANT",
  normal: "OPEN",
};

/** Readable text summary returned by the `bot_sheet` tool. */
export function formatBotSheetForTool(sheet: BotSheet): string {
  const open = sortOpenSheetItems(sheet.items);
  const done = sortDoneSheetItems(sheet.items);
  const lines: string[] = [];
  if (sheet.title) lines.push(`Title: ${sheet.title}`);
  if (open.length === 0) {
    lines.push("Open items: (none)");
  } else {
    lines.push(`Open items (${open.length}):`);
    for (const item of open) {
      lines.push(`- [${item.id}] (${PRIORITY_TAG[item.priority]}) ${item.title}${item.note ? ` — ${item.note}` : ""}`);
    }
  }
  if (done.length > 0) {
    lines.push(`Completed items (${done.length}): ${done.slice(0, 5).map((item) => `[${item.id}] ${item.title}`).join("; ")}${done.length > 5 ? "…" : ""}`);
  }
  if (sheet.notes.trim()) {
    lines.push("", "--- Notes ---", sheet.notes.trim());
  } else {
    lines.push("", "Notes: (empty)");
  }
  return lines.join("\n");
}

/** Compact system-prompt block teaching the bot to proactively maintain its Notion sheet and showing current open items. */
export function botSheetPrompt(botId: string, { enabled }: { enabled: boolean }): string {
  if (!enabled) return "";
  const { sheet } = readBotSheet(botId);
  const open = sortOpenSheetItems(sheet.items);
  const lines: string[] = [
    "You have a personal Notion-style focus sheet (`bot_sheet`) shown beside this chat so the user can quickly scan your open important items and notes.",
    "- Proactively keep it up to date whenever something important comes up: add open tasks, decisions waiting on the user (`priority: \"needs_user\"`), important items (`priority: \"important\"`), or concise key findings in `notes`, and mark items complete once resolved.",
    "- Also update it immediately whenever the user asks you to put something on the sheet. Keep entries concise and scannable; do not spam minor chatter.",
  ];
  if (open.length > 0) {
    lines.push("", `Current open items on your sheet (${open.length}):`);
    for (const item of open.slice(0, PROMPT_MAX_OPEN_ITEMS)) {
      lines.push(`- [${item.id}] (${PRIORITY_TAG[item.priority]}) ${item.title}${item.note ? ` — ${item.note.slice(0, 140)}` : ""}`);
    }
    if (open.length > PROMPT_MAX_OPEN_ITEMS) {
      lines.push(`- … and ${open.length - PROMPT_MAX_OPEN_ITEMS} more (call bot_sheet read to see all).`);
    }
  }
  if (sheet.notes.trim()) {
    const trimmed = sheet.notes.trim();
    const excerpt = trimmed.length > PROMPT_NOTES_EXCERPT_CHARS ? `${trimmed.slice(0, PROMPT_NOTES_EXCERPT_CHARS)}…` : trimmed;
    lines.push("", `Sheet notes preview (${trimmed.length} chars, call bot_sheet read for full text):`, excerpt);
  }
  return lines.join("\n");
}
