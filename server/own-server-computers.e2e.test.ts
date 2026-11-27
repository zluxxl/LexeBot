// LexeBot: this file is new, not part of OpenMausBot.
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it, vi } from "vitest";

import { createComputerSharing } from "../electron/computer-sharing.mjs";
import { launchVerificationServer, type VerificationServer } from "../scripts/control-omb.ts";

let fixture: VerificationServer;
let connector: ReturnType<typeof createComputerSharing>;
let owner: string;
let browser: string;
let guest: string;
let folder: { id: string; name: string; path: string; write: boolean };
let computerId: string;
let room: { id: string; threadId: string };
const bots: Array<{ id: string; name: string; threadId: string }> = [];
const evidence: unknown[] = [];

async function api(method: string, path: string, body?: unknown, token?: string, window = true) {
  const response = await fetch(fixture.info.url + path, {
    method,
    headers: {
      "content-type": "application/json",
      ...(window ? { origin: fixture.info.url } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: response.status, body: await response.json() as any };
}

async function pair(label: string, scopes: string[]) {
  const opened = await api("POST", "/api/auth/pairing", { label, scopes });
  expect(opened.status).toBe(200);
  const paired = await api("POST", "/api/auth/pair", { code: opened.body.code });
  expect(paired.status).toBe(200);
  return paired.body.token as string;
}

beforeAll(async () => {
  fixture = await launchVerificationServer({ ...process.env, FAKE_CLAUDE_MODE: "hang" });
  expect((await api("PATCH", "/api/config", { features: { sharedComputers: true } })).status).toBe(200);
  owner = await pair("Owner's desktop", ["admin", "client"]);
  browser = await pair("Owner's browser", ["admin", "client"]);
  expect((await api("GET", "/api/auth/session", undefined, browser)).body.own).toBe(true);
  const path = join(fixture.info.dataDir, "lent-fixture-folder");
  mkdirSync(path);
  folder = { id: randomUUID(), name: "Fixture files", path: realpathSync(path), write: true };
  writeFileSync(join(path, "brief.txt"), "Only the isolated fixture's document.");
  const env = { id: "own-server-fixture", origin: fixture.info.url, name: "Own server" };
  connector = createComputerSharing({
    file: join(fixture.info.dataDir, "desktop-profile", "sharing.json"),
    environments: () => [env], cuaConnection: async () => null, enabled: async () => true,
    fetch: (url: string, init: RequestInit) => fetch(url, { ...init, headers: { ...init.headers, authorization: `Bearer ${owner}` } }),
  });
  await connector.save(env, { folders: [folder], terminal: true, computer: false }, await connector.identity(env));
  await vi.waitFor(() => expect(connector.state(env.id).connected).toBe(true), { timeout: 8000 });
  const connected = await api("GET", "/api/shared-computers", undefined, browser);
  expect(connected.body.computers).toHaveLength(1);
  computerId = connected.body.computers[0].id;
  for (const name of ["Builder", "Reviewer"]) {
    const made = await api("POST", "/api/bots", { name });
    expect(made.status).toBe(201);
    bots.push(made.body.bot);
  }
  const made = await api("POST", "/api/groups", { name: "Owner's work", memberIds: bots.map(bot => bot.id), setup: { bulletin: "Work on the owner's files.", defaultResponder: { kind: "mentions" } } });
  expect(made.status).toBe(201);
  room = made.body.group;
}, 60_000);

afterAll(async () => {
  connector?.close();
  if (fixture) {
    const receipt = `${fixture.info.logPath}.own-server-computers.json`;
    writeFileSync(receipt, JSON.stringify({ fixture: fixture.info, checks: evidence, limitation: "Fake model, real HTTP/MCP/desktop connector and temporary files; no live user's computer." }, null, 2));
    console.info(`Own-server computer evidence: ${receipt}`);
    await fixture.close();
  }
});

async function turn(start: () => Promise<{ status: number; body: unknown }>, accepted = 202) {
  const dump = join(fixture.info.dataDir, "fake-claude-dump.json");
  rmSync(dump, { force: true });
  const started = await start();
  expect(started.status, JSON.stringify(started.body)).toBe(accepted);
  await expect.poll(() => existsSync(dump), { timeout: 20_000 }).toBe(true);
  const capture = JSON.parse(readFileSync(dump, "utf8"));
  const agents = capture.mcpConfig.mcpServers.agents;
  const child = spawn(agents.command, agents.args, {
    env: { PATH: process.env.PATH!, ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}), HOME: fixture.info.dataDir, ...agents.env },
    stdio: ["pipe", "pipe", "pipe"],
  });
  type ToolResult = { isError?: boolean; content: Array<{ text: string }> };
  let sequence = 0;
  const pending = new Map<number, { resolve: (result: ToolResult) => void; reject: (error: Error) => void }>();
  const lines = createInterface({ input: child.stdout! });
  lines.on("line", line => {
    const message = JSON.parse(line);
    const request = pending.get(message.id);
    if (message.error) request?.reject(new Error(JSON.stringify(message.error)));
    else request?.resolve(message.result);
  });
  const request = (method: string, params: unknown): Promise<ToolResult> => new Promise((resolve, reject) => {
    const id = ++sequence;
    const timeout = setTimeout(() => { pending.delete(id); reject(new Error(`MCP timed out: ${method}`)); }, 30_000);
    const finish = () => { clearTimeout(timeout); pending.delete(id); };
    pending.set(id, { resolve: result => { finish(); resolve(result); }, reject: error => { finish(); reject(error); } });
    child.stdin!.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
  });
  const client = { close: async () => { for (const request of pending.values()) request.reject(new Error("MCP closed")); lines.close(); child.kill(); } };
  try { await request("initialize", { protocolVersion: "2024-11-05" }); }
  catch (error) { await client.close(); throw error; }
  const call = (name: string, args: Record<string, unknown> = {}) => request("tools/call", { name, arguments: args });
  const text = (result: Awaited<ReturnType<typeof call>>) => (result.content as Array<{ text: string }>)[0]!.text;
  return { client, prompt: capture.systemPrompt as string, call, text,
    list: async () => JSON.parse(text(await call("list_shared_computers"))),
    operation: (action: string, rest: Record<string, unknown> = {}) => call("shared_computer", { computer_id: computerId, folder_id: folder.id, action, ...rest }),
  };
}

async function readWriteAndRun(active: Awaited<ReturnType<typeof turn>>, name: string) {
  expect((await active.list()).computers).toHaveLength(1);
  const read = await active.operation("read_file", { path: "brief.txt" });
  expect(read.isError, active.text(read)).not.toBe(true);
  expect(JSON.parse(active.text(read)).content).toContain("isolated fixture");
  const written = await active.operation("write_file", { path: `${name}.txt`, content: "A file created through the lent PC." });
  expect(written.isError, active.text(written)).not.toBe(true);
  expect(readFileSync(join(folder.path, `${name}.txt`), "utf8")).toContain("lent PC");
  const command = await active.operation("run_command", { command: `echo ${name}-terminal-ok` });
  expect(command.isError, active.text(command)).not.toBe(true);
  expect(active.text(command)).toContain(`${name}-terminal-ok`);
  evidence.push({ name, listed: true, read: true, fileCreated: true, terminal: true });
}

it("the owner's other device can use the lent computer from an individual bot's chat", async () => {
  const bot = bots[0]!;
  const active = await turn(() => api("POST", `/api/bots/${bot.id}/messages`, { text: "Read and edit my PC's files.", sendId: randomUUID() }, browser));
  try {
    await readWriteAndRun(active, "direct");
    expect(active.prompt).toContain("check list_shared_computers, then use shared_computer on it");
  } finally {
    await api("POST", `/api/bots/${bot.id}/interrupt`, { threadId: bot.threadId }, browser);
    await active.client.close();
  }
}, 45_000);

it("each room member is told about the owner's lent computer and can read, write and execute there", async () => {
  for (const bot of bots) {
    const active = await turn(() => api("POST", `/api/groups/${room.id}/messages`, {
      text: `@${bot.name} work on the files on my PC.`, sendId: randomUUID(), threadId: room.threadId,
    }, browser));
    try {
      await readWriteAndRun(active, bot.name);
      expect(active.prompt).toContain("check list_shared_computers, then use shared_computer on it");
      expect(active.prompt).toContain("never select_computer");
      expect(active.prompt).toContain("for desktop apps, use");
      expect(active.prompt).not.toContain("Everything you do on screen happens in the built-in browser");
    } finally {
      await api("POST", `/api/groups/${room.id}/interrupt`, { threadId: room.threadId }, browser);
      await active.client.close();
    }
  }
}, 70_000);

it("a guest's room message gets neither the owner's computer nor instructions advertising access", async () => {
  // From here on someone else can sign in to this server, and the strict rule is all there is again.
  guest = await pair("Guest", ["client"]);
  const active = await turn(() => api("POST", `/api/groups/${room.id}/messages`, {
    text: "@Reviewer read that shared computer.", sendId: randomUUID(), threadId: room.threadId,
  }, guest));
  try {
    expect((await active.list()).computers).toEqual([]);
    expect((await active.operation("read_file", { path: "brief.txt" })).isError).toBe(true);
    expect(active.prompt).not.toContain("check list_shared_computers, then use shared_computer on it");
    evidence.push({ name: "guest", listed: false, readRefused: true });
  } finally {
    await api("POST", `/api/groups/${room.id}/interrupt`, { threadId: room.threadId }, browser);
    await active.client.close();
  }
}, 40_000);

it("a program's loopback room message cannot borrow the owner's computer", async () => {
  const active = await turn(() => api("POST", `/api/groups/${room.id}/messages`, {
    text: "@Reviewer read that shared computer.", threadId: room.threadId,
  }, undefined, false));
  try {
    expect((await active.list()).computers).toEqual([]);
    expect((await active.operation("run_command", { command: "echo must-not-run" })).isError).toBe(true);
    expect(active.prompt).not.toContain("check list_shared_computers, then use shared_computer on it");
    evidence.push({ name: "program", listed: false, commandRefused: true });
  } finally {
    await api("POST", `/api/groups/${room.id}/interrupt`, { threadId: room.threadId }, browser);
    await active.client.close();
  }
}, 40_000);
