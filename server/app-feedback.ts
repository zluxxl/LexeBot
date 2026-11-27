// LexeBot: this file is new, not part of OpenMausBot.
// LexeBot: persistent store for the in-app Bugs & Changes tracker (user reports + bot issue reports).
// Stored atomically in `<dataDir>/app-feedback.json` with secret redaction so credentials never enter the board.
import { randomBytes } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

import {
  APP_FEEDBACK_LIMITS,
  countAppFeedback,
  emptyAppFeedbackBoard,
  isAppFeedbackKind,
  isAppFeedbackSeverity,
  isAppFeedbackStatus,
  sortAppFeedbackItems,
  type AppFeedbackBoard,
  type AppFeedbackItem,
  type AppFeedbackKind,
  type AppFeedbackNote,
  type AppFeedbackResponse,
  type AppFeedbackSeverity,
  type AppFeedbackSource,
  type AppFeedbackStatus,
} from "../shared/app-feedback.ts";
import { writeFileAtomic } from "./atomic.ts";
import { redactSecretsInText } from "./redact.ts";

const FEEDBACK_FILE = "app-feedback.json";
const BOT_DEDUPE_WINDOW_MS = 24 * 60 * 60_000;

export class AppFeedbackError extends Error {
  readonly status: number;
  readonly code: "invalid" | "not_found" | "too_large";

  constructor(status: number, code: "invalid" | "not_found" | "too_large", message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function makeId(prefix = "fb"): string {
  return `${prefix}-${randomBytes(4).toString("hex")}`;
}

function cleanLine(raw: unknown, max: number): string {
  if (typeof raw !== "string") return "";
  return redactSecretsInText(raw).replace(/\s+/g, " ").trim().slice(0, max);
}

function cleanBlock(raw: unknown, max: number): string {
  if (typeof raw !== "string") return "";
  return redactSecretsInText(raw).replace(/\r\n/g, "\n").trim().slice(0, max);
}

function normalizeTitleKey(title: string): string {
  return title.toLowerCase().replace(/[^a-z0-9äöüß]+/gi, " ").trim();
}

function parseNote(raw: unknown): AppFeedbackNote | null {
  if (!raw || typeof raw !== "object") return null;
  const rec = raw as Record<string, unknown>;
  const id = typeof rec.id === "string" && /^[\w-]{1,64}$/.test(rec.id) ? rec.id : null;
  const text = cleanBlock(rec.text, APP_FEEDBACK_LIMITS.noteMax);
  if (!id || !text) return null;
  const source: AppFeedbackSource = rec.source === "bot" ? "bot" : "user";
  const author = cleanLine(rec.author, APP_FEEDBACK_LIMITS.authorMax) || (source === "bot" ? "Bot" : "Nutzer");
  const at = typeof rec.at === "number" && Number.isFinite(rec.at) ? rec.at : Date.now();
  const botId = typeof rec.botId === "string" && rec.botId.trim() ? rec.botId.trim().slice(0, 64) : undefined;
  return { id, text, author, source, at, ...(botId ? { botId } : {}) };
}

function parseItem(raw: unknown): AppFeedbackItem | null {
  if (!raw || typeof raw !== "object") return null;
  const rec = raw as Record<string, unknown>;
  const id = typeof rec.id === "string" && /^[\w-]{1,64}$/.test(rec.id) ? rec.id : null;
  const title = cleanLine(rec.title, APP_FEEDBACK_LIMITS.titleMax);
  if (!id || !title) return null;
  const kind: AppFeedbackKind = isAppFeedbackKind(rec.kind) ? rec.kind : "bug";
  const status: AppFeedbackStatus = isAppFeedbackStatus(rec.status) ? rec.status : "open";
  const severity: AppFeedbackSeverity = isAppFeedbackSeverity(rec.severity) ? rec.severity : "normal";
  const description = cleanBlock(rec.description, APP_FEEDBACK_LIMITS.descriptionMax);
  const area = cleanLine(rec.area, APP_FEEDBACK_LIMITS.areaMax) || undefined;
  const source: AppFeedbackSource = rec.source === "bot" ? "bot" : "user";
  const author = cleanLine(rec.author, APP_FEEDBACK_LIMITS.authorMax) || (source === "bot" ? "Bot" : "Nutzer");
  const botId = typeof rec.botId === "string" && rec.botId.trim() ? rec.botId.trim().slice(0, 64) : undefined;
  const botName = cleanLine(rec.botName, APP_FEEDBACK_LIMITS.authorMax) || undefined;
  const threadId = typeof rec.threadId === "string" && rec.threadId.trim() ? rec.threadId.trim().slice(0, 128) : undefined;
  const platform = cleanLine(rec.platform, APP_FEEDBACK_LIMITS.platformMax) || undefined;
  const appVersion = cleanLine(rec.appVersion, APP_FEEDBACK_LIMITS.appVersionMax) || undefined;
  const createdAt = typeof rec.createdAt === "number" && Number.isFinite(rec.createdAt) ? rec.createdAt : Date.now();
  const updatedAt = typeof rec.updatedAt === "number" && Number.isFinite(rec.updatedAt) ? rec.updatedAt : createdAt;
  const resolvedAt = status === "done" && typeof rec.resolvedAt === "number" && Number.isFinite(rec.resolvedAt) ? rec.resolvedAt : undefined;
  const notes: AppFeedbackNote[] = [];
  if (Array.isArray(rec.notes)) {
    for (const candidate of rec.notes) {
      const parsed = parseNote(candidate);
      if (parsed) notes.push(parsed);
      if (notes.length >= APP_FEEDBACK_LIMITS.maxNotesPerItem) break;
    }
  }
  return {
    id,
    kind,
    status,
    severity,
    title,
    description,
    ...(area ? { area } : {}),
    source,
    author,
    ...(botId ? { botId } : {}),
    ...(botName ? { botName } : {}),
    ...(threadId ? { threadId } : {}),
    ...(platform ? { platform } : {}),
    ...(appVersion ? { appVersion } : {}),
    createdAt,
    updatedAt,
    ...(resolvedAt !== undefined ? { resolvedAt } : {}),
    notes,
  };
}

function parseBoard(raw: unknown): AppFeedbackBoard {
  if (!raw || typeof raw !== "object") return emptyAppFeedbackBoard();
  const rec = raw as Record<string, unknown>;
  const items: AppFeedbackItem[] = [];
  const seen = new Set<string>();
  if (Array.isArray(rec.items)) {
    for (const candidate of rec.items) {
      const item = parseItem(candidate);
      if (!item || seen.has(item.id)) continue;
      seen.add(item.id);
      items.push(item);
      if (items.length >= APP_FEEDBACK_LIMITS.maxItems) break;
    }
  }
  const updatedAt = typeof rec.updatedAt === "number" && Number.isFinite(rec.updatedAt) ? rec.updatedAt : 0;
  return { version: 1, updatedAt, items };
}

function toResponse(board: AppFeedbackBoard): AppFeedbackResponse {
  const sorted = sortAppFeedbackItems(board.items);
  return {
    items: sorted,
    ...countAppFeedback(sorted, board.updatedAt),
  };
}

export interface AddAppFeedbackInput {
  kind?: AppFeedbackKind;
  severity?: AppFeedbackSeverity;
  title: string;
  description?: string;
  area?: string;
  source: AppFeedbackSource;
  author: string;
  botId?: string;
  botName?: string;
  threadId?: string;
  platform?: string;
  appVersion?: string;
}

export interface UpdateAppFeedbackInput {
  kind?: AppFeedbackKind;
  status?: AppFeedbackStatus;
  severity?: AppFeedbackSeverity;
  title?: string;
  description?: string;
  area?: string | null;
}

export class AppFeedbackStore {
  private readonly file: string;
  private readonly now: () => number;

  constructor(dataDir: string, options: { now?: () => number; file?: string } = {}) {
    this.file = options.file ?? join(dataDir, FEEDBACK_FILE);
    this.now = options.now ?? Date.now;
  }

  private readBoard(): AppFeedbackBoard {
    if (!existsSync(this.file)) return emptyAppFeedbackBoard();
    try {
      return parseBoard(JSON.parse(readFileSync(this.file, "utf8")));
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code !== "ENOENT") {
        const backup = `${this.file}.corrupt-${Date.now()}`;
        try { copyFileSync(this.file, backup); } catch {}
        console.warn(`app feedback: failed to parse ${this.file} (backed up to ${backup}):`, error instanceof Error ? error.message : String(error));
      }
      return emptyAppFeedbackBoard();
    }
  }

  private writeBoard(board: AppFeedbackBoard): AppFeedbackResponse {
    mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 });
    writeFileAtomic(this.file, `${JSON.stringify(board, null, 2)}\n`, { mode: 0o600 });
    return toResponse(board);
  }

  list(): AppFeedbackResponse {
    return toResponse(this.readBoard());
  }

  add(input: AddAppFeedbackInput): { response: AppFeedbackResponse; item: AppFeedbackItem; deduplicated?: boolean } {
    const title = cleanLine(input.title, APP_FEEDBACK_LIMITS.titleMax);
    if (!title) throw new AppFeedbackError(400, "invalid", "Please provide a short title.");
    const description = cleanBlock(input.description ?? "", APP_FEEDBACK_LIMITS.descriptionMax);
    const area = cleanLine(input.area ?? "", APP_FEEDBACK_LIMITS.areaMax) || undefined;
    const author = cleanLine(input.author, APP_FEEDBACK_LIMITS.authorMax) || (input.source === "bot" ? "Bot" : "Nutzer");
    const kind: AppFeedbackKind = isAppFeedbackKind(input.kind) ? input.kind : input.source === "bot" ? "bot_issue" : "bug";
    const severity: AppFeedbackSeverity = isAppFeedbackSeverity(input.severity) ? input.severity : "normal";
    const now = this.now();

    const board = this.readBoard();

    // Prevent a bot from filing duplicate open entries with the exact same title within 24 hours.
    if (input.source === "bot" && input.botId) {
      const key = normalizeTitleKey(title);
      const duplicate = board.items.find(
        (candidate) =>
          candidate.status !== "done" &&
          candidate.source === "bot" &&
          candidate.botId === input.botId &&
          normalizeTitleKey(candidate.title) === key &&
          now - candidate.updatedAt < BOT_DEDUPE_WINDOW_MS,
      );
      if (duplicate) {
        let updatedItem = duplicate;
        if (description && description !== duplicate.description && duplicate.notes.length < APP_FEEDBACK_LIMITS.maxNotesPerItem) {
          const note: AppFeedbackNote = {
            id: makeId("note"),
            text: description.slice(0, APP_FEEDBACK_LIMITS.noteMax),
            author,
            source: "bot",
            botId: input.botId,
            at: now,
          };
          updatedItem = { ...duplicate, updatedAt: now, notes: [...duplicate.notes, note] };
          const items = board.items.map((entry) => (entry.id === duplicate.id ? updatedItem : entry));
          const response = this.writeBoard({ version: 1, updatedAt: now, items });
          return { response, item: updatedItem, deduplicated: true };
        }
        return { response: toResponse(board), item: duplicate, deduplicated: true };
      }
    }

    if (board.items.length >= APP_FEEDBACK_LIMITS.maxItems) {
      throw new AppFeedbackError(413, "too_large", `The Bugs & Changes list holds at most ${APP_FEEDBACK_LIMITS.maxItems} entries. Clear completed entries first.`);
    }

    const item: AppFeedbackItem = {
      id: makeId("fb"),
      kind,
      status: "open",
      severity,
      title,
      description,
      ...(area ? { area } : {}),
      source: input.source,
      author,
      ...(input.botId ? { botId: input.botId.slice(0, 64) } : {}),
      ...(input.botName ? { botName: cleanLine(input.botName, APP_FEEDBACK_LIMITS.authorMax) } : {}),
      ...(input.threadId ? { threadId: input.threadId.slice(0, 128) } : {}),
      ...(input.platform ? { platform: cleanLine(input.platform, APP_FEEDBACK_LIMITS.platformMax) } : {}),
      ...(input.appVersion ? { appVersion: cleanLine(input.appVersion, APP_FEEDBACK_LIMITS.appVersionMax) } : {}),
      createdAt: now,
      updatedAt: now,
      notes: [],
    };
    const response = this.writeBoard({ version: 1, updatedAt: now, items: [item, ...board.items] });
    return { response, item };
  }

  update(id: string, patch: UpdateAppFeedbackInput): { response: AppFeedbackResponse; item: AppFeedbackItem } {
    const board = this.readBoard();
    const existing = board.items.find((entry) => entry.id === id);
    if (!existing) throw new AppFeedbackError(404, "not_found", `No entry with id "${id}".`);

    const nextTitle = patch.title === undefined ? existing.title : cleanLine(patch.title, APP_FEEDBACK_LIMITS.titleMax);
    if (!nextTitle) throw new AppFeedbackError(400, "invalid", "Please provide a short title.");
    const nextKind: AppFeedbackKind = patch.kind !== undefined && isAppFeedbackKind(patch.kind) ? patch.kind : existing.kind;
    const nextStatus: AppFeedbackStatus = patch.status !== undefined && isAppFeedbackStatus(patch.status) ? patch.status : existing.status;
    const nextSeverity: AppFeedbackSeverity = patch.severity !== undefined && isAppFeedbackSeverity(patch.severity) ? patch.severity : existing.severity;
    const nextDescription = patch.description === undefined ? existing.description : cleanBlock(patch.description, APP_FEEDBACK_LIMITS.descriptionMax);
    const nextArea = patch.area === undefined ? existing.area : patch.area === null ? undefined : (cleanLine(patch.area, APP_FEEDBACK_LIMITS.areaMax) || undefined);

    const now = this.now();
    const item: AppFeedbackItem = {
      ...existing,
      kind: nextKind,
      status: nextStatus,
      severity: nextSeverity,
      title: nextTitle,
      description: nextDescription,
      area: nextArea,
      updatedAt: now,
      resolvedAt: nextStatus === "done" ? (existing.resolvedAt ?? now) : undefined,
    };
    if (!item.area) delete item.area;
    if (item.resolvedAt === undefined) delete item.resolvedAt;

    const items = board.items.map((entry) => (entry.id === id ? item : entry));
    const response = this.writeBoard({ version: 1, updatedAt: now, items });
    return { response, item };
  }

  addNote(id: string, input: { text: string; author: string; source: AppFeedbackSource; botId?: string }): { response: AppFeedbackResponse; item: AppFeedbackItem; note: AppFeedbackNote } {
    const text = cleanBlock(input.text, APP_FEEDBACK_LIMITS.noteMax);
    if (!text) throw new AppFeedbackError(400, "invalid", "Please provide a note.");
    const board = this.readBoard();
    const existing = board.items.find((entry) => entry.id === id);
    if (!existing) throw new AppFeedbackError(404, "not_found", `No entry with id "${id}".`);
    if (existing.notes.length >= APP_FEEDBACK_LIMITS.maxNotesPerItem) {
      throw new AppFeedbackError(413, "too_large", `An entry holds at most ${APP_FEEDBACK_LIMITS.maxNotesPerItem} notes.`);
    }
    const now = this.now();
    const note: AppFeedbackNote = {
      id: makeId("note"),
      text,
      author: cleanLine(input.author, APP_FEEDBACK_LIMITS.authorMax) || (input.source === "bot" ? "Bot" : "Nutzer"),
      source: input.source,
      ...(input.botId ? { botId: input.botId.slice(0, 64) } : {}),
      at: now,
    };
    const item: AppFeedbackItem = { ...existing, updatedAt: now, notes: [...existing.notes, note] };
    const items = board.items.map((entry) => (entry.id === id ? item : entry));
    const response = this.writeBoard({ version: 1, updatedAt: now, items });
    return { response, item, note };
  }

  remove(id: string): AppFeedbackResponse {
    const board = this.readBoard();
    const items = board.items.filter((entry) => entry.id !== id);
    if (items.length === board.items.length) throw new AppFeedbackError(404, "not_found", `No entry with id "${id}".`);
    return this.writeBoard({ version: 1, updatedAt: this.now(), items });
  }

  clearDone(): AppFeedbackResponse {
    const board = this.readBoard();
    const items = board.items.filter((entry) => entry.status !== "done");
    if (items.length === board.items.length) return toResponse(board);
    return this.writeBoard({ version: 1, updatedAt: this.now(), items });
  }
}

export function formatAppFeedbackForTool(response: AppFeedbackResponse, includeDone = false): string {
  const shown = includeDone ? response.items : response.items.filter((item) => item.status !== "done");
  const header = `Bugs & Changes (${response.openCount} open, ${response.inProgressCount} in progress, ${response.doneCount} done)`;
  if (shown.length === 0) return `${header}\nNo matching entries.`;
  const lines = [header];
  for (const item of shown.slice(0, 30)) {
    const tags = [item.kind, item.status, item.severity !== "normal" ? item.severity : "", item.area ?? "", item.source === "bot" ? `by ${item.botName || item.author}` : `by ${item.author}`]
      .filter(Boolean)
      .join(", ");
    lines.push(`- [${item.id}] (${tags}) ${item.title}${item.description ? ` — ${item.description.slice(0, 220)}` : ""}`);
  }
  if (shown.length > 30) lines.push(`- … and ${shown.length - 30} more.`);
  return lines.join("\n");
}

/** Concise system-prompt instructions letting every bot log LexeBot bugs, bot problems, or user-requested changes. */
export function appFeedbackPrompt(enabled: boolean): string {
  if (!enabled) return "";
  return [
    "LexeBot has an in-app \"Bugs & Changes\" board (`app_feedback`) where both the user and bots can record app errors, bot/tool problems, and change requests.",
    "- Call `app_feedback` with `action: \"add\"` whenever the user asks you to log a bug, issue, or change idea for LexeBot, OR when you yourself hit a clear LexeBot app/tool/platform bug or recurring malfunction (`kind: \"bot_issue\"` or `\"bug\"`).",
    "- Check `action: \"list\"` first to avoid duplicates (use `action: \"add_note\"` to add context to an existing entry). Never include passwords, API keys, tokens, or secrets. Do not file routine user typos or external website errors that are not LexeBot bugs.",
  ].join("\n");
}
