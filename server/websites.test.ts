// LexeBot: this file is new, not part of OpenMausBot.
import { EventEmitter } from "node:events";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Writable } from "node:stream";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  formatWebsitesForTool,
  resolveWebsiteLocalTarget,
  WebsiteCatalogError,
  WebsiteCatalogStore,
} from "./websites.ts";

class MockResponse extends Writable {
  statusCode = 0;
  headers: Record<string, string> = {};
  headersSent = false;
  readonly chunks: Buffer[] = [];
  readonly done: Promise<void>;
  private finishResolve!: () => void;

  constructor() {
    super();
    this.done = new Promise<void>((resolve) => {
      this.finishResolve = resolve;
    });
    this.on("finish", () => this.finishResolve());
  }

  writeHead(status: number, headers: Record<string, string> = {}) {
    this.statusCode = status;
    this.headersSent = true;
    for (const [key, value] of Object.entries(headers)) {
      this.headers[key.toLowerCase()] = value;
    }
    return this;
  }

  override _write(chunk: Buffer | string, _encoding: BufferEncoding, callback: (error?: Error | null) => void) {
    this.chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    callback();
  }

  bodyText(): string {
    return Buffer.concat(this.chunks).toString("utf8");
  }
}

describe("WebsiteCatalogStore", () => {
  let root: string;
  let dataDir: string;
  let workspaceDir: string;
  let outsideDir: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "lexebot-websites-test-"));
    dataDir = join(root, "data");
    workspaceDir = join(root, "workspace");
    outsideDir = join(root, "outside");
    mkdirSync(dataDir, { recursive: true });
    mkdirSync(join(workspaceDir, "bella-italia", "assets"), { recursive: true });
    mkdirSync(outsideDir, { recursive: true });
    writeFileSync(join(workspaceDir, "bella-italia", "index.html"), "<!doctype html><h1>Bella Italia</h1>");
    writeFileSync(join(workspaceDir, "bella-italia", "assets", "style.css"), "h1 { color: red; }");
    writeFileSync(join(workspaceDir, "bella-italia", ".env"), "SECRET=123");
    writeFileSync(join(outsideDir, "secret.html"), "<h1>Outside</h1>");
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it("resolves HTML files and site folders inside allowed roots and rejects outside paths", () => {
    const dirTarget = resolveWebsiteLocalTarget("bella-italia", [workspaceDir]);
    expect(dirTarget?.entryFile).toBe("index.html");

    const fileTarget = resolveWebsiteLocalTarget(join(workspaceDir, "bella-italia", "index.html"), [workspaceDir]);
    expect(fileTarget?.entryFile).toBe("index.html");

    expect(resolveWebsiteLocalTarget(join(outsideDir, "secret.html"), [workspaceDir])).toBeNull();
    expect(resolveWebsiteLocalTarget("bella-italia/assets/style.css", [workspaceDir])).toBeNull();
  });

  it("registers, deduplicates, persists, batch-organizes, and removes websites", () => {
    const store = new WebsiteCatalogStore(dataDir, () => [workspaceDir]);

    const first = store.upsert({
      title: "Bella Italia",
      category: "Gastronomie",
      client: "Pizzeria Bella Italia",
      purpose: "Tischreservierung & Speisekarte",
      status: "ready",
      localPath: "bella-italia",
      botId: "bot-1",
      botName: "Builder",
      threadId: "thread-1",
    });
    expect(first.updated).toBe(false);
    expect(first.item.localPreview).toBe(true);
    expect(first.item.previewUrl).toMatch(/^\/api\/website-preview\/[A-Za-z0-9_-]{32,64}\/index\.html$/);

    const dup = store.upsert({
      title: "Bella Italia v2",
      localPath: join(workspaceDir, "bella-italia"),
      status: "live",
    });
    expect(dup.updated).toBe(true);
    expect(dup.item.id).toBe(first.item.id);
    expect(dup.response.websites).toHaveLength(1);

    const ext = store.upsert({
      title: "Müller Dachbau",
      category: "Handwerk",
      client: "Dachdeckerei Müller",
      purpose: "Anfragen für Dachsanierung",
      url: "https://mueller-dach.example.com/",
    });
    expect(ext.item.localPreview).toBe(false);
    expect(ext.item.status).toBe("live");

    const organized = store.organize([
      { id: ext.item.id, category: "Bau & Handwerk", order: 0 },
      { id: first.item.id, category: "Restaurants", client: "Bella Italia GmbH", order: 1 },
    ]);
    expect(organized.changed).toBe(2);
    expect(organized.response.websites.map((w) => w.id)).toEqual([ext.item.id, first.item.id]);
    expect(organized.response.categories).toEqual(["Bau & Handwerk", "Restaurants"]);

    const reloaded = new WebsiteCatalogStore(dataDir, () => [workspaceDir]);
    expect(reloaded.list().websites.map((w) => w.title)).toEqual(["Müller Dachbau", "Bella Italia v2"]);

    const afterRemove = reloaded.remove(ext.item.id);
    expect(afterRemove.websites).toHaveLength(1);
    expect(() => reloaded.remove("missing")).toThrow(WebsiteCatalogError);
  });

  it("serves local previews strictly in an opaque sandbox and blocks traversal and dotfiles", async () => {
    const store = new WebsiteCatalogStore(dataDir, () => [workspaceDir]);
    const { item } = store.upsert({ title: "Bella Italia", localPath: "bella-italia" });
    const req = new EventEmitter() as IncomingMessage;
    const prefix = item.previewUrl!.slice(0, item.previewUrl!.lastIndexOf("/"));

    const okRes = new MockResponse();
    expect(store.servePreview(req, okRes as unknown as ServerResponse, item.previewUrl!, "GET")).toBe(true);
    await okRes.done;
    expect(okRes.statusCode).toBe(200);
    expect(okRes.bodyText()).toContain("Bella Italia");
    expect(okRes.headers["content-type"]).toContain("text/html");
    expect(okRes.headers["x-content-type-options"]).toBe("nosniff");
    expect(okRes.headers["access-control-allow-origin"]).toBeUndefined();
    expect(okRes.headers["content-security-policy"]).toBe("sandbox allow-scripts allow-forms allow-popups allow-modals; connect-src 'none'");
    expect(okRes.headers["content-security-policy"]).not.toContain("allow-same-origin");

    const cssRes = new MockResponse();
    store.servePreview(req, cssRes as unknown as ServerResponse, `${prefix}/assets/style.css`, "GET");
    await cssRes.done;
    expect(cssRes.statusCode).toBe(200);
    expect(cssRes.headers["content-type"]).toContain("text/css");

    writeFileSync(join(workspaceDir, "bella-italia", "dump.sqlite"), "SQLITE");
    const disRes = new MockResponse();
    store.servePreview(req, disRes as unknown as ServerResponse, `${prefix}/dump.sqlite`, "GET");
    expect(disRes.statusCode).toBe(403);

    const dotRes = new MockResponse();
    store.servePreview(req, dotRes as unknown as ServerResponse, `${prefix}/.env`, "GET");
    expect(dotRes.statusCode).toBe(403);

    const travRes = new MockResponse();
    store.servePreview(req, travRes as unknown as ServerResponse, `${prefix}/../outside/secret.html`, "GET");
    expect(travRes.statusCode).toBe(403);

    const badMethodRes = new MockResponse();
    store.servePreview(req, badMethodRes as unknown as ServerResponse, item.previewUrl!, "POST");
    expect(badMethodRes.statusCode).toBe(405);

    store.remove(item.id);
    const revokedRes = new MockResponse();
    store.servePreview(req, revokedRes as unknown as ServerResponse, item.previewUrl!, "GET");
    expect(revokedRes.statusCode).toBe(404);
  });

  it("enforces single-file isolation, blocks workspace root registration, and enforces bot ownership", async () => {
    const store = new WebsiteCatalogStore(dataDir, () => [workspaceDir]);
    // Registering the workspace root itself must fail even if it contains an index.html.
    writeFileSync(join(workspaceDir, "index.html"), "<h1>Root</h1>");
    writeFileSync(join(workspaceDir, "sibling.html"), "<h1>Sibling</h1>");
    expect(resolveWebsiteLocalTarget(workspaceDir, [workspaceDir])).toBeNull();

    // Registering a single HTML file serves ONLY that file, never siblings in the same folder.
    const single = store.upsert({ title: "Single Page", localPath: join(workspaceDir, "index.html"), botId: "bot-a" });
    const req = new EventEmitter() as IncomingMessage;
    const prefix = single.item.previewUrl!.slice(0, single.item.previewUrl!.lastIndexOf("/"));
    const siblingRes = new MockResponse();
    store.servePreview(req, siblingRes as unknown as ServerResponse, `${prefix}/sibling.html`, "GET");
    expect(siblingRes.statusCode).toBe(404);

    // Unknown id with no source must still throw missing_source.
    expect(() => store.upsert({ id: "web_unknown", title: "Ghost" })).toThrow(WebsiteCatalogError);

    // Another bot cannot update or remove bot-a's entry, nor see its host path in tool output.
    expect(() => store.update(single.item.id, { title: "Hijacked" }, { actorBotId: "bot-b" })).toThrow(WebsiteCatalogError);
    expect(() => store.remove(single.item.id, { actorBotId: "bot-b" })).toThrow(WebsiteCatalogError);
    expect(formatWebsitesForTool(store.list(), { viewerBotId: "bot-b" })).not.toContain(workspaceDir);
    expect(formatWebsitesForTool(store.list(), { viewerBotId: "bot-a" })).toContain(workspaceDir);
  });

  it("formats catalog summaries cleanly for the bot tool", () => {
    const store = new WebsiteCatalogStore(dataDir, () => [workspaceDir]);
    expect(formatWebsitesForTool(store.list())).toContain("No websites are registered");
    store.upsert({
      title: "Salon Nord",
      category: "Beauty",
      client: "Salon Nord",
      purpose: "Terminbuchung",
      url: "https://salon-nord.example.com",
    });
    const summary = formatWebsitesForTool(store.list());
    expect(summary).toContain("Salon Nord");
    expect(summary).toContain("(Beauty)");
    expect(summary).toContain("for: Salon Nord");
  });

  it("quarantines a corrupt websites.json instead of silently losing it", () => {
    writeFileSync(join(dataDir, "websites.json"), "{not valid json", "utf8");
    const store = new WebsiteCatalogStore(dataDir, () => [workspaceDir]);
    expect(store.list().websites).toEqual([]);
    const quarantined = readdirSync(dataDir).filter((name) => name.startsWith("websites.json.corrupt-"));
    expect(quarantined).toHaveLength(1);
  });
});
