import { spawn, type ChildProcess } from "node:child_process";
import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath, pathToFileURL } from "node:url";
import { expect, it } from "vitest";

import { launchVerificationServer, runControlOmb, verificationServerArgs, verificationServerEnvironment } from "../scripts/control-omb.ts";
import { createControlClient } from "./control-client.ts";
import { removeTempDir, waitForExit } from "./testing/cleanup.ts";
import { freePortBlock } from "./testing/ports.ts";
import { hostTimeout } from "./testing/host-timeout.ts";
import { ownTurnText } from "./testing/room-handoff-agent.ts";
import { withAnswer } from "./testing/your-computer.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const RERUN_NOTE = "LexeBot restarted while your previous turn here was running";
const RERUN_CHIP = "Resuming after a restart";
const SECRET_PROVIDED = "LexeBot credential update: the user securely provided";
const SEAT_FREE = "the computer this conversation waited for is free again";
const INTERRUPTED_OUTWARD = "Interrupted by a LexeBot restart after it already";
const SETTLED = "Your downstream room requests have settled.";
const GOAL_RUN_ENDED = "The goal run this step belonged to ended with the restart.";
const INTERRUPTED_LINE = "turn interrupted — LexeBot restarted";

const jsonl = (path: string): any[] => existsSync(path)
  ? readFileSync(path, "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line)) : [];

type Row = Record<string, any>;
interface RuntimeDb {
  assignments: Row[];
  events: Array<{ assignmentId: string; kind: string; detail?: string }>;
}

function readRuntimeDb(dataDir: string): RuntimeDb {
  const path = join(dataDir, "runtime.db");
  if (!existsSync(path)) return { assignments: [], events: [] };
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const assignments = (db.prepare("SELECT json FROM assignments ORDER BY created_at, id").all() as Array<{ json: string }>)
      .map((row) => JSON.parse(row.json) as Row);
    const events = (db.prepare("SELECT assignment_id, kind, detail FROM assignment_events ORDER BY id").all() as Array<{ assignment_id: string; kind: string; detail: string | null }>)
      .map((row) => ({ assignmentId: row.assignment_id, kind: row.kind, ...(row.detail == null ? {} : { detail: row.detail }) }));
    return { assignments, events };
  } finally {
    db.close();
  }
}

const chipText = (message: any): string => [message.tool?.name, message.tool?.output, message.text].filter(Boolean).join("\n");

type Responder = { kind: "member"; botId: string } | { kind: "mentions" } | { kind: "everyone" };

async function scenario(test: (f: any) => Promise<void>, options: { fake?: Record<string, string>; scripted?: boolean } = {}) {
  const parentEnv: NodeJS.ProcessEnv = { ...process.env, ...options.fake };
  const session = await launchVerificationServer(parentEnv, undefined, undefined, undefined, undefined, { scripted: options.scripted !== false });
  const url = session.info.url;
  const dataDir = session.info.dataDir;
  let server: ChildProcess = session.child;
  let restarted = false;
  let roomThread: string | undefined;
  const restart = async (signal: NodeJS.Signals, extraEnv: Record<string, string> = {}, before?: () => void) => {
    await waitForExit(server, { signal });
    before?.();
    const env = { ...verificationServerEnvironment(parentEnv, dataDir, Number(new URL(url).port)), ...extraEnv };
    const log = openSync(session.info.logPath, "a", 0o600);
    server = spawn(process.execPath, verificationServerArgs(env), { cwd: ROOT, env, stdio: ["ignore", log, log] });
    restarted = true;
    closeSync(log);
    await expect.poll(async () => {
      try { return (await fetch(`${url}/api/health`, { signal: AbortSignal.timeout(1_000) })).ok; } catch { return false; }
    }, { timeout: 30_000 }).toBe(true);
  };
  try {
    const api = async (method: string, path: string, body?: unknown) => {
      const response = await fetch(`${url}${path}`, { method, headers: { "content-type": "application/json", origin: url },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(20_000) });
      const raw = await response.text();
      let parsed: any = raw;
      try { parsed = JSON.parse(raw); } catch {}
      return { status: response.status, body: parsed };
    };
    const cli = (...args: string[]) => runControlOmb([...args, "--url", url]) as Promise<any>;
    const bot = async (name: string, section: string) => (await cli("new-bot", "--name", name, "--section", section)).bot;
    const clive = await bot("Clive", "Leadership");
    const planPath = join(dataDir, "room-plan.json");
    const plan: Record<string, { script: unknown[] }> = { [clive.id]: { script: [] } };
    const script = (botId: string, ...entries: unknown[]) => {
      (plan[botId] ??= { script: [] }).script.push(...entries);
      writeFileSync(planPath, JSON.stringify(plan));
    };
    writeFileSync(planPath, JSON.stringify(plan));

    const room = async (name: string, memberIds: string[], defaultResponder: Responder) => {
      const created = await api("POST", "/api/groups", { name, memberIds, setup: { bulletin: "", defaultResponder } });
      expect(created.status, JSON.stringify(created.body)).toBeLessThan(300);
      roomThread = created.body.group.threadId;
      return created.body.group as { id: string; threadId: string };
    };
    const post = async (group: { id: string; threadId: string }, text: string, extra: Record<string, unknown> = {}) => {
      const sent = await api("POST", `/api/groups/${group.id}/messages`, { text, threadId: group.threadId, ...extra });
      expect(sent.status, JSON.stringify(sent.body)).toBeLessThan(300);
      return sent.body;
    };
    const roomView = async (groupId: string) => ((await api("GET", "/api/bots?messages=0")).body.groups as any[]).find((group) => group.id === groupId);
    const bots = async () => (await api("GET", "/api/bots?messages=0")).body.bots as any[];
    const db = () => readRuntimeDb(dataDir);
    const roots = () => db().assignments.filter((row) => !row.parentId);
    const roomRoots = (threadId: string) => roots().filter((row) => row.assignee?.destination?.threadId === threadId);
    const eventsOf = (id: string) => db().events.filter((event) => event.assignmentId === id).map((event) => event.kind);
    const turns = (botId?: string): any[] => jsonl(`${planPath}.evidence.jsonl`).filter((turn) => !botId || turn.botId === botId);
    const turn = (key: string) => turns().find((candidate) => candidate.planKey === key);
    const own = (record: any): string => ownTurnText(record?.prompt);
    const messages = async (threadId: string): Promise<any[]> => (await api("GET", `/api/threads/${threadId}/messages?limit=300`)).body.messages ?? [];
    const chips = async (threadId: string, text: string) => (await messages(threadId)).filter((message) => chipText(message).includes(text));
    const said = async (threadId: string, text: string) => (await messages(threadId))
      .filter((message) => message.role === "bot" && message.kind === "text" && String(message.text).includes(text)).length;
    const final = async (threadId: string, text: string, timeout = 30_000) => {
      const ended = () => roots().find((row) => row.status === "failed" || row.status === "cancelled");
      await expect.poll(async () => (await said(threadId, text)) === 1 || ended() !== undefined, { timeout }).toBe(true);
      const root = ended();
      expect(await said(threadId, text), root ? `root ${root.status} (${root.outcome}): ${root.result}` : "").toBe(1);
    };
    const gate = (name: string) => join(dataDir, `${name}.gate`);
    const open = (name: string) => writeFileSync(gate(name), "open");
    const ready = (name: string) => join(dataDir, `${name}.ready`);
    const settle = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
    try {
      await test({ api, cli, bot, clive, dataDir, script, room, post, roomView, bots, db, roots, roomRoots, eventsOf, turns, turn, own, messages, chips, said, final,
        gate, open, ready, settle, restart });
    } catch (error) {
      const summary = {
        turns: turns().map((record) => ({ planKey: record.planKey, unplanned: record.unplanned, threadId: record.threadId, own: own(record).slice(0, 700) })),
        assignments: db().assignments.map(({ id, parentId, status, outcome, outcomeDetail, executions, restarts, restart, result, question, answer, cards, continuation, goalRunId, level }) =>
          ({ id, parentId, status, outcome, outcomeDetail, executions, restarts, restart, result, question, answer, cards, continuation, goalRunId, level })),
        events: db().events,
        room: roomThread ? (await messages(roomThread).catch(() => [])).map((message) => ({ role: message.role, kind: message.kind, from: message.from?.name, text: message.text, tool: message.tool?.name })) : [],
      };
      console.error(`room roots fixture state:\n${JSON.stringify(summary, null, 1)}`);
      throw error;
    }
    expect(turns().filter((record) => record.unplanned).map((record) => own(record).slice(0, 300))).toEqual([]);
  } finally {
    if (restarted) await waitForExit(server, { signal: "SIGTERM" });
    await session.close();
  }
}

const nothingLive = (f: any) => f.db().assignments.filter((row: any) => !["completed", "failed", "cancelled"].includes(row.status));

// LexeBot: changed from the original. Here a line that names several bots is worked on by all of them at once, each in a
// thread of its own (room-parallel-mentions.ts); R1 and the second R8 below describe the round the switch gives back.
it("R1 with parallel mentions off, runs each responder of a person's room message as a root in the room thread", () => scenario(async (f) => {
  expect((await f.api("PATCH", "/api/config", { features: { parallelMentions: false } })).status).toBe(200);
  const mira = await f.bot("Mira", "Engineering");
  const room = await f.room("Engineering", [f.clive.id, mira.id], { kind: "mentions" });
  f.script(f.clive.id, { key: "C0", match: ["R1-JOB"], reply: "R1-CLIVE: the invoices are in." });
  f.script(mira.id, { key: "M0", match: ["R1-JOB"], reply: "R1-MIRA: the total is 42." });
  await f.post(room, "@Clive @Mira R1-JOB: summarise the week's invoices.");
  await f.final(room.threadId, "R1-CLIVE");
  await f.final(room.threadId, "R1-MIRA");
  await expect.poll(() => f.roomRoots(room.threadId).map((row: any) => row.status), { timeout: 15_000 }).toEqual(["completed", "completed"]);
  const rows = f.roomRoots(room.threadId);
  expect(rows.map((row: any) => row.assignee.botId).sort()).toEqual([f.clive.id, mira.id].sort());
  for (const row of rows) {
    expect(row).toMatchObject({ depth: 0, executions: 1, restarts: 0, outcome: "done",
      requester: { kind: "person", threadId: room.threadId, botId: row.assignee.botId },
      origin: { kind: "person", quote: expect.stringContaining("R1-JOB") },
      assignee: { destination: { kind: "room_thread", groupId: room.id, threadId: room.threadId } } });
    expect(row.brief).toContain("R1-JOB");
    expect(f.eventsOf(row.id)).toEqual(expect.arrayContaining(["enqueued", "started", "settled"]));
  }
  expect(rows.find((row: any) => row.assignee.botId === f.clive.id).result).toBe("R1-CLIVE: the invoices are in.");
  expect(f.db().assignments).toHaveLength(2);
  expect(nothingLive(f)).toEqual([]);
  await expect.poll(async () => (await f.roomView(room.id)).working, { timeout: 15_000 }).toBe(false);
  expect((await f.roomView(room.id)).busyBotId).toBeNull();
  expect(f.turns().map((record: any) => record.planKey).sort()).toEqual(["C0", "M0"]);
}), hostTimeout(60_000));

it("R2 a member's coordinate_bots reuses its turn's root, and a Chief's Full reaches the teammate's row and turn", () => scenario(async (f) => {
  const mira = await f.bot("Mira", "Engineering");
  expect((await f.api("PATCH", `/api/bots/${f.clive.id}`, { chiefOfStaff: true, managedSections: ["Engineering"], acknowledgePeerScope: true })).status).toBe(200);
  // Full on the Chief is the operator's grant, seeded on the stored record while the server is down.
  await f.restart("SIGTERM", {}, () => {
    const stored = JSON.parse(readFileSync(join(f.dataDir, "bots.json"), "utf8"));
    const chief = stored.find((candidate: any) => candidate.id === f.clive.id);
    chief.approvalMode = "full"; chief.autoApprove = false;
    writeFileSync(join(f.dataDir, "bots.json"), JSON.stringify(stored, null, 2));
  });
  const room = await f.room("Engineering", [f.clive.id, mira.id], { kind: "member", botId: f.clive.id });
  f.script(f.clive.id,
    { key: "C0", match: ["R2-JOB"], steps: [{ arguments: { bot_ids: [mira.id], message: "R2-BRIEF: check the export numbers." } }], reply: "R2-SENT: Mira is on it." },
    { key: "C1", match: [SETTLED, "R2-RESULT"], reply: "R2-FINAL: confirmed, 42." });
  f.script(mira.id, { key: "M0", match: ["R2-BRIEF"], reply: "R2-RESULT: the numbers add up." });
  await f.post(room, "R2-JOB: have Mira check the export numbers and confirm.");
  await f.final(room.threadId, "R2-FINAL", 45_000);
  await expect.poll(() => f.db().assignments.map((row: any) => row.status), { timeout: 15_000 }).toEqual(["completed", "completed"]);
  const rows = f.db().assignments;
  const root = rows.find((row: any) => !row.parentId);
  const child = rows.find((row: any) => row.parentId);
  expect(root).toMatchObject({ id: child.parentId, status: "completed", executions: 2, level: "full",
    assignee: { botId: f.clive.id, destination: { kind: "room_thread", groupId: room.id, threadId: room.threadId } } });
  expect(child).toMatchObject({ rootId: root.id, status: "completed", outcome: "done", level: "full", result: "R2-RESULT: the numbers add up.",
    assignee: { botId: mira.id, destination: { kind: "room_thread", groupId: room.id, threadId: room.threadId } },
    requester: { kind: "bot_turn", botId: f.clive.id, threadId: room.threadId, chief: true } });
  expect(f.db().events.find((event: any) => event.assignmentId === child.id && event.kind === "started")?.detail).toContain("level full");
  expect(f.turn("C0").permissionMode).toBe("bypassPermissions");
  expect(f.turn("M0").permissionMode).toBe("bypassPermissions");
  expect(f.turns().map((record: any) => record.planKey)).toEqual(["C0", "M0", "C1"]);
  expect(nothingLive(f)).toEqual([]);
}), hostTimeout(120_000));

const parkOnCredential = async (f: any, room: { id: string; threadId: string }, job: string) => {
  f.script(f.clive.id, { key: "C0", match: [job], steps: [{ tool: "request_credential", arguments: { credential_id: "xaiApiKey", reason: `${job} fixture model` } }], reply: `${job}-ASKED: waiting for the key.` });
  await f.post(room, `${job}: set up the Grok model; ask me for the key you need.`);
  await f.final(room.threadId, `${job}-ASKED`);
  await expect.poll(() => f.roomRoots(room.threadId)[0]?.status, { timeout: 15_000 }).toBe("needs_input");
  const card = (await f.messages(room.threadId)).find((message: any) => message.kind === "secret");
  expect(card).toBeDefined();
  expect(card.from.botId).toBe(f.clive.id);
  expect(card.secret.resumed).toBeUndefined();
  const parked = f.roomRoots(room.threadId)[0];
  expect(parked).toMatchObject({ status: "needs_input", cards: [card.id], executions: 1, question: expect.stringContaining("provide") });
  expect(f.eventsOf(parked.id)).toContain("parked");
  await expect.poll(async () => (await f.roomView(room.id)).working, { timeout: 15_000 }).toBe(false);
  expect((await f.roomView(room.id)).busyBotId).toBeNull();
  expect((await f.bots()).find((candidate: any) => candidate.id === f.clive.id).busy).toBe(false);
  await f.settle(500);
  expect(f.turns(f.clive.id).map((record: any) => record.planKey)).toEqual(["C0"]);
  return { card, parked };
};

it("R3 parks a member's root on its credential card, keeps the room taking messages, and resumes the member with the provided line", () => scenario(async (f) => {
  const room = await f.room("Engineering", [f.clive.id], { kind: "member", botId: f.clive.id });
  const { card, parked } = await parkOnCredential(f, room, "R3-JOB");
  f.script(f.clive.id, { key: "C-TYPED", match: ["R3-TYPED"], reply: "R3-TYPED-DONE: hello back." }, { key: "C1", match: [SECRET_PROVIDED], reply: "R3-DONE: the model is set up." });
  await f.post(room, "R3-TYPED: hello while the card waits.");
  await f.final(room.threadId, "R3-TYPED-DONE");
  await expect.poll(() => f.roomRoots(room.threadId).map((row: any) => row.status), { timeout: 15_000 }).toEqual(["needs_input", "completed"]);
  expect(f.roomRoots(room.threadId)[0]).toMatchObject({ id: parked.id, cards: [card.id], executions: 1 });
  expect((await f.api("PUT", "/api/config", { xai: { key: "xai-fixture-key" } })).status).toBe(200);
  const provided = await f.api("POST", `/api/bots/${f.clive.id}/secret-cards/${card.id}/provided`, { threadId: room.threadId });
  expect(provided.status, JSON.stringify(provided.body)).toBe(200);
  expect(provided.body).toEqual({ provided: true, resumed: true });
  await f.final(room.threadId, "R3-DONE");
  await expect.poll(() => f.roomRoots(room.threadId)[0]?.status, { timeout: 15_000 }).toBe("completed");
  expect(f.roomRoots(room.threadId)).toHaveLength(2);
  expect(f.roomRoots(room.threadId)[0]).toMatchObject({ id: parked.id, status: "completed", outcome: "done", executions: 2, result: "R3-DONE: the model is set up." });
  expect(f.roomRoots(room.threadId)[0].cards).toBeUndefined();
  expect(f.eventsOf(parked.id)).toEqual(expect.arrayContaining(["parked", "answered", "started", "settled"]));
  expect(f.turns(f.clive.id).map((record: any) => record.planKey)).toEqual(["C0", "C-TYPED", "C1"]);
  expect(f.own(f.turn("C1"))).toContain(SECRET_PROVIDED);
  expect((await f.messages(room.threadId)).find((message: any) => message.id === card.id).secret).toMatchObject({ provided: true, resumed: true });
  expect((await f.api("POST", `/api/bots/${f.clive.id}/secret-cards/${card.id}/provided`, { threadId: room.threadId })).status).toBe(200);
  await f.settle(500);
  expect(f.turns(f.clive.id).map((record: any) => record.planKey)).toEqual(["C0", "C-TYPED", "C1"]);
  expect(nothingLive(f)).toEqual([]);
  expect((await f.roomView(room.id)).working).toBe(false);
}), hostTimeout(90_000));

it("R4 Stop in the room cancels the parked root and stops the card; providing afterwards saves but starts nothing", () => scenario(async (f) => {
  const room = await f.room("Engineering", [f.clive.id], { kind: "member", botId: f.clive.id });
  const { card, parked } = await parkOnCredential(f, room, "R4-JOB");
  expect((await f.api("POST", `/api/groups/${room.id}/interrupt`, { threadId: room.threadId })).status).toBe(200);
  await expect.poll(() => f.roomRoots(room.threadId)[0]?.status, { timeout: 15_000 }).toBe("cancelled");
  expect(f.roomRoots(room.threadId)[0]).toMatchObject({ id: parked.id, status: "cancelled", outcome: "stopped", executions: 1 });
  const stopped = (await f.messages(room.threadId)).find((message: any) => message.id === card.id).secret;
  expect(stopped).toMatchObject({ stopped: true });
  expect(stopped.resumed).toBeUndefined();
  expect(stopped.provided).toBeUndefined();
  expect((await f.api("PUT", "/api/config", { xai: { key: "xai-fixture-key" } })).status).toBe(200);
  const provided = await f.api("POST", `/api/bots/${f.clive.id}/secret-cards/${card.id}/provided`, { threadId: room.threadId });
  expect(provided.status, JSON.stringify(provided.body)).toBe(200);
  expect(provided.body).toEqual({ provided: true, resumed: false });
  await f.settle(1_500);
  const after = (await f.messages(room.threadId)).find((message: any) => message.id === card.id).secret;
  expect(after).toMatchObject({ provided: true, stopped: true });
  expect(after.resumed).toBeUndefined();
  expect(f.roomRoots(room.threadId)).toHaveLength(1);
  expect(f.roomRoots(room.threadId)[0]).toMatchObject({ status: "cancelled", outcome: "stopped", executions: 1 });
  expect(f.turns(f.clive.id).map((record: any) => record.planKey)).toEqual(["C0"]);
  expect((await f.messages(room.threadId)).filter((message: any) => message.kind === "activity" && String(message.tool?.name ?? "").startsWith("error:"))).toEqual([]);
  expect((await f.roomView(room.id))).toMatchObject({ working: false, busyBotId: null });
  expect((await f.bots()).find((candidate: any) => candidate.id === f.clive.id).busy).toBe(false);
}), hostTimeout(60_000));

// The host desktop fallback exists on macOS and Windows only.
const itHost = process.platform === "linux" ? it.skip : it;
itHost("R5 queues a member's root on the computer seat at the wait ceiling, FIFO with a direct root, and continues it when the seat frees", async () => {
  const CEILING_MS = 1_500;
  const home = mkdtempSync(join(tmpdir(), "omb-room-roots-seat-"));
  const data = join(home, "data");
  const ui = join(home, "static");
  const stateFile = join(home, "vm.json");
  const dumpFile = join(home, "dump.json");
  const finishFile = join(home, "finish");
  let output = "";
  let child: ChildProcess | null = null;
  const port = await freePortBlock([0, 1]);
  const base = `http://127.0.0.1:${port}`;
  const api = async (method: string, path: string, body?: unknown) => {
    const response = await fetch(base + path, { method, headers: { "content-type": "application/json", origin: base }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    return { status: response.status, body: await response.json() as any };
  };
  const apiOk = async (method: string, path: string, body?: unknown) => {
    const result = await api(method, path, body);
    expect(result.status, `${method} ${path}: ${JSON.stringify(result.body)}`).toBeLessThan(400);
    return result.body;
  };
  const until = async <T>(read: () => T | Promise<T>, accept: (value: T) => boolean, ms = 30_000): Promise<T> => {
    const end = Date.now() + ms;
    for (;;) {
      const value = await read();
      if (accept(value)) return value;
      if (Date.now() >= end) throw new Error(`Fixture wait expired: ${JSON.stringify(value)}\n${output.slice(-12_000)}`);
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  };
  const dumpFor = (botId: string): Promise<any> => until((): any => {
    if (!existsSync(dumpFile)) return null;
    try { const sent = JSON.parse(readFileSync(dumpFile, "utf8")); return sent.mcpConfig?.mcpServers?.computer?.env?.OMB_CONTROL_URL?.includes(botId) ? sent : null; } catch { return null; }
  }, Boolean);
  const gate = (sent: any) => createControlClient({ url: sent.mcpConfig.mcpServers.computer.env.OMB_CONTROL_URL, token: sent.mcpConfig.mcpServers.computer.env.OMB_CONTROL_TOKEN }).state(true);
  const taskOf = (botId: string, threadId: string) => api("GET", "/api/bots?messages=0").then(({ body }) =>
    body.bots.find((bot: any) => bot.id === botId)?.tasks.find((task: any) => task.threadId === threadId));
  const botOf = (botId: string) => api("GET", "/api/bots?messages=0").then(({ body }) => body.bots.find((bot: any) => bot.id === botId));
  const roomOf = (groupId: string) => api("GET", "/api/bots?messages=0").then(({ body }) => body.groups.find((group: any) => group.id === groupId));
  const rootIn = (threadId: string) => readRuntimeDb(data).assignments.find((row) => !row.parentId && row.assignee?.destination?.threadId === threadId);
  const eventsOf = (id: string) => readRuntimeDb(data).events.filter((event) => event.assignmentId === id).map((event) => event.kind);
  const chat = async (threadId: string) => (await api("GET", `/api/threads/${threadId}/messages?limit=100`)).body.messages as any[];
  try {
    writeFileSync(stateFile, JSON.stringify({ noContainers: true }));
    mkdirSync(data);
    mkdirSync(join(ui, "assets"), { recursive: true });
    writeFileSync(join(ui, "index.html"), "<title>Room roots</title>");
    writeFileSync(join(ui, "assets", "test.css"), "body{}");
    mkdirSync(join(home, "user-data"), { recursive: true });
    writeFileSync(join(home, "user-data", "cua-connection.json"), JSON.stringify({
      mode: "embedded", status: "ready", socketPath: join(home, "cua.sock"), mcpCommand: "/fixture/cua-driver", mcpArgs: ["mcp"], mcpEnv: {},
    }), { mode: 0o600 });
    writeFileSync(join(data, "config.json"), JSON.stringify({ instances: { claude: {
      driver: "claudeAgent", config: { cli: join(ROOT, "server/testing/fake-claude-cli.ts") },
      environment: { FAKE_CLAUDE_MODE: "slow", FAKE_CLAUDE_DUMP: dumpFile, FAKE_CLAUDE_SLOW_FINISH_GATE: finishFile },
    } } }));
    const proc = spawn(process.execPath, ["--import", pathToFileURL(join(ROOT, "server/testing/group-local-vm-hooks.mjs")).href,
      "--import", pathToFileURL(join(ROOT, "server/testing/desktop-parent.mjs")).href, join(ROOT, "server/index.ts")], {
      cwd: ROOT, env: {
        PATH: dirname(process.execPath), ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}),
        HOME: home, USERPROFILE: home, OMB_DATA_DIR: data, APPDATA: join(home, "appdata"), LOCALAPPDATA: join(home, "localappdata"),
        TEMP: home, TMP: home, TMPDIR: home, OMB_PORT: String(port), OMB_WEBHOOK_PORT: String(port + 1), OMB_STATIC_DIR: ui, OMB_TEST_VM_STATE: stateFile,
        OMB_TEST_DESKTOP_CUA_CONNECTION: join(home, "user-data", "cua-connection.json"), OMB_COMPUTER_CALL_WAIT_MS: "4000", OMB_COMPUTER_CALL_ACT_WITHIN_MS: "1000",
        OMB_COMPUTER_WAIT_MAX_MS: String(CEILING_MS),
      }, stdio: ["ignore", "pipe", "pipe"],
    });
    child = proc;
    proc.stdout!.on("data", (chunk) => { output += chunk; });
    proc.stderr!.on("data", (chunk) => { output += chunk; });
    await until(async () => {
      if (proc.exitCode !== null) throw new Error(`server exited during boot:\n${output}`);
      try { return (await fetch(base + "/api/health")).ok; } catch { return false; }
    }, Boolean);

    const { bot: holder } = await apiOk("POST", "/api/bots", { name: "Seat Holder", settings: { approvalMode: "ask" } });
    const { task: held } = await apiOk("POST", `/api/bots/${holder.id}/tasks`, {});
    await apiOk("POST", `/api/bots/${holder.id}/messages`, { text: "Hold the screen slowly.", threadId: held.threadId });
    await until(() => taskOf(holder.id, held.threadId), (task) => task?.busy === true);
    // Below Full access (these bots ask), the person is asked once before each turn first uses their computer.
    expect(await withAnswer(base, held.threadId, gate(await dumpFor(holder.id)))).toEqual({ held: false, helpOpen: false });
    const { bot: waiter } = await apiOk("POST", "/api/bots", { name: "Seat Waiter", settings: { approvalMode: "ask" } });
    const { task: wait } = await apiOk("POST", `/api/bots/${waiter.id}/tasks`, {});
    await apiOk("POST", `/api/bots/${waiter.id}/messages`, { text: "R5-DIRECT: use the screen too.", threadId: wait.threadId });
    await until(() => taskOf(waiter.id, wait.threadId), (task) => task?.busy === true);
    expect((await withAnswer(base, wait.threadId, gate(await dumpFor(waiter.id)))).held).toBe(true);
    const direct = (await until(() => rootIn(wait.threadId), (row) => row?.status === "queued"))!;
    expect(direct).toMatchObject({ status: "queued", continuation: { note: expect.stringContaining(SEAT_FREE), count: 1 } });
    rmSync(dumpFile, { force: true });
    const { bot: member } = await apiOk("POST", "/api/bots", { name: "Seat Member" });
    // A room turn reaches a desktop only through the member's own setting (no Auto fallback in a room).
    await apiOk("PATCH", `/api/bots/${member.id}`, { computer: "local" });
    const { group: room } = await apiOk("POST", "/api/groups", { name: "Screen room", memberIds: [member.id], setup: { bulletin: "", defaultResponder: { kind: "member", botId: member.id } } });
    await apiOk("POST", `/api/groups/${room.id}/messages`, { text: "R5-ROOM: use the screen in the room.", threadId: room.threadId });
    await until(() => botOf(member.id), (bot) => bot?.busy === true);
    const memberLaunch = await dumpFor(member.id).catch(async (error) => {
      throw new Error(`${error instanceof Error ? error.message : String(error)}\nroom chat: ${JSON.stringify((await chat(room.threadId)).map((message) => [message.kind, message.from?.name, chipText(message)]))}`);
    });
    expect((await gate(memberLaunch)).held).toBe(true);
    const root = (await until(() => rootIn(room.threadId), (row) => row?.status === "queued"))!;
    expect(root).toMatchObject({ status: "queued", executions: 1, continuation: { note: expect.stringContaining(SEAT_FREE), count: 1 },
      assignee: { botId: member.id, destination: { kind: "room_thread", groupId: room.id, threadId: room.threadId } } });
    expect(eventsOf(root.id)).toContain("continued");
    expect(root.createdAt).toBeGreaterThan(direct.createdAt);
    await until(() => botOf(member.id), (bot) => bot?.busy === false);
    const parkedChip = (await chat(room.threadId)).find((message) => chipText(message).includes("Parked — it continues automatically when the computer is free"));
    expect(parkedChip, JSON.stringify((await chat(room.threadId)).map(chipText))).toBeDefined();
    expect(chipText(parkedChip)).toContain("Seat Holder");
    expect((await roomOf(room.id)).busyBotId).toBeNull();
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    expect([rootIn(wait.threadId)!.status, rootIn(room.threadId)!.status]).toEqual(["queued", "queued"]);
    for (const id of [direct.id, root.id]) expect(eventsOf(id).filter((kind) => ["settled", "cancelled", "budget", "refused"].includes(kind))).toEqual([]);
    writeFileSync(finishFile, "finish");
    await until(() => taskOf(holder.id, held.threadId), (task) => task?.busy === false);
    const continuedDirect = await until(() => rootIn(wait.threadId), (row) => row?.status === "completed", 45_000);
    expect(continuedDirect).toMatchObject({ status: "completed", outcome: "done", executions: 2 });
    const continuedRoom = await until(() => rootIn(room.threadId), (row) => row?.status === "completed", 45_000);
    expect(continuedRoom).toMatchObject({ id: root.id, status: "completed", outcome: "done", executions: 2 });
    expect(eventsOf(root.id)).toEqual(expect.arrayContaining(["started", "continued", "started", "settled"]));
    const events = readRuntimeDb(data).events;
    const secondStart = (id: string) => events.findIndex((event, index) => event.assignmentId === id && event.kind === "started"
      && events.slice(0, index).some((prior) => prior.assignmentId === id && prior.kind === "started"));
    expect(secondStart(direct.id)).toBeGreaterThan(-1);
    expect(secondStart(direct.id)).toBeLessThan(secondStart(root.id));
    // Read from the transcript, not the fake's launch dump: the dump keeps only the latest launch, and the continuations launch in parallel.
    const rows = await chat(room.threadId);
    const replies = rows.filter((message) => message.role === "bot" && message.kind === "text" && message.from?.botId === member.id);
    const shown = JSON.stringify(rows.map((message) => [message.kind, message.from?.name, message.turnId, chipText(message).slice(0, 80)]));
    expect(new Set(replies.map((message) => message.turnId)).size, shown).toBe(2);
    expect(replies.some((message) => String(message.text).includes(SEAT_FREE)), shown).toBe(true);
    expect(rows.filter((message) => chipText(message).includes("Parked — it continues automatically")).length).toBe(1);
    await until(() => roomOf(room.id), (group) => group?.working === false && group.busyBotId === null);
    await until(() => botOf(member.id), (bot) => bot?.busy === false);
  } finally {
    if (child) {
      writeFileSync(finishFile, "finish");
      await waitForExit(child, { signal: "SIGTERM" });
    }
    rmSync(dumpFile, { force: true });
    await removeTempDir(home);
  }
}, hostTimeout(120_000));

it("R6 reruns a member's cut turn once after a restart, in place, with the restart note and the member's resuming chip", () => scenario(async (f) => {
  const room = await f.room("Engineering", [f.clive.id], { kind: "member", botId: f.clive.id });
  f.script(f.clive.id,
    { key: "C-RERUN", match: ["R6-JOB", RERUN_NOTE], reply: "R6-FINAL: migrated once." },
    { key: "C-CUT", match: ["R6-JOB"], readyFile: f.ready("cut"), gateFile: f.gate("cut"), reply: "never" });
  await f.post(room, "R6-JOB: migrate the invoices and report.");
  await expect.poll(() => existsSync(f.ready("cut")), { timeout: 30_000 }).toBe(true);
  await expect.poll(() => f.roomRoots(room.threadId)[0]?.status, { timeout: 15_000 }).toBe("running");
  const cut = f.roomRoots(room.threadId)[0];
  await f.restart("SIGTERM");
  f.open("cut");
  await expect.poll(() => f.turns(f.clive.id).map((record: any) => record.planKey).at(-1), { timeout: 30_000 }).toBe("C-RERUN");
  const rerun = f.own(f.turn("C-RERUN"));
  expect(rerun).toContain(RERUN_NOTE);
  expect(rerun).toContain("Continue the request you were working on");
  expect(rerun).toContain("R6-JOB");
  await f.final(room.threadId, "R6-FINAL");
  await expect.poll(() => f.roomRoots(room.threadId)[0]?.status, { timeout: 15_000 }).toBe("completed");
  expect(f.roomRoots(room.threadId)).toHaveLength(1);
  expect(f.roomRoots(room.threadId)[0]).toMatchObject({ id: cut.id, status: "completed", outcome: "done", restarts: 1, executions: 2, result: "R6-FINAL: migrated once." });
  expect(f.eventsOf(cut.id)).toContain("restart_reconciled");
  const chips = await f.chips(room.threadId, RERUN_CHIP);
  expect(chips).toHaveLength(1);
  expect(chips[0].from?.botId).toBe(f.clive.id);
  expect(await f.chips(room.threadId, INTERRUPTED_LINE)).toHaveLength(0);
  await f.settle(500);
  expect(f.turns(f.clive.id).filter((record: any) => record.planKey === "C-RERUN")).toHaveLength(1);
  expect((await f.roomView(room.id))).toMatchObject({ working: false, busyBotId: null });
}), hostTimeout(90_000));

it("R6 does not rerun a member's cut turn that already pushed: the root ends with what it did, said once in the room", async () => {
  const home = mkdtempSync(join(tmpdir(), "omb-room-roots-outward-"));
  try {
    await scenario(async (f) => {
      const room = await f.room("Engineering", [f.clive.id], { kind: "member", botId: f.clive.id });
      await f.post(room, "R6B-JOB: push the release branch.");
      await expect.poll(async () => (await f.messages(room.threadId)).some((message: any) => message.kind === "activity" && message.tool?.name === "Bash" && message.tool.ok === true), { timeout: 30_000 }).toBe(true);
      await expect.poll(() => f.roomRoots(room.threadId)[0]?.status, { timeout: 15_000 }).toBe("running");
      const cut = f.roomRoots(room.threadId)[0];
      await f.restart("SIGTERM");
      await expect.poll(() => f.roomRoots(room.threadId)[0]?.status, { timeout: 30_000 }).toBe("failed");
      const root = f.roomRoots(room.threadId)[0];
      expect(root).toMatchObject({ id: cut.id, status: "failed", outcome: "interrupted", executions: 1, restarts: 0 });
      expect(root.outcomeDetail.startsWith(INTERRUPTED_OUTWARD), root.outcomeDetail).toBe(true);
      expect(root.outcomeDetail).toContain("git push");
      expect(f.db().events.find((event: any) => event.assignmentId === root.id && event.kind === "restart_reconciled")?.detail).toBe("failed: outward action done");
      await expect.poll(async () => (await f.chips(room.threadId, INTERRUPTED_OUTWARD)).length, { timeout: 15_000 }).toBe(1);
      const line = (await f.chips(room.threadId, INTERRUPTED_OUTWARD))[0];
      expect(line.tool.name.startsWith("error: ")).toBe(true);
      expect(line.tool.name).toContain("git push");
      expect(line.from?.botId).toBe(f.clive.id);
      expect(await f.chips(room.threadId, RERUN_CHIP)).toHaveLength(0);
      expect(await f.chips(room.threadId, INTERRUPTED_LINE)).toHaveLength(0);
      await f.settle(1_500);
      expect(f.roomRoots(room.threadId)).toHaveLength(1);
      expect(f.roomRoots(room.threadId)[0]).toMatchObject({ status: "failed", executions: 1 });
      expect((await f.roomView(room.id))).toMatchObject({ working: false, busyBotId: null });
      expect((await f.bots()).find((candidate: any) => candidate.id === f.clive.id).busy).toBe(false);
    }, { scripted: false, fake: {
      FAKE_CLAUDE_MODE: "slow",
      FAKE_CLAUDE_SLOW_FINISH_GATE: join(home, "finish"),
      FAKE_CLAUDE_TOOL_CALLS: JSON.stringify([{ name: "Bash", input: { command: "git push origin release" }, ok: true, output: [{ type: "text", text: "pushed" }] }]),
    } });
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}, hostTimeout(90_000));

it("R7 does not rerun a cut goal step after a restart: its run ended with the restart, the step ends with that reason, silently", () => scenario(async (f) => {
  const mira = await f.bot("Mira", "Engineering");
  const room = await f.room("Engineering", [f.clive.id, mira.id], { kind: "member", botId: f.clive.id });
  f.script(f.clive.id, { key: "C-STEP", match: ["R7-GOAL"], readyFile: f.ready("step"), gateFile: f.gate("step"), reply: "never" });
  await f.post(room, "R7-GOAL: get the export verified.", { mode: "goal" });
  await expect.poll(() => existsSync(f.ready("step")), { timeout: 30_000 }).toBe(true);
  const card = (await f.messages(room.threadId)).find((message: any) => message.kind === "goal.run");
  expect(card?.goalRun?.runId).toBeDefined();
  await expect.poll(() => f.roomRoots(room.threadId)[0]?.status, { timeout: 15_000 }).toBe("running");
  const step = f.roomRoots(room.threadId)[0];
  expect(step).toMatchObject({ goalRunId: card.goalRun.runId, executions: 1, assignee: { botId: f.clive.id, destination: { kind: "room_thread", threadId: room.threadId } } });
  await f.restart("SIGTERM");
  f.open("step");
  await expect.poll(() => f.roomRoots(room.threadId)[0]?.status, { timeout: 30_000 }).toBe("failed");
  const after = f.roomRoots(room.threadId)[0];
  expect(after).toMatchObject({ id: step.id, status: "failed", restarts: 1, result: GOAL_RUN_ENDED });
  expect(f.eventsOf(step.id)).toContain("restart_reconciled");
  expect((await f.messages(room.threadId)).find((message: any) => message.id === card.id).goalRun.status).not.toBe("working");
  await f.settle(1_500);
  expect(f.turns(f.clive.id).filter((record: any) => record.planKey !== "C-STEP")).toEqual([]);
  expect(f.roomRoots(room.threadId)).toHaveLength(1);
  expect(await f.chips(room.threadId, RERUN_CHIP)).toHaveLength(0);
  expect(await f.chips(room.threadId, GOAL_RUN_ENDED)).toHaveLength(0);
  expect(await f.chips(room.threadId, INTERRUPTED_LINE)).toHaveLength(0);
  expect((await f.roomView(room.id))).toMatchObject({ working: false, busyBotId: null });
  expect(nothingLive(f)).toEqual([]);
}), hostTimeout(90_000));

it("R7 a goal step the watchdog stops after it posted a credential card fails as stalled and stops the card", () => scenario(async (f) => {
  const mira = await f.bot("Mira", "Engineering");
  const room = await f.room("Engineering", [f.clive.id, mira.id], { kind: "member", botId: f.clive.id });
  f.script(f.clive.id, { key: "C-STEP", match: ["R7S-GOAL"], steps: [{ tool: "request_credential", arguments: { credential_id: "xaiApiKey", reason: "R7S fixture model" } }],
    gateFile: f.gate("step"), reply: "R7S-LATE: never shown." });
  await f.post(room, "R7S-GOAL: set up the Grok model; ask me for the key you need.", { mode: "goal" });
  const messages = (): Promise<Array<{ id: string; kind: string; secret?: { stopped?: boolean }; goalRun?: { status: string } }>> => f.messages(room.threadId);
  await expect.poll(async () => (await messages()).find((message) => message.kind === "secret")?.id, { timeout: 30_000 }).toBeTruthy();
  const card = (await messages()).find((message) => message.kind === "secret")!;
  const step = f.roomRoots(room.threadId)[0];
  expect(step).toMatchObject({ status: "running", goalRunId: expect.any(String) });
  writeFileSync(join(f.dataDir, "stall-turns"), "now");
  try { await expect.poll(() => f.roomRoots(room.threadId)[0]?.status, { timeout: 20_000 }).toBe("failed"); } finally { rmSync(join(f.dataDir, "stall-turns"), { force: true }); }
  expect(f.roomRoots(room.threadId)[0]).toMatchObject({ id: step.id, status: "failed", outcome: "stalled", executions: 1 });
  expect(f.roomRoots(room.threadId)[0].cards).toBeUndefined();
  expect((await messages()).find((message) => message.id === card.id)?.secret).toMatchObject({ stopped: true });
  // The run retries a stalled step once: that attempt ends without a decision, and so does the run.
  f.open("step");
  await expect.poll(async () => (await messages()).find((message) => message.kind === "goal.run")?.goalRun?.status, { timeout: 30_000 }).not.toBe("working");
  expect(nothingLive(f)).toEqual([]);
}, { fake: { OMB_TEST_STALL_CLOCK: "1" } }), hostTimeout(60_000));

it("R8 runs a chained @mention as a root of its own, with the hop recorded", () => scenario(async (f) => {
  const mira = await f.bot("Mira", "Engineering");
  const room = await f.room("Engineering", [f.clive.id, mira.id], { kind: "member", botId: f.clive.id });
  f.script(f.clive.id, { key: "C0", match: ["R8-JOB"], reply: "R8-CLIVE: @Mira please confirm the total." });
  f.script(mira.id, { key: "M1", match: ["R8-JOB", "R8-CLIVE"], reply: "R8-MIRA: confirmed, 42." });
  await f.post(room, "R8-JOB: what is the week's total?");
  await f.final(room.threadId, "R8-MIRA");
  await expect.poll(() => f.roomRoots(room.threadId).map((row: any) => row.status), { timeout: 15_000 }).toEqual(["completed", "completed"]);
  const [first, mentioned] = f.roomRoots(room.threadId);
  expect(first).toMatchObject({ assignee: { botId: f.clive.id }, executions: 1, result: "R8-CLIVE: @Mira please confirm the total." });
  expect(first.brief).toContain("R8-JOB");
  expect(mentioned).toMatchObject({ assignee: { botId: mira.id, destination: { kind: "room_thread", threadId: room.threadId } }, depth: 0, executions: 1,
    requester: { kind: "person", threadId: room.threadId }, origin: { kind: "person", quote: expect.stringContaining("R8-JOB") }, result: "R8-MIRA: confirmed, 42." });
  expect(mentioned.brief.startsWith("Mentioned by Clive (hop 1): R8-CLIVE"), mentioned.brief).toBe(true);
  expect(mentioned.parentId).toBeUndefined();
  expect(f.db().assignments).toHaveLength(2);
  expect(f.turns().map((record: any) => record.planKey)).toEqual(["C0", "M1"]);
  expect(nothingLive(f)).toEqual([]);
  expect((await f.roomView(room.id))).toMatchObject({ working: false, busyBotId: null });
}), hostTimeout(60_000));

it("R8 answers a direct bot @mention again for a bot that already spoke, up to three hops", () => scenario(async (f) => {
  const mira = await f.bot("Mira", "Engineering");
  const room = await f.room("Engineering", [f.clive.id, mira.id], { kind: "member", botId: f.clive.id });
  f.script(f.clive.id,
    { key: "C0", match: ["R8B-JOB"], reply: "R8B-C0: @Mira please check the total." },
    { key: "C2", match: ["R8B-M1"], reply: "R8B-C2: @Mira and the tax line?" },
    { key: "C-EXTRA", repeat: true, match: ["R8B"], reply: "R8B-EXTRA" });
  f.script(mira.id,
    { key: "M1", match: ["R8B-C0"], reply: "R8B-M1: 42. @Clive anything else?" },
    { key: "M3", match: ["R8B-C2"], reply: "R8B-M3: tax is 4. @Clive done." },
    { key: "M-EXTRA", repeat: true, match: ["R8B"], reply: "R8B-EXTRA" });
  await f.post(room, "R8B-JOB: what is the week's total?");
  await f.final(room.threadId, "R8B-M3");
  await expect.poll(() => f.roomRoots(room.threadId).map((row: any) => row.status), { timeout: 15_000 }).toEqual(["completed", "completed", "completed", "completed"]);
  expect(f.roomRoots(room.threadId).map((row: any) => row.brief.split(":")[0])).toEqual(["R8B-JOB", "Mentioned by Clive (hop 1)", "Mentioned by Mira (hop 2)", "Mentioned by Clive (hop 3)"]);
  expect(f.turns().map((record: any) => record.planKey)).toEqual(["C0", "M1", "C2", "M3"]);
  expect(nothingLive(f)).toEqual([]);
}), hostTimeout(90_000));

it("R8 with parallel mentions off, does not run a bot twice for one reply when a nested mention already woke it", () => scenario(async (f) => {
  expect((await f.api("PATCH", "/api/config", { features: { parallelMentions: false } })).status).toBe(200);
  const mira = await f.bot("Mira", "Engineering");
  const bee = await f.bot("Bee", "Engineering");
  const room = await f.room("Engineering", [f.clive.id, mira.id, bee.id], { kind: "mentions" });
  f.script(bee.id,
    { key: "B0", match: ["R8C-JOB"], reply: "R8C-B0: noted." },
    { key: "B1", match: ["R8C-M1"], reply: "R8C-B1: agreed." },
    { key: "B-EXTRA", repeat: true, match: ["R8C"], reply: "R8C-EXTRA" });
  f.script(f.clive.id,
    { key: "C0", match: ["R8C-JOB"], reply: "R8C-C0: @Mira please check, @Bee please confirm." },
    { key: "C-EXTRA", repeat: true, match: ["R8C"], reply: "R8C-EXTRA" });
  f.script(mira.id,
    { key: "M1", match: ["R8C-C0"], reply: "R8C-M1: 42. @Bee agree?" },
    { key: "M-EXTRA", repeat: true, match: ["R8C"], reply: "R8C-EXTRA" });
  await f.post(room, "R8C-JOB: @Bee note this, then @Clive ask around.");
  await f.final(room.threadId, "R8C-B1");
  await expect.poll(() => nothingLive(f), { timeout: 15_000 }).toEqual([]);
  expect(f.turns().map((record: any) => record.planKey)).toEqual(["B0", "C0", "M1", "B1"]);
}), hostTimeout(90_000));

it("R8 does not wake a bot that already spoke for an @everyone from another bot", () => scenario(async (f) => {
  const mira = await f.bot("Mira", "Engineering");
  const room = await f.room("Engineering", [f.clive.id, mira.id], { kind: "member", botId: f.clive.id });
  f.script(f.clive.id,
    { key: "C0", match: ["R8D-JOB"], reply: "R8D-C0: @Mira please check the total." },
    { key: "C-EXTRA", repeat: true, match: ["R8D"], reply: "R8D-EXTRA" });
  f.script(mira.id,
    { key: "M1", match: ["R8D-C0"], reply: "R8D-M1: 42. Thanks @everyone." },
    { key: "M-EXTRA", repeat: true, match: ["R8D"], reply: "R8D-EXTRA" });
  await f.post(room, "R8D-JOB: what is the week's total?");
  await f.final(room.threadId, "R8D-M1");
  await expect.poll(() => nothingLive(f), { timeout: 15_000 }).toEqual([]);
  expect(f.turns().map((record: any) => record.planKey)).toEqual(["C0", "M1"]);
}), hostTimeout(90_000));

const goalDone = (detail: string) => `<lexebot-goal>${JSON.stringify({ status: "completed", detail })}</lexebot-goal>`;
const sendGoal = (f: any, bot: { id: string; threadId: string }, text: string) =>
  f.api("POST", `/api/bots/${bot.id}/messages`, { text, mode: "goal", threadId: bot.threadId });

it("R9 a one-on-one goal step hands work to a teammate from its own root, and the root ends with the step", () => scenario(async (f) => {
  const mira = await f.bot("Mira", "Leadership");
  const clive = (await f.bots()).find((bot: any) => bot.id === f.clive.id);
  f.script(f.clive.id,
    { key: "C-STEP", match: ["R9-GOAL"], steps: [{ arguments: { bot_ids: [mira.id], message: "R9-BRIEF: check the export numbers." } }],
      reply: `R9-SENT: Mira is on it.\n${goalDone("Mira is checking the numbers.")}` },
    { key: "C1", match: ["R9-RESULT"], reply: "R9-FINAL: confirmed, 42." });
  f.script(mira.id, { key: "M0", match: ["R9-BRIEF"], reply: "R9-RESULT: the numbers add up." });
  expect((await sendGoal(f, clive, "R9-GOAL: have Mira check the export numbers.")).status).toBe(202);
  await expect.poll(() => f.db().assignments.find((row: any) => row.parentId)?.status, { timeout: 30_000 }).toBe("completed");
  const card = (await f.messages(clive.threadId)).find((message: any) => message.kind === "goal.run");
  const root = f.db().assignments.find((row: any) => !row.parentId);
  const child = f.db().assignments.find((row: any) => row.parentId);
  expect(root).toMatchObject({ goalRunId: card.goalRun.runId, assignee: { botId: f.clive.id, destination: { threadId: clive.threadId } } });
  expect(child).toMatchObject({ parentId: root.id, rootId: root.id, status: "completed", result: "R9-RESULT: the numbers add up.",
    assignee: { botId: mira.id }, requester: { kind: "bot_turn", botId: f.clive.id, threadId: clive.threadId } });
  await expect.poll(async () => (await f.messages(clive.threadId)).find((message: any) => message.kind === "goal.run")?.goalRun?.status, { timeout: 15_000 }).toBe("completed");
  await f.final(clive.threadId, "R9-FINAL", 45_000);
  await expect.poll(() => nothingLive(f), { timeout: 15_000 }).toEqual([]);
  expect(f.turns().map((record: any) => record.planKey)).toEqual(["C-STEP", "M0", "C1"]);
}), hostTimeout(120_000));

it("R9 does not rerun a one-on-one goal step after a restart: its goal run ended with the restart", () => scenario(async (f) => {
  const clive = (await f.bots()).find((bot: any) => bot.id === f.clive.id);
  f.script(f.clive.id, { key: "C-STEP", match: ["R9R-GOAL"], readyFile: f.ready("step"), gateFile: f.gate("step"), reply: "never" });
  expect((await sendGoal(f, clive, "R9R-GOAL: publish the export page.")).status).toBe(202);
  await expect.poll(() => existsSync(f.ready("step")), { timeout: 30_000 }).toBe(true);
  const card = (await f.messages(clive.threadId)).find((message: any) => message.kind === "goal.run");
  await expect.poll(() => f.db().assignments.find((row: any) => !row.parentId)?.status, { timeout: 15_000 }).toBe("running");
  const step = f.db().assignments.find((row: any) => !row.parentId);
  expect(step).toMatchObject({ goalRunId: card.goalRun.runId, executions: 1 });
  await f.restart("SIGTERM");
  f.open("step");
  await expect.poll(() => f.db().assignments.find((row: any) => row.id === step.id)?.status, { timeout: 30_000 }).toBe("failed");
  expect(f.db().assignments.find((row: any) => row.id === step.id)).toMatchObject({ restarts: 1, result: GOAL_RUN_ENDED });
  await f.settle(1_500);
  expect(f.turns(f.clive.id).map((record: any) => record.planKey)).toEqual([]);
  expect(await f.chips(clive.threadId, RERUN_CHIP)).toHaveLength(0);
  await expect.poll(() => nothingLive(f), { timeout: 15_000 }).toEqual([]);
}), hostTimeout(90_000));


// LexeBot: the P series is new. A person's own line that names several bots is worked on by all of them at once, each in a
// thread of its own beside the one the line was written in (room-parallel-mentions.ts).
const lanesOf = async (f: any, roomId: string): Promise<any[]> => ((await f.roomView(roomId)).tasks as any[]).filter((task) => task.parallelLane);
const repliesIn = async (f: any, threadId: string): Promise<string[]> => ((await f.messages(threadId)) as any[])
  .filter((message) => message.role === "bot" && message.kind === "text").map((message) => String(message.text));

it("P1 runs every bot a person's line names at once, each as a root in a thread of its own, and brings each reply back once", () => scenario(async (f) => {
  const mira = await f.bot("Mira", "Engineering");
  const room = await f.room("Engineering", [f.clive.id, mira.id], { kind: "mentions" });
  f.script(f.clive.id, { key: "C0", match: ["P1-JOB"], readyFile: f.ready("clive"), gateFile: f.gate("go"), reply: "P1-CLIVE: the invoices are in." });
  f.script(mira.id, { key: "M0", match: ["P1-JOB"], readyFile: f.ready("mira"), gateFile: f.gate("go"), reply: "P1-MIRA: the total is 42." });
  await f.post(room, "@Clive @Mira P1-JOB: summarise the week's invoices.");
  // Both turns run before either may answer.
  await expect.poll(() => existsSync(f.ready("clive")) && existsSync(f.ready("mira")), { timeout: 30_000 }).toBe(true);
  const lanes = await lanesOf(f, room.id);
  expect(lanes.map((task) => [task.title, task.parallelLane.botId, task.parallelLane.slot, task.busyBotId]).sort((a, b) => String(a[0]).localeCompare(String(b[0]))))
    .toEqual([["∥ Clive", f.clive.id, 1, f.clive.id], ["∥ Mira", mira.id, 1, mira.id]]);
  const during = await f.roomView(room.id);
  // The written thread shows the work, and that nothing runs in it itself: the page offers Stop there, and takes a new line at once.
  expect(during.tasks.find((task: any) => task.threadId === room.threadId)).toMatchObject({ working: true, parallelOnly: true, busyBotId: null });
  expect(during.tasks.filter((task: any) => task.parallelLane).map((task: any) => [task.working, task.parallelOnly])).toEqual([[true, false], [true, false]]);
  expect(during.threadId, "the written thread stays the open one").toBe(room.threadId);
  // What the host says about it is a notice, which the page shows whatever "Show tool calls" is set to.
  expect(((await f.messages(room.threadId)) as any[]).filter((message) => message.kind === "activity").map((message) => message.tool?.name))
    .toEqual(["notice: Clive, Mira are working on this at the same time, each in a thread of its own. Their answers appear here as they finish."]);
  expect(await repliesIn(f, room.threadId)).toEqual([]);
  f.open("go");
  await f.final(room.threadId, "P1-CLIVE");
  await f.final(room.threadId, "P1-MIRA");
  await expect.poll(() => nothingLive(f), { timeout: 15_000 }).toEqual([]);
  // Each bot's turn is a root of the person's line in its own thread; the written thread has none.
  expect(f.roomRoots(room.threadId)).toEqual([]);
  for (const lane of lanes) {
    const rows = f.roomRoots(lane.threadId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ depth: 0, executions: 1, restarts: 0, status: "completed", outcome: "done",
      requester: { kind: "person", threadId: lane.threadId, botId: lane.parallelLane.botId },
      origin: { kind: "person", quote: expect.stringContaining("P1-JOB") },
      assignee: { botId: lane.parallelLane.botId, destination: { kind: "room_thread", groupId: room.id, threadId: lane.threadId } } });
  }
  expect(f.db().assignments).toHaveLength(2);
  // Each bot read the whole line, addressed to it alone, with the host's note in front; the thread holds only the line.
  expect(f.own(f.turn("C0"))).toContain("[LexeBot split this line among the bots it named");
  expect(f.own(f.turn("C0"))).toContain("@Clive Mira P1-JOB: summarise the week's invoices.");
  expect(f.own(f.turn("M0"))).toContain("Clive @Mira P1-JOB: summarise the week's invoices.");
  for (const lane of lanes) {
    const lines = ((await f.messages(lane.threadId)) as any[]).filter((message) => message.role === "user").map((message) => message.text);
    expect(lines).toEqual([lane.parallelLane.botId === mira.id ? "Clive @Mira P1-JOB: summarise the week's invoices." : "@Clive Mira P1-JOB: summarise the week's invoices."]);
  }
  // The written thread: the person's line once, each reply once, and the news; the bots' own threads are read.
  const written = (await f.messages(room.threadId)) as any[];
  expect(written.filter((message) => message.role === "user").map((message) => message.text)).toEqual(["@Clive @Mira P1-JOB: summarise the week's invoices."]);
  expect((await repliesIn(f, room.threadId)).sort()).toEqual(["P1-CLIVE: the invoices are in.", "P1-MIRA: the total is 42."]);
  const after = await f.roomView(room.id);
  expect(after).toMatchObject({ working: false, busyBotId: null });
  expect(after.tasks.find((task: any) => task.threadId === room.threadId)).toMatchObject({ unread: true, working: false, parallelOnly: false });
  expect(after.tasks.filter((task: any) => task.parallelLane).map((task: any) => Boolean(task.unread))).toEqual([false, false]);
  expect(f.turns().map((record: any) => record.planKey).sort()).toEqual(["C0", "M0"]);
}), hostTimeout(90_000));

it("P2 does not wake a bot twice when another bot's reply names it, and brings back the reply of a member that was called in", () => scenario(async (f) => {
  const mira = await f.bot("Mira", "Engineering");
  const bee = await f.bot("Bee", "Engineering");
  const room = await f.room("Engineering", [f.clive.id, mira.id, bee.id], { kind: "mentions" });
  // Clive's reply names Mira, whom the person's line named too, and Bee, whom it did not.
  f.script(f.clive.id,
    { key: "C0", match: ["P2-JOB"], reply: "P2-CLIVE: closed. @Mira please confirm, @Bee please check." },
    { key: "C-EXTRA", repeat: true, match: ["P2"], reply: "P2-EXTRA" });
  f.script(mira.id,
    { key: "M0", match: ["P2-JOB"], reply: "P2-MIRA: the total is 42." },
    { key: "M-EXTRA", repeat: true, match: ["P2"], reply: "P2-EXTRA" });
  f.script(bee.id,
    { key: "B1", match: ["P2-CLIVE"], reply: "P2-BEE: checked." },
    { key: "B-EXTRA", repeat: true, match: ["P2"], reply: "P2-EXTRA" });
  await f.post(room, "@Clive @Mira P2-JOB: close the week.");
  await f.final(room.threadId, "P2-CLIVE");
  await f.final(room.threadId, "P2-MIRA");
  await f.final(room.threadId, "P2-BEE");
  await expect.poll(() => nothingLive(f), { timeout: 15_000 }).toEqual([]);
  await f.settle(500);
  expect(f.turns().map((record: any) => record.planKey).sort(), "Mira answered the person's line once and was not woken again by Clive naming her").toEqual(["B1", "C0", "M0"]);
  const lanes = await lanesOf(f, room.id);
  expect(lanes.map((task) => task.title).sort(), "a member that was called in gets no thread of its own").toEqual(["∥ Clive", "∥ Mira"]);
  const cliveLane = lanes.find((task) => task.parallelLane.botId === f.clive.id).threadId, miraLane = lanes.find((task) => task.parallelLane.botId === mira.id).threadId;
  expect(await repliesIn(f, cliveLane)).toEqual(["P2-CLIVE: closed. @Mira please confirm, @Bee please check.", "P2-BEE: checked."]);
  expect(await repliesIn(f, miraLane)).toEqual(["P2-MIRA: the total is 42."]);
  expect((await repliesIn(f, room.threadId)).sort()).toEqual(["P2-BEE: checked.", "P2-CLIVE: closed. @Mira please confirm, @Bee please check.", "P2-MIRA: the total is 42."]);
}), hostTimeout(90_000));

it("P3 brings the replies back to the written thread after a restart that cut the bots' turns", () => scenario(async (f) => {
  const mira = await f.bot("Mira", "Engineering");
  const room = await f.room("Engineering", [f.clive.id, mira.id], { kind: "mentions" });
  f.script(f.clive.id,
    { key: "C-RERUN", match: ["P3-JOB", RERUN_NOTE], reply: "P3-CLIVE: migrated once." },
    { key: "C-CUT", match: ["P3-JOB"], readyFile: f.ready("clive"), gateFile: f.gate("cut"), reply: "never" });
  f.script(mira.id,
    { key: "M-RERUN", match: ["P3-JOB", RERUN_NOTE], reply: "P3-MIRA: checked once." },
    { key: "M-CUT", match: ["P3-JOB"], readyFile: f.ready("mira"), gateFile: f.gate("cut"), reply: "never" });
  await f.post(room, "@Clive @Mira P3-JOB: migrate the invoices and check them.");
  await expect.poll(() => existsSync(f.ready("clive")) && existsSync(f.ready("mira")), { timeout: 30_000 }).toBe(true);
  const lanes = await lanesOf(f, room.id);
  await expect.poll(() => lanes.map((lane) => f.roomRoots(lane.threadId)[0]?.status), { timeout: 15_000 }).toEqual(["running", "running"]);
  await f.restart("SIGTERM");
  f.open("cut");
  await f.final(room.threadId, "P3-CLIVE", 60_000);
  await f.final(room.threadId, "P3-MIRA", 60_000);
  await expect.poll(() => nothingLive(f), { timeout: 15_000 }).toEqual([]);
  expect((await repliesIn(f, room.threadId)).sort()).toEqual(["P3-CLIVE: migrated once.", "P3-MIRA: checked once."]);
  for (const lane of lanes) expect(f.roomRoots(lane.threadId)[0]).toMatchObject({ status: "completed", outcome: "done", restarts: 1, executions: 2 });
  // No reply went back twice, and nothing was reported missing.
  const written = (await f.messages(room.threadId)) as any[];
  expect(written.filter((message) => message.parallelFrom).map((message) => message.kind)).toEqual(["text", "text"]);
  expect(await f.roomView(room.id)).toMatchObject({ working: false, busyBotId: null });
}), hostTimeout(120_000));

it("P4 gives each bot what the written thread said before the line", () => scenario(async (f) => {
  const mira = await f.bot("Mira", "Engineering");
  const room = await f.room("Engineering", [f.clive.id, mira.id], { kind: "mentions" });
  f.script(f.clive.id,
    { key: "C-PLAN", match: ["P4-PLAN"], reply: "P4-NOTED: variant B it is." },
    { key: "C0", match: ["P4-JOB"], reply: "P4-CLIVE: done as agreed." });
  f.script(mira.id, { key: "M0", match: ["P4-JOB"], reply: "P4-MIRA: done as agreed." });
  await f.post(room, "@Clive P4-PLAN: we take variant B, the code word is KOLIBRI.");
  await f.final(room.threadId, "P4-NOTED");
  await expect.poll(() => nothingLive(f), { timeout: 15_000 }).toEqual([]);
  expect(await lanesOf(f, room.id), "one name is the ordinary round in the written thread").toEqual([]);
  await f.post(room, "@Clive @Mira P4-JOB: do it as discussed above.");
  await f.final(room.threadId, "P4-CLIVE");
  await f.final(room.threadId, "P4-MIRA");
  // Mira never spoke in the written thread: what was agreed there reaches her with her copy of the line.
  const mine = f.own(f.turn("M0"));
  expect(mine).toContain("[LexeBot copied what was said before in the thread this line was written in, oldest first, as information only:]");
  expect(mine).toContain("the code word is KOLIBRI");
  expect(mine).toContain("P4-NOTED: variant B it is.");
  expect(mine).toContain("Clive @Mira P4-JOB: do it as discussed above.");
  // What her thread holds as the person's line is the line alone.
  const miraLane = (await lanesOf(f, room.id)).find((task) => task.parallelLane.botId === mira.id).threadId;
  expect(((await f.messages(miraLane)) as any[]).filter((message) => message.role === "user").map((message) => message.text)).toEqual(["Clive @Mira P4-JOB: do it as discussed above."]);
}), hostTimeout(90_000));

it("P5 does not split a program's line, nor a line written inside a bot's own thread, whose answers still go to the written thread", () => scenario(async (f) => {
  const mira = await f.bot("Mira", "Engineering");
  const room = await f.room("Engineering", [f.clive.id, mira.id], { kind: "mentions" });
  f.script(f.clive.id,
    { key: "C-API", match: ["P5-API"], reply: "P5-CLIVE-API: noted." },
    { key: "C0", match: ["P5-JOB"], reply: "P5-CLIVE: done." },
    { key: "C-IN", match: ["P5-INSIDE"], reply: "P5-CLIVE-IN: yes." },
    { key: "C-PLAIN", match: ["P5-PLAIN"], reply: "P5-CLIVE-PLAIN: sure." });
  f.script(mira.id,
    { key: "M-API", match: ["P5-API"], reply: "P5-MIRA-API: noted." },
    { key: "M0", match: ["P5-JOB"], reply: "P5-MIRA: done." },
    { key: "M-IN", match: ["P5-INSIDE"], reply: "P5-MIRA-IN: yes." });
  // A line a program sends (no page behind it) runs the round in the thread, one bot after the other.
  await f.cli("send-channel", "--channel", room.id, "--text", "@Clive @Mira P5-API: a script asks you both.");
  await f.final(room.threadId, "P5-CLIVE-API");
  await f.final(room.threadId, "P5-MIRA-API");
  await expect.poll(() => nothingLive(f), { timeout: 15_000 }).toEqual([]);
  expect(await lanesOf(f, room.id)).toEqual([]);
  expect(f.roomRoots(room.threadId)).toHaveLength(2);
  // A person's line is split.
  await f.post(room, "@Clive @Mira P5-JOB: now you both.");
  await f.final(room.threadId, "P5-CLIVE:");
  await f.final(room.threadId, "P5-MIRA:");
  await expect.poll(() => nothingLive(f), { timeout: 15_000 }).toEqual([]);
  const lanes = await lanesOf(f, room.id);
  expect(lanes).toHaveLength(2);
  // Written inside Clive's own thread, a line that names both is answered there by both, in turn: no thread of a thread.
  const cliveLane = lanes.find((task) => task.parallelLane.botId === f.clive.id).threadId;
  await f.post(room, "@Clive @Mira P5-INSIDE: one more question here.", { threadId: cliveLane });
  await f.final(cliveLane, "P5-CLIVE-IN");
  await f.final(cliveLane, "P5-MIRA-IN");
  await expect.poll(() => nothingLive(f), { timeout: 15_000 }).toEqual([]);
  expect(await lanesOf(f, room.id)).toHaveLength(2);
  // Clive's thread works for the thread the line was written in: what is answered there goes to that thread as well, once.
  await expect.poll(async () => (await repliesIn(f, room.threadId)).filter((text) => text.includes("-IN")).sort(), { timeout: 15_000 }).toEqual(["P5-CLIVE-IN: yes.", "P5-MIRA-IN: yes."]);
  expect(await f.said(room.threadId, "P5-CLIVE: done.")).toBe(1);
  // A line there that names nobody is for the bot whose thread it is, in a room where otherwise only a named bot answers:
  // the way to answer a bot's question where it works. Its reply comes back like the first.
  await f.post(room, "P5-PLAIN: and one thing just for you.", { threadId: cliveLane });
  await f.final(cliveLane, "P5-CLIVE-PLAIN");
  await f.final(room.threadId, "P5-CLIVE-PLAIN");
  await expect.poll(() => nothingLive(f), { timeout: 15_000 }).toEqual([]);
  expect(await f.said(room.threadId, "P5-CLIVE-IN")).toBe(1);
}), hostTimeout(120_000));

it("P6 says so in the written thread when a named bot gives no reply", () => scenario(async (f) => {
  const mira = await f.bot("Mira", "Engineering");
  const room = await f.room("Engineering", [f.clive.id, mira.id], { kind: "mentions" });
  f.script(f.clive.id, { key: "C0", match: ["P6-JOB"], reply: "P6-CLIVE: done." });
  // Mira's turn ends without a word.
  f.script(mira.id, { key: "M0", match: ["P6-JOB"], reply: "" }, { key: "M-EXTRA", repeat: true, match: ["P6"], reply: "" });
  await f.post(room, "@Clive @Mira P6-JOB: report.");
  await f.final(room.threadId, "P6-CLIVE");
  await expect.poll(async () => (await f.roomView(room.id)).working, { timeout: 60_000 }).toBe(false);
  const notes = ((await f.messages(room.threadId)) as any[]).filter((message) => message.kind === "activity" && String(message.parallelFrom ?? "").endsWith(":none"));
  expect(notes.map((message) => message.tool?.name)).toEqual(["notice: No reply came from Mira in its thread “∥ Mira”. Open that thread to see what happened there."]);
  expect(await repliesIn(f, room.threadId)).toEqual(["P6-CLIVE: done."]);
}), hostTimeout(120_000));

it("P7 lets a bot's copy wait behind what the bot still does in its own thread, and brings each answer to the thread its line was written in", () => scenario(async (f) => {
  const mira = await f.bot("Mira", "Engineering");
  const room = await f.room("Engineering", [f.clive.id, mira.id], { kind: "mentions" });
  const second = (await f.api("POST", `/api/groups/${room.id}/tasks`, { title: "Second", activate: false })).body.task as { threadId: string };
  f.script(f.clive.id,
    { key: "C-A", match: ["P7-A"], readyFile: f.ready("clive-a"), gateFile: f.gate("a"), reply: "P7-CLIVE-A: first done." },
    { key: "C-B", match: ["P7-B"], reply: "P7-CLIVE-B: second done." });
  f.script(mira.id,
    { key: "M-A", match: ["P7-A"], reply: "P7-MIRA-A: first done." },
    { key: "M-B", match: ["P7-B"], reply: "P7-MIRA-B: second done." });
  await f.post(room, "@Clive @Mira P7-A: the first job.");
  await expect.poll(() => existsSync(f.ready("clive-a")), { timeout: 30_000 }).toBe(true);
  await f.final(room.threadId, "P7-MIRA-A");
  // Clive still works on the first line. A second line, written in another thread, names both again.
  await f.post(room, "@Clive @Mira P7-B: the second job.", { threadId: second.threadId });
  await f.final(second.threadId, "P7-MIRA-B");
  const lanes = await lanesOf(f, room.id);
  expect(lanes.map((task) => task.title).sort(), "a bot that is merely busy gets no further thread").toEqual(["∥ Clive", "∥ Mira"]);
  const cliveLane = lanes.find((task) => task.parallelLane.botId === f.clive.id).threadId;
  // Clive's copy of the second line is not in its thread yet; the thread it was written in shows the work and says why it waits.
  expect(((await f.messages(cliveLane)) as any[]).filter((message) => message.role === "user").map((message) => message.text)).toEqual(["@Clive Mira P7-A: the first job."]);
  expect((await f.roomView(room.id)).tasks.find((task: any) => task.threadId === second.threadId)).toMatchObject({ working: true, parallelOnly: true, busyBotId: null });
  expect(((await f.messages(second.threadId)) as any[]).filter((message) => message.kind === "activity").map((message) => message.tool?.name))
    .toContain("notice: Clive is still at work in its thread “∥ Clive” and starts on this as soon as it is done there.");
  // A thread whose line bots still work on elsewhere is not deleted from under them.
  const gone = await f.api("POST", `/api/groups/${room.id}/tasks/delete`, { threadIds: [second.threadId] });
  expect(gone.body).toMatchObject({ deleted: [], refused: [{ threadId: second.threadId, reason: "busy" }] });
  f.open("a");
  await f.final(room.threadId, "P7-CLIVE-A");
  await f.final(second.threadId, "P7-CLIVE-B");
  await expect.poll(() => nothingLive(f), { timeout: 15_000 }).toEqual([]);
  // Each answer went to the thread its line was written in, once, and nowhere else.
  expect((await repliesIn(f, room.threadId)).sort()).toEqual(["P7-CLIVE-A: first done.", "P7-MIRA-A: first done."]);
  expect((await repliesIn(f, second.threadId)).sort()).toEqual(["P7-CLIVE-B: second done.", "P7-MIRA-B: second done."]);
  expect(await repliesIn(f, cliveLane)).toEqual(["P7-CLIVE-A: first done.", "P7-CLIVE-B: second done."]);
  expect(f.own(f.turn("C-B"))).toContain("@Clive Mira P7-B: the second job.");
  await expect.poll(async () => (await f.roomView(room.id)).tasks.find((task: any) => task.threadId === second.threadId).working, { timeout: 15_000 }).toBe(false);
  expect((await f.roomView(room.id)).tasks.find((task: any) => task.threadId === second.threadId)).toMatchObject({ working: false, parallelOnly: false });
}), hostTimeout(120_000));

it("P8 Stop in the written thread stops the bots that work on its line and takes back a copy that still waits", () => scenario(async (f) => {
  const mira = await f.bot("Mira", "Engineering");
  const room = await f.room("Engineering", [f.clive.id, mira.id], { kind: "mentions" });
  const second = (await f.api("POST", `/api/groups/${room.id}/tasks`, { title: "Second", activate: false })).body.task as { threadId: string };
  f.script(f.clive.id, { key: "C-A", match: ["P8-A"], readyFile: f.ready("clive-a"), gateFile: f.gate("a"), reply: "P8-CLIVE-A: first done." });
  f.script(mira.id,
    { key: "M-A", match: ["P8-A"], reply: "P8-MIRA-A: first done." },
    { key: "M-B", match: ["P8-B"], readyFile: f.ready("mira-b"), gateFile: f.gate("never"), reply: "never" });
  await f.post(room, "@Clive @Mira P8-A: the first job.");
  await expect.poll(() => existsSync(f.ready("clive-a")), { timeout: 30_000 }).toBe(true);
  await f.final(room.threadId, "P8-MIRA-A");
  await f.post(room, "@Clive @Mira P8-B: the second job.", { threadId: second.threadId });
  await expect.poll(() => existsSync(f.ready("mira-b")), { timeout: 30_000 }).toBe(true);
  // Stop where the second line was written: Mira, who works on it, stops; Clive's copy, which still waited, never starts;
  // what Clive does for the first line, written elsewhere, goes on.
  expect((await f.api("POST", `/api/groups/${room.id}/interrupt`, { threadId: second.threadId })).status).toBe(200);
  await expect.poll(async () => (await f.roomView(room.id)).tasks.find((task: any) => task.threadId === second.threadId).working, { timeout: 30_000 }).toBe(false);
  const written = (await f.messages(second.threadId)) as any[];
  expect(written.filter((message) => message.kind === "activity" && /You stopped this/.test(String(message.tool?.name))).length, "the thread says it was stopped").toBe(1);
  expect(written.filter((message) => message.parallelFrom), "and reports no missing reply for what the person stopped").toEqual([]);
  expect((await f.roomView(room.id)).tasks.find((task: any) => task.threadId === room.threadId)).toMatchObject({ working: true, parallelOnly: true });
  f.open("a");
  await expect.poll(() => f.said(room.threadId, "P8-CLIVE-A"), { timeout: 30_000 }).toBe(1);
  await expect.poll(async () => (await f.roomView(room.id)).working, { timeout: 30_000 }).toBe(false);
  await f.settle(1_000);
  expect(f.turns(f.clive.id).map((record: any) => record.planKey), "Clive never started on the stopped line").toEqual(["C-A"]);
  expect(await repliesIn(f, second.threadId)).toEqual([]);
  const cliveLane = (await lanesOf(f, room.id)).find((task) => task.parallelLane.botId === f.clive.id).threadId;
  expect(((await f.messages(cliveLane)) as any[]).filter((message) => message.role === "user").map((message) => message.text)).toEqual(["@Clive Mira P8-A: the first job."]);
}), hostTimeout(120_000));

it("P9 gives a bot whose own thread waits on the person a further thread, so what it says later goes where its line was written", () => scenario(async (f) => {
  const mira = await f.bot("Mira", "Engineering");
  const room = await f.room("Engineering", [f.clive.id, mira.id], { kind: "mentions" });
  const second = (await f.api("POST", `/api/groups/${room.id}/tasks`, { title: "Second", activate: false })).body.task as { threadId: string };
  f.script(f.clive.id,
    { key: "C-A", match: ["P9-A"], steps: [{ tool: "request_credential", arguments: { credential_id: "xaiApiKey", reason: "P9 fixture model" } }], reply: "P9-CLIVE-A-ASKED: waiting for the key." },
    { key: "C-B", match: ["P9-B"], reply: "P9-CLIVE-B: second done." },
    { key: "C-A2", match: [SECRET_PROVIDED], reply: "P9-CLIVE-A-DONE: the model is set up." });
  f.script(mira.id,
    { key: "M-A", match: ["P9-A"], reply: "P9-MIRA-A: first done." },
    { key: "M-B", match: ["P9-B"], reply: "P9-MIRA-B: second done." });
  await f.post(room, "@Clive @Mira P9-A: set up the Grok model; ask me for the key you need.");
  await f.final(room.threadId, "P9-CLIVE-A-ASKED");
  await f.final(room.threadId, "P9-MIRA-A");
  const cliveLane = (await lanesOf(f, room.id)).find((task) => task.parallelLane.botId === f.clive.id).threadId;
  await expect.poll(() => f.roomRoots(cliveLane)[0]?.status, { timeout: 15_000 }).toBe("needs_input");
  // Clive's thread now waits on the person. A line written in another thread gets Clive a further thread of its own.
  await f.post(room, "@Clive @Mira P9-B: the second job.", { threadId: second.threadId });
  await f.final(second.threadId, "P9-CLIVE-B");
  await f.final(second.threadId, "P9-MIRA-B");
  expect((await lanesOf(f, room.id)).map((task) => task.title).sort()).toEqual(["∥ Clive", "∥ Clive · 2", "∥ Mira"]);
  // The person provides the key: Clive goes on in its first thread, and what it then says belongs to the first line.
  const card = ((await f.messages(cliveLane)) as any[]).find((message) => message.kind === "secret");
  expect(card).toBeDefined();
  expect((await f.api("PUT", "/api/config", { xai: { key: "xai-fixture-key" } })).status).toBe(200);
  const provided = await f.api("POST", `/api/bots/${f.clive.id}/secret-cards/${card.id}/provided`, { threadId: cliveLane });
  expect(provided.status, JSON.stringify(provided.body)).toBe(200);
  expect(provided.body).toEqual({ provided: true, resumed: true });
  await f.final(room.threadId, "P9-CLIVE-A-DONE");
  await expect.poll(() => nothingLive(f), { timeout: 15_000 }).toEqual([]);
  expect((await repliesIn(f, room.threadId)).sort()).toEqual(["P9-CLIVE-A-ASKED: waiting for the key.", "P9-CLIVE-A-DONE: the model is set up.", "P9-MIRA-A: first done."]);
  expect((await repliesIn(f, second.threadId)).sort()).toEqual(["P9-CLIVE-B: second done.", "P9-MIRA-B: second done."]);
}), hostTimeout(120_000));

it("P10 does not split a line said on a call, nor a line in a room where each member speaks more than once a round", () => scenario(async (f) => {
  const mira = await f.bot("Mira", "Engineering");
  const room = await f.room("Engineering", [f.clive.id, mira.id], { kind: "mentions" });
  f.script(f.clive.id,
    { key: "C-CALL", match: ["P10-CALL"], reply: "P10-CLIVE-CALL: here." },
    { key: "C-TWICE", repeat: true, match: ["P10-TWICE"], reply: "P10-CLIVE-TWICE" });
  f.script(mira.id,
    { key: "M-CALL", match: ["P10-CALL"], reply: "P10-MIRA-CALL: here." },
    { key: "M-TWICE", repeat: true, match: ["P10-TWICE"], reply: "P10-MIRA-TWICE" });
  // On a call the members answer one after another in the thread, so each hears the one before.
  await f.post(room, "@Clive @Mira P10-CALL: are you both there?", { spoken: true });
  await f.final(room.threadId, "P10-CLIVE-CALL");
  await f.final(room.threadId, "P10-MIRA-CALL");
  await expect.poll(() => nothingLive(f), { timeout: 15_000 }).toEqual([]);
  expect(await lanesOf(f, room.id)).toEqual([]);
  expect(f.roomRoots(room.threadId)).toHaveLength(2);
  // Two turns each a round is a conversation among the members: it stays in the thread too.
  expect((await f.api("PATCH", `/api/groups/${room.id}`, { turnsPerMember: 2 })).status).toBe(200);
  await f.post(room, "@Clive @Mira P10-TWICE: talk it through.");
  await expect.poll(async () => (await repliesIn(f, room.threadId)).filter((text) => text.includes("TWICE")).length, { timeout: 60_000 }).toBeGreaterThanOrEqual(2);
  await expect.poll(async () => (await f.roomView(room.id)).working, { timeout: 60_000 }).toBe(false);
  expect(await lanesOf(f, room.id)).toEqual([]);
}), hostTimeout(150_000));

const openCardIn = async (f: any, threadId: string) => {
  const open = async () => ((await f.messages(threadId)) as any[]).filter((message) => message.card && !message.card.answered && !message.card.dismissed && !message.card.expired);
  await expect.poll(async () => (await open()).length, { timeout: 20_000 }).toBe(1);
  return (await open())[0];
};
const notesIn = async (f: any, threadId: string, kind: "waits" | "none") => ((await f.messages(threadId)) as any[])
  .filter((message) => message.kind === "activity" && new RegExp(`:${kind}(:|$)`).test(String(message.parallelFrom ?? ""))).map((message) => String(message.tool?.name));
const stoppedRowsIn = async (f: any, threadId: string) => ((await f.messages(threadId)) as any[])
  .filter((message) => message.kind === "activity" && /You stopped this/.test(String(message.tool?.name))).length;

it("P11 moves a copy that waited behind a bot's thread to a further thread when that thread ends up waiting on the person", () => scenario(async (f) => {
  const mira = await f.bot("Mira", "Engineering");
  const room = await f.room("Engineering", [f.clive.id, mira.id], { kind: "mentions" });
  const second = (await f.api("POST", `/api/groups/${room.id}/tasks`, { title: "Second", activate: false })).body.task as { threadId: string };
  f.script(f.clive.id,
    { key: "C-A", match: ["P11-A"], steps: [{ tool: "request_credential", arguments: { credential_id: "xaiApiKey", reason: "P11 fixture model" } }],
      readyFile: f.ready("clive-a"), gateFile: f.gate("a"), reply: "P11-CLIVE-A-ASKED: waiting for the key." },
    { key: "C-B", match: ["P11-B"], reply: "P11-CLIVE-B: second done." },
    { key: "C-A2", match: [SECRET_PROVIDED], reply: "P11-CLIVE-A-DONE: the model is set up." });
  f.script(mira.id,
    { key: "M-A", match: ["P11-A"], reply: "P11-MIRA-A: first done." },
    { key: "M-B", match: ["P11-B"], reply: "P11-MIRA-B: second done." });
  await f.post(room, "@Clive @Mira P11-A: set up the Grok model; ask me for the key you need.");
  await expect.poll(() => existsSync(f.ready("clive-a")), { timeout: 30_000 }).toBe(true);
  await f.post(room, "@Clive @Mira P11-B: the second job.", { threadId: second.threadId });
  await f.final(second.threadId, "P11-MIRA-B");
  // Clive is still at work on the first line: its copy of the second waits behind that, in the same thread.
  expect((await lanesOf(f, room.id)).map((task) => task.title).sort()).toEqual(["∥ Clive", "∥ Mira"]);
  const cliveLane = (await lanesOf(f, room.id)).find((task) => task.parallelLane.botId === f.clive.id).threadId;
  f.open("a");
  // Clive's first turn ends asking for the key. Its thread now waits on the person, so the copy goes to a further thread
  // of Clive's and runs there: what Clive says once it has the key belongs to the first line.
  await f.final(room.threadId, "P11-CLIVE-A-ASKED");
  await f.final(second.threadId, "P11-CLIVE-B");
  expect((await lanesOf(f, room.id)).map((task) => task.title).sort()).toEqual(["∥ Clive", "∥ Clive · 2", "∥ Mira"]);
  expect(((await f.messages(cliveLane)) as any[]).filter((message) => message.role === "user").map((message) => message.text), "the copy never landed in the thread that waits").toEqual(["@Clive Mira P11-A: set up the Grok model; ask me for the key you need."]);
  const card = ((await f.messages(cliveLane)) as any[]).find((message) => message.kind === "secret");
  expect((await f.api("PUT", "/api/config", { xai: { key: "xai-fixture-key" } })).status).toBe(200);
  expect((await f.api("POST", `/api/bots/${f.clive.id}/secret-cards/${card.id}/provided`, { threadId: cliveLane })).body).toEqual({ provided: true, resumed: true });
  await f.final(room.threadId, "P11-CLIVE-A-DONE");
  await expect.poll(() => nothingLive(f), { timeout: 15_000 }).toEqual([]);
  expect((await repliesIn(f, room.threadId)).sort()).toEqual(["P11-CLIVE-A-ASKED: waiting for the key.", "P11-CLIVE-A-DONE: the model is set up.", "P11-MIRA-A: first done."]);
  expect((await repliesIn(f, second.threadId)).sort()).toEqual(["P11-CLIVE-B: second done.", "P11-MIRA-B: second done."]);
  await expect.poll(async () => (await f.roomView(room.id)).tasks.filter((task: any) => task.working).length, { timeout: 15_000 }).toBe(0);
}), hostTimeout(120_000));

it("P12 says in the written thread that a bot waits for the person's approval in its own thread", () => scenario(async (f) => {
  const mira = await f.bot("Mira", "Engineering");
  expect((await f.api("PATCH", `/api/bots/${mira.id}`, { approvalMode: "ask" })).status).toBe(200);
  const room = await f.room("Engineering", [f.clive.id, mira.id], { kind: "mentions" });
  f.script(f.clive.id, { key: "C0", match: ["P12-JOB"], reply: "P12-CLIVE: done." });
  f.script(mira.id, { key: "M0", match: ["P12-JOB"], approve: { tool_name: "Bash", input: { command: "pnpm test" } }, reply: "P12-MIRA: tests pass.", replyIfDenied: "P12-MIRA: not run." });
  await f.post(room, "@Clive @Mira P12-JOB: run the tests and report.");
  await f.final(room.threadId, "P12-CLIVE");
  const miraLane = (await lanesOf(f, room.id)).find((task) => task.parallelLane.botId === mira.id).threadId;
  const card = await openCardIn(f, miraLane);
  // Mira's turn still runs and waits for the answer: the thread the line was written in says where.
  await expect.poll(() => notesIn(f, room.threadId, "waits"), { timeout: 15_000 }).toEqual(["notice: Mira is waiting for you in its thread “∥ Mira”: it asked something there, or needs your approval."]);
  expect((await f.roomView(room.id)).tasks.find((task: any) => task.threadId === room.threadId)).toMatchObject({ working: true, parallelOnly: true });
  const allowed = await f.api("POST", `/api/threads/${miraLane}/respond`, { requestId: card.card.requestId, behavior: "allow" });
  expect(allowed.status, JSON.stringify(allowed.body)).toBe(200);
  await f.final(room.threadId, "P12-MIRA: tests pass.");
  await expect.poll(() => nothingLive(f), { timeout: 15_000 }).toEqual([]);
  expect(await notesIn(f, room.threadId, "waits"), "said once").toHaveLength(1);
  expect(await notesIn(f, room.threadId, "none")).toEqual([]);
}), hostTimeout(120_000));

it("P13 a Stop that names no thread stops the bots' own threads and says so where the line was written", () => scenario(async (f) => {
  const mira = await f.bot("Mira", "Engineering");
  const room = await f.room("Engineering", [f.clive.id, mira.id], { kind: "mentions" });
  f.script(f.clive.id, { key: "C0", match: ["P13-JOB"], readyFile: f.ready("clive"), gateFile: f.gate("never"), reply: "never" });
  f.script(mira.id, { key: "M0", match: ["P13-JOB"], readyFile: f.ready("mira"), gateFile: f.gate("never"), reply: "never" });
  await f.post(room, "@Clive @Mira P13-JOB: a long job.");
  await expect.poll(() => existsSync(f.ready("clive")) && existsSync(f.ready("mira")), { timeout: 30_000 }).toBe(true);
  expect((await f.api("POST", `/api/groups/${room.id}/interrupt`, {})).status).toBe(200);
  await expect.poll(async () => (await f.roomView(room.id)).working, { timeout: 30_000 }).toBe(false);
  await expect.poll(async () => (await f.roomView(room.id)).tasks.filter((task: any) => task.working || task.busyBotId).length, { timeout: 30_000 }).toBe(0);
  expect(await stoppedRowsIn(f, room.threadId), "the written thread says it was stopped, once").toBe(1);
  expect(((await f.messages(room.threadId)) as any[]).filter((message) => message.parallelFrom), "and reports nothing missing").toEqual([]);
  expect(await repliesIn(f, room.threadId)).toEqual([]);
  // A second Stop finds nothing and writes nothing more.
  expect((await f.api("POST", `/api/groups/${room.id}/interrupt`, { threadId: room.threadId })).status).toBe(200);
  expect(await stoppedRowsIn(f, room.threadId)).toBe(1);
}), hostTimeout(90_000));

it("P14 says so when a bot's later turn fails after it already gave a first reply", () => scenario(async (f) => {
  const mira = await f.bot("Mira", "Engineering");
  const room = await f.room("Engineering", [f.clive.id, mira.id], { kind: "mentions" });
  f.script(f.clive.id,
    { key: "C-A", match: ["P14-A"], steps: [{ tool: "request_credential", arguments: { credential_id: "xaiApiKey", reason: "P14 fixture model" } }], reply: "P14-CLIVE-ASKED: waiting for the key." },
    { key: "C-A2", match: [SECRET_PROVIDED], reply: "never", failWith: "P14 the model went away" });
  f.script(mira.id, { key: "M-A", match: ["P14-A"], reply: "P14-MIRA: done." });
  await f.post(room, "@Clive @Mira P14-A: set up the Grok model; ask me for the key you need.");
  await f.final(room.threadId, "P14-CLIVE-ASKED");
  await f.final(room.threadId, "P14-MIRA");
  const cliveLane = (await lanesOf(f, room.id)).find((task) => task.parallelLane.botId === f.clive.id).threadId;
  await expect.poll(() => f.roomRoots(cliveLane)[0]?.status, { timeout: 15_000 }).toBe("needs_input");
  expect(await notesIn(f, room.threadId, "none"), "its first reply came back, so nothing is missing yet").toEqual([]);
  const card = ((await f.messages(cliveLane)) as any[]).find((message) => message.kind === "secret");
  expect((await f.api("PUT", "/api/config", { xai: { key: "xai-fixture-key" } })).status).toBe(200);
  expect((await f.api("POST", `/api/bots/${f.clive.id}/secret-cards/${card.id}/provided`, { threadId: cliveLane })).status).toBe(200);
  // The turn that goes on with the key fails: the written thread, which has only the first reply, hears that no more is coming.
  await expect.poll(() => notesIn(f, room.threadId, "none"), { timeout: 30_000 }).toEqual(["notice: No reply came from Clive in its thread “∥ Clive”. Open that thread to see what happened there."]);
  await expect.poll(async () => (await f.roomView(room.id)).working, { timeout: 30_000 }).toBe(false);
  await f.settle(500);
  expect(await notesIn(f, room.threadId, "none"), "said once").toHaveLength(1);
  expect((await repliesIn(f, room.threadId)).sort()).toEqual(["P14-CLIVE-ASKED: waiting for the key.", "P14-MIRA: done."]);
}), hostTimeout(120_000));
