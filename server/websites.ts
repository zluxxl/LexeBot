// LexeBot: this file is new, not part of OpenMausBot.
// LexeBot: persistent Website Hub store (`DATA_DIR/websites.json`) plus sandboxed preview serving
// for HTML files and web project folders built by bots in their workspaces.
import { randomBytes, randomUUID } from "node:crypto";
import { constants as fsConstants, copyFileSync, existsSync, mkdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { open } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from "node:path";
import { pipeline } from "node:stream/promises";

import { PAGE_FILE_TYPES } from "../shared/published-page.ts";
import {
  DEFAULT_WEBSITE_CATEGORY,
  isSafeWebsiteUrl,
  WEBSITE_LIMITS,
  WEBSITE_PREVIEW_PREFIX,
  WEBSITE_STATUSES,
  type WebsiteCatalogResponse,
  type WebsiteEntry,
  type WebsiteStatus,
} from "../shared/websites.ts";
import { writeFileAtomic } from "./atomic.ts";
import { redactSecretsInText } from "./redact.ts";
import { inSecretFolder } from "./secret-folder.ts";

const FILE_NAME = "websites.json";
const MAX_PREVIEW_FILE_BYTES = 25 * 1024 * 1024;
const PREVIEW_TOKEN_RE = /^[A-Za-z0-9_-]{32,64}$/;
const PREVIEW_OPEN_FLAGS = fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0) | (fsConstants.O_NONBLOCK ?? 0);

const MIME_TYPES: Readonly<Record<string, string>> = {
  ...PAGE_FILE_TYPES,
  htm: "text/html; charset=utf-8",
  mjs: "text/javascript; charset=utf-8",
  mp4: "video/mp4",
  webm: "video/webm",
  mov: "video/quicktime",
  mp3: "audio/mpeg",
  ogg: "audio/ogg",
  wav: "audio/wav",
  pdf: "application/pdf",
};

// Security: workspace websites are untrusted HTML/JS. Serving without `allow-same-origin` gives
// every preview an opaque null origin so scripts can never touch LexeBot's cookies, storage, or API,
// even if someone opens the preview URL directly in a browser tab. `connect-src 'none'` and omitting
// `access-control-allow-origin` ensure neither preview scripts nor foreign pages can read files via fetch.
const PREVIEW_HEADERS = {
  "cross-origin-resource-policy": "cross-origin",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "cache-control": "private, no-store",
  "content-security-policy": "sandbox allow-scripts allow-forms allow-popups allow-modals; connect-src 'none'",
} as const;

export class WebsiteCatalogError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function cleanSingleLine(raw: unknown, max: number): string {
  if (typeof raw !== "string") return "";
  return redactSecretsInText(raw).replace(/\s+/g, " ").trim().slice(0, max);
}

function cleanMultiline(raw: unknown, max: number): string {
  if (typeof raw !== "string") return "";
  return redactSecretsInText(raw).replace(/\r\n/g, "\n").trim().slice(0, max);
}

function cleanTags(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    const clean = cleanSingleLine(item, WEBSITE_LIMITS.tagMax);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
    if (out.length >= WEBSITE_LIMITS.maxTags) break;
  }
  return out;
}

function isStatus(value: unknown): value is WebsiteStatus {
  return typeof value === "string" && (WEBSITE_STATUSES as readonly string[]).includes(value);
}

function withinRoot(candidate: string, root: string): boolean {
  const rel = relative(root, candidate);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

function safeRealpath(p: string): string | null {
  try { return realpathSync(p); } catch { return null; }
}

function hasDotSegment(relPath: string): boolean {
  if (!relPath) return false;
  return relPath.split(/[\\/]/).some((seg) => seg.startsWith("."));
}

/** Resolves a bot- or user-supplied local path to a readable HTML file or directory with index.html inside allowed roots. */
export function resolveWebsiteLocalTarget(
  rawPath: string,
  allowedRoots: readonly string[],
): { canonicalPath: string; dir: string; entryFile: string; singleFile: boolean } | null {
  const trimmed = rawPath.trim();
  if (!trimmed || trimmed.includes("\0") || trimmed.length > WEBSITE_LIMITS.localPathMax) return null;
  const realRoots = allowedRoots
    .map((root) => safeRealpath(root))
    .filter((root): root is string => Boolean(root));
  if (realRoots.length === 0) return null;

  const candidates: string[] = isAbsolute(trimmed)
    ? [resolve(trimmed)]
    : realRoots.map((root) => resolve(root, trimmed));

  for (const candidate of candidates) {
    const real = safeRealpath(candidate);
    if (!real || inSecretFolder(real)) continue;
    const matchingRoot = realRoots.find((root) => withinRoot(real, root));
    if (!matchingRoot) continue;
    if (hasDotSegment(relative(matchingRoot, real))) continue;
    let stat;
    try { stat = statSync(real); } catch { continue; }
    if (stat.isDirectory()) {
      // Never serve an allowed workspace root itself as a multi-file website directory, since it
      // holds sibling workspace files, bot notes, or other projects.
      if (realRoots.some((root) => real === root)) continue;
      for (const name of ["index.html", "index.htm"]) {
        const idx = join(real, name);
        const idxReal = safeRealpath(idx);
        if (idxReal && withinRoot(idxReal, real) && !inSecretFolder(idxReal) && !hasDotSegment(relative(real, idxReal))) {
          try {
            if (statSync(idxReal).isFile()) return { canonicalPath: real, dir: real, entryFile: name, singleFile: false };
          } catch {}
        }
      }
      continue;
    }
    if (stat.isFile()) {
      const ext = extname(real).toLowerCase();
      if (ext === ".html" || ext === ".htm") {
        const dir = dirname(real);
        if (realRoots.some((root) => withinRoot(dir, root))) {
          return { canonicalPath: real, dir, entryFile: basename(real), singleFile: true };
        }
      }
    }
  }
  return null;
}

/** Inspects a stored canonical path on disk when minting a preview URL (verifying it still sits inside an allowed root). */
function inspectStoredLocalPath(
  storedPath: string,
  allowedRoots: readonly string[],
): { dir: string; entryFile: string; singleFile: boolean } | null {
  const resolved = resolveWebsiteLocalTarget(storedPath, allowedRoots);
  return resolved ? { dir: resolved.dir, entryFile: resolved.entryFile, singleFile: resolved.singleFile } : null;
}

interface StoredWebsite {
  id: string;
  title: string;
  category: string;
  client: string;
  purpose: string;
  status: WebsiteStatus;
  url?: string;
  localPath?: string;
  tags: string[];
  notes: string;
  botId?: string;
  botName?: string;
  threadId?: string;
  order: number;
  createdAt: number;
  updatedAt: number;
}

interface StoredFile {
  version: 1;
  updatedAt: number;
  websites: StoredWebsite[];
}

export interface UpsertWebsiteInput {
  id?: string;
  title: string;
  category?: string;
  client?: string;
  purpose?: string;
  status?: WebsiteStatus;
  url?: string | null;
  localPath?: string | null;
  tags?: string[];
  notes?: string;
  botId?: string;
  botName?: string;
  threadId?: string;
  order?: number;
}

export interface UpdateWebsiteInput {
  title?: string;
  category?: string;
  client?: string;
  purpose?: string;
  status?: WebsiteStatus;
  url?: string | null;
  localPath?: string | null;
  tags?: string[];
  notes?: string;
  order?: number;
}

export interface OrganizeWebsitePatch {
  id: string;
  category?: string;
  client?: string;
  purpose?: string;
  status?: WebsiteStatus;
  title?: string;
  tags?: string[];
  order?: number;
}

interface PreviewTarget {
  websiteId: string;
  dir: string;
  entryFile: string;
  singleFile: boolean;
}

export interface WebsiteMutationOptions {
  /** Replaces the store's global allowed roots when set (e.g. confining a bot to its own workspace). */
  scopedRoots?: readonly string[];
  /** Extra roots appended to the store's allowed roots (legacy/test helper when `scopedRoots` is omitted). */
  extraRoots?: readonly string[];
  /** Calling bot id for internal tool ownership enforcement. */
  actorBotId?: string;
  /** Team mode enforces strict per-bot isolation on organize as well. */
  team?: boolean;
}

export class WebsiteCatalogStore {
  private readonly filePath: string;
  private readonly allowedRoots: () => readonly string[];
  private websites: StoredWebsite[] = [];
  private updatedAt = 0;
  private readonly tokenByWebsite = new Map<string, string>();
  private readonly targetByToken = new Map<string, PreviewTarget>();

  constructor(dataDir: string, allowedRoots: () => readonly string[] = () => [dataDir]) {
    this.filePath = join(dataDir, FILE_NAME);
    this.allowedRoots = allowedRoots;
    this.load();
  }

  private load(): void {
    if (!existsSync(this.filePath)) return;
    try {
      const parsed = JSON.parse(readFileSync(this.filePath, "utf8")) as Partial<StoredFile>;
      if (!Array.isArray(parsed.websites)) return;
      this.updatedAt = typeof parsed.updatedAt === "number" ? parsed.updatedAt : Date.now();
      this.websites = parsed.websites
        .filter((row): row is StoredWebsite => Boolean(row && typeof row.id === "string" && typeof row.title === "string"))
        .slice(0, WEBSITE_LIMITS.maxEntries)
        .map((row, idx) => ({
          id: row.id,
          title: cleanSingleLine(row.title, WEBSITE_LIMITS.titleMax) || "Website",
          category: cleanSingleLine(row.category, WEBSITE_LIMITS.categoryMax) || DEFAULT_WEBSITE_CATEGORY,
          client: cleanSingleLine(row.client, WEBSITE_LIMITS.clientMax),
          purpose: cleanMultiline(row.purpose, WEBSITE_LIMITS.purposeMax),
          status: isStatus(row.status) ? row.status : "draft",
          ...(isSafeWebsiteUrl(row.url) ? { url: row.url.trim() } : {}),
          ...(typeof row.localPath === "string" && row.localPath.trim() ? { localPath: row.localPath.trim().slice(0, WEBSITE_LIMITS.localPathMax) } : {}),
          tags: cleanTags(row.tags),
          notes: cleanMultiline(row.notes, WEBSITE_LIMITS.notesMax),
          ...(typeof row.botId === "string" && row.botId ? { botId: row.botId } : {}),
          ...(typeof row.botName === "string" && row.botName ? { botName: row.botName } : {}),
          ...(typeof row.threadId === "string" && row.threadId ? { threadId: row.threadId } : {}),
          order: typeof row.order === "number" && Number.isFinite(row.order) ? row.order : idx,
          createdAt: typeof row.createdAt === "number" ? row.createdAt : this.updatedAt,
          updatedAt: typeof row.updatedAt === "number" ? row.updatedAt : this.updatedAt,
        }));
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code !== "ENOENT") {
        const backup = `${this.filePath}.corrupt-${Date.now()}`;
        try { copyFileSync(this.filePath, backup); } catch {}
        console.warn(`website catalog: failed to parse ${this.filePath} (backed up to ${backup}):`, error instanceof Error ? error.message : String(error));
      }
      this.websites = [];
    }
  }

  private save(): void {
    mkdirSync(dirname(this.filePath), { recursive: true });
    this.updatedAt = Date.now();
    const payload: StoredFile = {
      version: 1,
      updatedAt: this.updatedAt,
      websites: this.websites,
    };
    writeFileAtomic(this.filePath, JSON.stringify(payload, null, 2));
  }

  private ensurePreviewUrl(site: StoredWebsite, roots: readonly string[]): { previewUrl?: string; localPreview?: boolean } {
    if (site.localPath) {
      const inspected = inspectStoredLocalPath(site.localPath, roots);
      if (inspected) {
        let token = this.tokenByWebsite.get(site.id);
        if (!token) {
          token = randomBytes(32).toString("base64url");
          this.tokenByWebsite.set(site.id, token);
        }
        this.targetByToken.set(token, {
          websiteId: site.id,
          dir: inspected.dir,
          entryFile: inspected.entryFile,
          singleFile: inspected.singleFile,
        });
        return { previewUrl: `${WEBSITE_PREVIEW_PREFIX}${token}/${encodeURIComponent(inspected.entryFile)}`, localPreview: true };
      }
    }
    this.revokePreview(site.id);
    if (site.url && isSafeWebsiteUrl(site.url)) {
      return { previewUrl: site.url, localPreview: false };
    }
    return {};
  }

  private revokePreview(websiteId: string): void {
    const token = this.tokenByWebsite.get(websiteId);
    if (!token) return;
    this.tokenByWebsite.delete(websiteId);
    this.targetByToken.delete(token);
  }

  private project(site: StoredWebsite, roots: readonly string[]): WebsiteEntry {
    const preview = this.ensurePreviewUrl(site, roots);
    return {
      ...site,
      tags: [...site.tags],
      ...preview,
    };
  }

  list(): WebsiteCatalogResponse {
    const roots = this.allowedRoots();
    const sorted = [...this.websites].sort((a, b) => a.order - b.order || b.updatedAt - a.updatedAt);
    const websites = sorted.map((site) => this.project(site, roots));
    const catSet = new Map<string, string>();
    for (const site of websites) {
      const key = site.category.toLowerCase();
      if (!catSet.has(key)) catSet.set(key, site.category);
    }
    const categories = [...catSet.values()].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));
    return { websites, categories, updatedAt: this.updatedAt };
  }

  get(id: string): WebsiteEntry | null {
    const site = this.websites.find((entry) => entry.id === id);
    return site ? this.project(site, this.allowedRoots()) : null;
  }

  upsert(
    input: UpsertWebsiteInput,
    options: readonly string[] | WebsiteMutationOptions = {},
  ): { response: WebsiteCatalogResponse; item: WebsiteEntry; updated: boolean } {
    const opts: WebsiteMutationOptions = Array.isArray(options) ? { extraRoots: options } : (options as WebsiteMutationOptions);
    const title = cleanSingleLine(input.title, WEBSITE_LIMITS.titleMax);
    if (!title) throw new WebsiteCatalogError(400, "invalid_title", "A website title is required.");

    const roots = opts.scopedRoots !== undefined ? [...opts.scopedRoots] : [...this.allowedRoots(), ...(opts.extraRoots ?? [])];
    let resolvedLocal: string | undefined;
    if (typeof input.localPath === "string" && input.localPath.trim()) {
      const target = resolveWebsiteLocalTarget(input.localPath, roots);
      if (!target) {
        throw new WebsiteCatalogError(400, "invalid_local_path", "local_path must point to an existing .html file or a site subfolder containing index.html inside your workspace.");
      }
      resolvedLocal = target.canonicalPath;
    }

    let cleanUrl: string | undefined;
    if (typeof input.url === "string" && input.url.trim()) {
      if (!isSafeWebsiteUrl(input.url)) {
        throw new WebsiteCatalogError(400, "invalid_url", "url must be a valid http:// or https:// address.");
      }
      cleanUrl = input.url.trim();
    }

    const now = Date.now();
    const existing =
      (input.id ? this.websites.find((entry) => entry.id === input.id) : undefined) ??
      (resolvedLocal ? this.websites.find((entry) => entry.localPath?.toLowerCase() === resolvedLocal.toLowerCase()) : undefined) ??
      (cleanUrl ? this.websites.find((entry) => entry.url?.toLowerCase() === cleanUrl.toLowerCase()) : undefined);

    if (!existing && !resolvedLocal && !cleanUrl) {
      throw new WebsiteCatalogError(400, "missing_source", "Provide local_path (HTML file or folder) or url (live web address).");
    }

    if (existing) {
      if (opts.actorBotId && existing.botId !== opts.actorBotId) {
        throw new WebsiteCatalogError(403, "forbidden", "Only the owning bot or the user can modify this website entry.");
      }
      existing.title = title;
      if (input.category !== undefined) existing.category = cleanSingleLine(input.category, WEBSITE_LIMITS.categoryMax) || DEFAULT_WEBSITE_CATEGORY;
      if (input.client !== undefined) existing.client = cleanSingleLine(input.client, WEBSITE_LIMITS.clientMax);
      if (input.purpose !== undefined) existing.purpose = cleanMultiline(input.purpose, WEBSITE_LIMITS.purposeMax);
      if (input.status !== undefined && isStatus(input.status)) existing.status = input.status;
      if (input.url === null) delete existing.url;
      else if (cleanUrl) existing.url = cleanUrl;
      if (input.localPath === null) {
        delete existing.localPath;
        this.revokePreview(existing.id);
      } else if (resolvedLocal) {
        existing.localPath = resolvedLocal;
      }
      if (input.tags !== undefined) existing.tags = cleanTags(input.tags);
      if (input.notes !== undefined) existing.notes = cleanMultiline(input.notes, WEBSITE_LIMITS.notesMax);
      if (typeof input.order === "number" && Number.isFinite(input.order)) existing.order = input.order;
      if (input.botId && !existing.botId) existing.botId = input.botId;
      if (input.botName && !existing.botName) existing.botName = input.botName;
      if (input.threadId) existing.threadId = input.threadId;
      existing.updatedAt = now;
      this.save();
      const response = this.list();
      const item = response.websites.find((entry) => entry.id === existing.id)!;
      return { response, item, updated: true };
    }

    if (this.websites.length >= WEBSITE_LIMITS.maxEntries) {
      throw new WebsiteCatalogError(409, "limit_reached", `Website catalog limit (${WEBSITE_LIMITS.maxEntries}) reached.`);
    }

    const nextOrder = this.websites.length > 0 ? Math.min(...this.websites.map((w) => w.order)) - 1 : 0;
    const status: WebsiteStatus = isStatus(input.status) ? input.status : cleanUrl && !resolvedLocal ? "live" : "draft";
    const entry: StoredWebsite = {
      id: `web_${randomUUID().slice(0, 12)}`,
      title,
      category: cleanSingleLine(input.category, WEBSITE_LIMITS.categoryMax) || DEFAULT_WEBSITE_CATEGORY,
      client: cleanSingleLine(input.client, WEBSITE_LIMITS.clientMax),
      purpose: cleanMultiline(input.purpose, WEBSITE_LIMITS.purposeMax),
      status,
      ...(cleanUrl ? { url: cleanUrl } : {}),
      ...(resolvedLocal ? { localPath: resolvedLocal } : {}),
      tags: cleanTags(input.tags),
      notes: cleanMultiline(input.notes, WEBSITE_LIMITS.notesMax),
      ...(input.botId ? { botId: input.botId } : {}),
      ...(input.botName ? { botName: input.botName } : {}),
      ...(input.threadId ? { threadId: input.threadId } : {}),
      order: typeof input.order === "number" && Number.isFinite(input.order) ? input.order : nextOrder,
      createdAt: now,
      updatedAt: now,
    };
    this.websites.unshift(entry);
    this.save();
    const response = this.list();
    const item = response.websites.find((site) => site.id === entry.id)!;
    return { response, item, updated: false };
  }

  update(
    id: string,
    patch: UpdateWebsiteInput,
    options: readonly string[] | WebsiteMutationOptions = {},
  ): { response: WebsiteCatalogResponse; item: WebsiteEntry } {
    const opts: WebsiteMutationOptions = Array.isArray(options) ? { extraRoots: options } : (options as WebsiteMutationOptions);
    const existing = this.websites.find((entry) => entry.id === id);
    if (!existing) throw new WebsiteCatalogError(404, "not_found", "Website not found.");
    if (opts.actorBotId && existing.botId !== opts.actorBotId) {
      throw new WebsiteCatalogError(403, "forbidden", "Only the owning bot or the user can update this website.");
    }

    const roots = opts.scopedRoots !== undefined ? [...opts.scopedRoots] : [...this.allowedRoots(), ...(opts.extraRoots ?? [])];
    if (patch.title !== undefined) {
      const title = cleanSingleLine(patch.title, WEBSITE_LIMITS.titleMax);
      if (!title) throw new WebsiteCatalogError(400, "invalid_title", "Title cannot be empty.");
      existing.title = title;
    }
    if (patch.category !== undefined) {
      existing.category = cleanSingleLine(patch.category, WEBSITE_LIMITS.categoryMax) || DEFAULT_WEBSITE_CATEGORY;
    }
    if (patch.client !== undefined) {
      existing.client = cleanSingleLine(patch.client, WEBSITE_LIMITS.clientMax);
    }
    if (patch.purpose !== undefined) {
      existing.purpose = cleanMultiline(patch.purpose, WEBSITE_LIMITS.purposeMax);
    }
    if (patch.status !== undefined && isStatus(patch.status)) {
      existing.status = patch.status;
    }
    if (patch.url === null || patch.url === "") {
      delete existing.url;
    } else if (patch.url !== undefined) {
      if (!isSafeWebsiteUrl(patch.url)) throw new WebsiteCatalogError(400, "invalid_url", "url must be a valid http:// or https:// address.");
      existing.url = patch.url.trim();
    }
    if (patch.localPath === null || patch.localPath === "") {
      delete existing.localPath;
      this.revokePreview(existing.id);
    } else if (patch.localPath !== undefined) {
      const target = resolveWebsiteLocalTarget(patch.localPath, roots);
      if (!target) throw new WebsiteCatalogError(400, "invalid_local_path", "local_path must point to an existing .html file or a site subfolder containing index.html.");
      existing.localPath = target.canonicalPath;
    }
    if (patch.tags !== undefined) existing.tags = cleanTags(patch.tags);
    if (patch.notes !== undefined) existing.notes = cleanMultiline(patch.notes, WEBSITE_LIMITS.notesMax);
    if (typeof patch.order === "number" && Number.isFinite(patch.order)) existing.order = patch.order;
    existing.updatedAt = Date.now();
    this.save();
    const response = this.list();
    const item = response.websites.find((entry) => entry.id === existing.id)!;
    return { response, item };
  }

  organize(
    patches: readonly OrganizeWebsitePatch[],
    options: Pick<WebsiteMutationOptions, "actorBotId" | "team"> = {},
  ): { response: WebsiteCatalogResponse; changed: number } {
    let changed = 0;
    const now = Date.now();
    for (const patch of patches) {
      const existing = this.websites.find((entry) => entry.id === patch.id);
      if (!existing) continue;
      if (options.team && options.actorBotId && existing.botId !== options.actorBotId) continue;
      if (patch.title !== undefined) {
        const title = cleanSingleLine(patch.title, WEBSITE_LIMITS.titleMax);
        if (title) existing.title = title;
      }
      if (patch.category !== undefined) {
        existing.category = cleanSingleLine(patch.category, WEBSITE_LIMITS.categoryMax) || DEFAULT_WEBSITE_CATEGORY;
      }
      if (patch.client !== undefined) existing.client = cleanSingleLine(patch.client, WEBSITE_LIMITS.clientMax);
      if (patch.purpose !== undefined) existing.purpose = cleanMultiline(patch.purpose, WEBSITE_LIMITS.purposeMax);
      if (patch.status !== undefined && isStatus(patch.status)) existing.status = patch.status;
      if (patch.tags !== undefined) existing.tags = cleanTags(patch.tags);
      if (typeof patch.order === "number" && Number.isFinite(patch.order)) existing.order = patch.order;
      existing.updatedAt = now;
      changed += 1;
    }
    if (changed > 0) this.save();
    return { response: this.list(), changed };
  }

  remove(id: string, options: Pick<WebsiteMutationOptions, "actorBotId"> = {}): WebsiteCatalogResponse {
    const idx = this.websites.findIndex((entry) => entry.id === id);
    if (idx === -1) throw new WebsiteCatalogError(404, "not_found", "Website not found.");
    if (options.actorBotId && this.websites[idx]!.botId !== options.actorBotId) {
      throw new WebsiteCatalogError(403, "forbidden", "Only the owning bot or the user can remove this website.");
    }
    this.websites.splice(idx, 1);
    this.revokePreview(id);
    this.save();
    return this.list();
  }

  /** Serves files for registered workspace websites at `/api/website-preview/<token>/<relPath>` in an opaque sandbox. */
  servePreview(_req: IncomingMessage, res: ServerResponse, path: string, method: string): boolean {
    if (!path.startsWith(WEBSITE_PREVIEW_PREFIX)) return false;
    if (method !== "GET" && method !== "HEAD") {
      res.writeHead(405, { ...PREVIEW_HEADERS, allow: "GET, HEAD" }).end();
      return true;
    }
    const rest = path.slice(WEBSITE_PREVIEW_PREFIX.length);
    const slash = rest.indexOf("/");
    const token = slash === -1 ? rest : rest.slice(0, slash);
    if (!PREVIEW_TOKEN_RE.test(token)) {
      res.writeHead(404, PREVIEW_HEADERS).end("Not found");
      return true;
    }
    const target = this.targetByToken.get(token);
    if (!target) {
      res.writeHead(404, PREVIEW_HEADERS).end("Preview not found");
      return true;
    }
    let relRaw = slash === -1 ? "" : rest.slice(slash + 1);
    try { relRaw = decodeURIComponent(relRaw); } catch {
      res.writeHead(400, PREVIEW_HEADERS).end("Bad path");
      return true;
    }
    if (relRaw.includes("\0") || relRaw.includes("\\")) {
      res.writeHead(400, PREVIEW_HEADERS).end("Bad path");
      return true;
    }
    const segments = relRaw.split("/").filter(Boolean);
    if (segments.some((seg) => seg === "." || seg === ".." || seg.startsWith("."))) {
      res.writeHead(403, PREVIEW_HEADERS).end("Forbidden");
      return true;
    }
    if (target.singleFile && !(segments.length === 0 || (segments.length === 1 && segments[0] === target.entryFile))) {
      res.writeHead(404, PREVIEW_HEADERS).end("Not found");
      return true;
    }
    const requested = segments.length === 0 ? join(target.dir, target.entryFile) : join(target.dir, ...segments);
    let realFile = safeRealpath(requested);
    if (!realFile || !withinRoot(realFile, target.dir) || inSecretFolder(realFile) || hasDotSegment(relative(target.dir, realFile))) {
      res.writeHead(404, PREVIEW_HEADERS).end("Not found");
      return true;
    }
    let stat;
    try { stat = statSync(realFile); } catch {
      res.writeHead(404, PREVIEW_HEADERS).end("Not found");
      return true;
    }
    if (stat.isDirectory()) {
      if (target.singleFile) {
        res.writeHead(404, PREVIEW_HEADERS).end("Not found");
        return true;
      }
      const idx = safeRealpath(join(realFile, "index.html"));
      if (!idx || !withinRoot(idx, target.dir) || inSecretFolder(idx) || hasDotSegment(relative(target.dir, idx))) {
        res.writeHead(404, PREVIEW_HEADERS).end("Not found");
        return true;
      }
      realFile = idx;
      try { stat = statSync(realFile); } catch {
        res.writeHead(404, PREVIEW_HEADERS).end("Not found");
        return true;
      }
    }
    if (!stat.isFile() || stat.size > MAX_PREVIEW_FILE_BYTES) {
      res.writeHead(404, PREVIEW_HEADERS).end("Not found");
      return true;
    }
    // Re-check canonical path containment & hidden/secret segments right before opening.
    if (!withinRoot(realFile, target.dir) || inSecretFolder(realFile) || hasDotSegment(relative(target.dir, realFile))) {
      res.writeHead(403, PREVIEW_HEADERS).end("Forbidden");
      return true;
    }
    const ext = extname(realFile).slice(1).toLowerCase();
    const contentType = MIME_TYPES[ext];
    if (!contentType) {
      res.writeHead(403, PREVIEW_HEADERS).end("Forbidden");
      return true;
    }
    if (method === "HEAD") {
      res.writeHead(200, { ...PREVIEW_HEADERS, "content-type": contentType, "content-length": String(stat.size) }).end();
      return true;
    }
    void open(realFile, PREVIEW_OPEN_FLAGS)
      .then(async (handle) => {
        try {
          const current = await handle.stat();
          if (!current.isFile() || current.size > MAX_PREVIEW_FILE_BYTES) {
            res.writeHead(404, PREVIEW_HEADERS).end("Not found");
            return;
          }
          res.writeHead(200, {
            ...PREVIEW_HEADERS,
            "content-type": contentType,
            "content-length": String(current.size),
          });
          await pipeline(handle.createReadStream({ autoClose: false }), res);
        } finally {
          await handle.close().catch(() => {});
        }
      })
      .catch(() => {
        if (!res.headersSent) res.writeHead(404, PREVIEW_HEADERS).end("Not found");
        else res.destroy();
      });
    return true;
  }
}

export function formatWebsitesForTool(
  response: WebsiteCatalogResponse,
  options: { viewerBotId?: string } = {},
): string {
  if (response.websites.length === 0) {
    return "No websites are registered in the Website Hub yet. Use website_catalog action=\"register\" whenever you build or publish a website.";
  }
  const lines = [`Websites (${response.websites.length}) · Categories: ${response.categories.join(", ")}`];
  for (const site of response.websites) {
    const showPath = Boolean(site.localPath) && (!options.viewerBotId || site.botId === options.viewerBotId);
    const parts = [
      `[${site.status}]`,
      `(${site.category})`,
      site.title,
      ...(site.client ? [`for: ${site.client}`] : []),
      ...(site.purpose ? [`— ${site.purpose}`] : []),
      ...(site.url ? [`url: ${site.url}`] : []),
      ...(showPath ? [`path: ${site.localPath}`] : []),
    ];
    lines.push(`- ${site.id}: ${parts.join(" ")}`);
  }
  return lines.join("\n");
}

export function websiteCatalogPrompt(enabled: boolean): string {
  if (!enabled) return "";
  return [
    "Website Hub (`website_catalog`): Whenever you build, update, or organize a website, landing page, or web app for the user, register or update it with `website_catalog` (`action: \"register\"` or `\"update\"`) including `title`, `category`, `client` (who it is for), `purpose` (what it is for), `status` (`draft`, `in_progress`, `ready`, or `live`), and `local_path` (HTML file or folder containing `index.html`) and/or `url`. That makes it appear immediately on the user's Websites page with an in-app preview. Use `action: \"organize\"` to categorize, rename, or sort multiple websites in one call when asked.",
  ].join("\n");
}
