// LexeBot: this file is new, not part of OpenMausBot.
// LexeBot: the agy CLI hands its model the MCP tools of all a session's servers only up to about 60,000 bytes and leaves
// out the largest past that, where they are neither listed nor callable. A bot on Gemini lost the three tools every
// connected app but Gmail is reached through (it said GitHub was not connected), coordinate_bots and trigger. Each
// server's list is now brought under its share by shortening words; no tool and no field goes.
import { describe, expect, it } from "vitest";

import type { SendTurnInput } from "./contracts.ts";
import { agentsMcp, agentsToolList } from "./drivers/agents-mcp.ts";
import { acpMcpServers, ownMcpOverHttp } from "./drivers/turn-mcp.ts";
import { fitToolList } from "./mcp-tool-schema.ts";
import { ANTIGRAVITY_LIST_BYTES, fitToolListBytes, TOOL_LIST_BYTES_ENV, TOOL_SCHEMA_PROFILE_ENV, toolListBytes, toolListByteShares, toolSchemaProfile, toolSchemaProfileFor, toolSchemaProfileFromEnv } from "./tool-schema-profile.ts";

type Tool = { name: string; description: string; inputSchema: Record<string, unknown> };
const sentence = "This sentence says what the thing is for and when to reach for it. ";
const tool = (name: string, sentences: number, fieldSentences = 2): Tool => ({
  name, description: sentence.repeat(sentences).trim(),
  inputSchema: { $schema: "http://json-schema.org/draft-07/schema#", type: "object", additionalProperties: false, required: ["items"], properties: {
    mode: { type: "string", enum: ["a", "b"], description: sentence.repeat(fieldSentences).trim() },
    items: { type: "array", minItems: 1, description: sentence.repeat(fieldSentences).trim(), items: { type: "object", required: ["slug"], properties: {
      slug: { type: "string", maxLength: 80, description: sentence.repeat(fieldSentences).trim() }, arguments: { type: "object", additionalProperties: true, description: sentence.trim() } } } },
  } },
});
/** A schema with every word taken out: what must never change. */
const shape = (node: unknown): unknown => Array.isArray(node) ? node.map(shape)
  : node && typeof node === "object" ? Object.fromEntries(Object.entries(node).filter(([key]) => key !== "description" && key !== "$schema").map(([key, value]) => [key, shape(value)])) : node;

describe("a tool list for an engine that limits all its tools together", () => {
  const tools = [tool("search", 60), tool("run", 30), tool("connect", 20), tool("small", 1, 0), ...Array.from({ length: 20 }, (_, index) => tool(`tool_${index}`, 6))];

  it("fits its share with every tool, field, type and constraint kept; only words go", () => {
    const lines: string[] = [];
    const fitted = fitToolListBytes(tools, 12_000, "Gemini (Antigravity)", (line) => lines.push(line)) as Tool[];
    expect(toolListBytes(tools)).toBeGreaterThan(30_000);
    expect(toolListBytes(fitted)).toBeLessThanOrEqual(12_000);
    expect(fitted.map((entry) => entry.name)).toEqual(tools.map((entry) => entry.name));
    expect(fitted.map((entry) => shape(entry.inputSchema))).toEqual(tools.map((entry) => shape(entry.inputSchema)));
    expect(fitted.every((entry) => entry.description.length > 0 && tools.find((given) => given.name === entry.name)!.description.startsWith(entry.description.replace(/…$/, "").slice(0, 40)))).toBe(true);
    expect(lines).toEqual([expect.stringMatching(/^shortened the descriptions of \d+ of 24 tools \(\d+ to \d+ bytes\) to fit Gemini \(Antigravity\)'s limit for all tools together$/)]);
  });

  it("uses the room it has: the tools' own descriptions are as long as still fits", () => {
    const fitted = fitToolListBytes(tools, 12_000, "Gemini (Antigravity)") as Tool[];
    expect(12_000 - toolListBytes(fitted)).toBeLessThan(400);
    const roomy = fitToolListBytes(tools, 25_000, "Gemini (Antigravity)") as Tool[];
    expect(Math.max(...roomy.map((entry) => entry.description.length))).toBeGreaterThan(Math.max(...fitted.map((entry) => entry.description.length)));
  });

  it("leaves a list that fits alone, tool for tool", () => {
    const fitted = fitToolListBytes(tools, 1_000_000, "Gemini (Antigravity)");
    expect(fitted).toEqual(tools);
    expect(fitted.every((entry, index) => entry === tools[index])).toBe(true);
    const plain = { name: "plain", description: "Short.", inputSchema: { type: "object", properties: { a: { type: "string" } } } };
    const mostlyFine = fitToolListBytes([...tools, plain], toolListBytes(tools) - 500, "Gemini (Antigravity)");
    expect(mostlyFine.at(-1)).toBe(plain);
  });

  it("says so when even the fewest words do not fit, and still returns every tool", () => {
    const lines: string[] = [];
    const fitted = fitToolListBytes(tools, 500, "Gemini (Antigravity)", (line) => lines.push(line));
    expect(fitted).toHaveLength(tools.length);
    expect(lines[0]).toMatch(/over this server's 500-byte share .* it may leave some out/);
  });

  it("is what a server's proxy does under the profile with a share, and only then", () => {
    const profile = toolSchemaProfileFromEnv({ [TOOL_SCHEMA_PROFILE_ENV]: "antigravity", [TOOL_LIST_BYTES_ENV]: "12000" })!;
    expect(profile.listBytes).toBe(12_000);
    expect(toolListBytes(fitToolList(tools, profile))).toBeLessThanOrEqual(12_000);
    expect(fitToolList(tools, toolSchemaProfile("antigravity")!)).toEqual(tools);
    expect(toolSchemaProfileFromEnv({ [TOOL_SCHEMA_PROFILE_ENV]: "moonshot", [TOOL_LIST_BYTES_ENV]: "x" })!.listBytes).toBeUndefined();
  });
});

describe("each server's share of what the engine hands on", () => {
  it("is set for Gemini through agy alone", () => {
    expect(toolSchemaProfileFor({ engine: "antigravityAgent" })?.id).toBe("antigravity");
    expect(toolListByteShares("moonshot", ["agents", "browser"])).toBeUndefined();
    expect(toolListByteShares(undefined, ["agents"])).toBeUndefined();
  });

  it("adds up to the budget, the agents server taking what the others leave", () => {
    const shares = toolListByteShares("antigravity", ["agents", "composio", "browser", "data"])!;
    expect([...shares.values()].reduce((total, share) => total + share, 0)).toBe(ANTIGRAVITY_LIST_BYTES);
    expect(shares.get("agents")).toBe(ANTIGRAVITY_LIST_BYTES - 8_000 - 11_000 - 4_200);
    expect(toolListByteShares("antigravity", ["agents"])!.get("agents")).toBe(ANTIGRAVITY_LIST_BYTES);
  });

  it("shrinks every other share alike when the person added many servers, and never the agents server below its least", () => {
    const names = ["agents", "composio", "browser", "data", "computer", ...Array.from({ length: 12 }, (_, index) => `own_${index}`)];
    const shares = toolListByteShares("antigravity", names)!;
    expect([...shares.values()].reduce((total, share) => total + share, 0)).toBeLessThanOrEqual(ANTIGRAVITY_LIST_BYTES);
    expect(shares.get("agents")).toBeGreaterThanOrEqual(20_000);
    expect(shares.get("own_0")).toBeLessThan(3_000);
    expect(shares.get("own_0")).toBe(shares.get("own_11"));
  });
});

describe("a turn on Gemini through agy", () => {
  const HARNESS = "http://127.0.0.1:8799";
  const turn = { threadId: "t1", text: "x", integrations: {
    agents: { command: "node", args: ["/app/dist-server/drivers/agents-proxy.js"], env: { OMB_HARNESS_URL: HARNESS, OMB_COMMS_TOKEN: "agents-capability", OMB_BOT_ID: "b", OMB_THREAD_ID: "t1" } },
    composio: { command: "node", args: ["/app/dist-server/connector-proxy.js"], env: {} },
    browser: { command: "node", args: ["/app/dist-server/harness-mcp-proxy.js", "browser"], env: { OMB_HARNESS_URL: HARNESS, OMB_MCP_TOKEN_BROWSER: "browser-capability" } },
    data: { command: "node", args: ["/app/dist-server/harness-mcp-proxy.js", "data"], env: { OMB_HARNESS_URL: HARNESS, OMB_MCP_TOKEN_DATA: "data-capability" } },
  } } as unknown as SendTurnInput;
  const env = (server: ReturnType<typeof acpMcpServers>[number]) => ("command" in server ? Object.fromEntries(server.env.map(({ name, value }) => [name, value])) : {});

  it("tells each of its servers the profile and its share, and keeps them behind their proxies even where the engine takes URLs", () => {
    const servers = acpMcpServers(turn, { http: true, engine: "antigravityAgent" });
    expect(servers.every((server) => "command" in server)).toBe(true);
    expect(servers.map((server) => [server.name, env(server)[TOOL_SCHEMA_PROFILE_ENV], Number(env(server)[TOOL_LIST_BYTES_ENV])])).toEqual([
      ["agents", "antigravity", ANTIGRAVITY_LIST_BYTES - 8_000 - 11_000 - 4_200], ["composio", "antigravity", 8_000], ["browser", "antigravity", 11_000], ["data", "antigravity", 4_200],
    ]);
    const agents = servers[0]!;
    expect("command" in agents && ownMcpOverHttp({ ...agents, env: env(agents) })).toBeNull();
  });

  it("changes nothing for any other engine", () => {
    const servers = acpMcpServers(turn, { http: true, engine: "codex" });
    expect(servers.some((server) => "url" in server)).toBe(true);
    expect(servers.every((server) => env(server)[TOOL_LIST_BYTES_ENV] === undefined && env(server)[TOOL_SCHEMA_PROFILE_ENV] === undefined)).toBe(true);
  });

  it("the agents server lists every one of its tools within its share", async () => {
    const all = agentsToolList({}).listed as Tool[];
    const share = 30_000;
    expect(toolListBytes(all)).toBeGreaterThan(share);
    const answer = await agentsMcp({ [TOOL_SCHEMA_PROFILE_ENV]: "antigravity", [TOOL_LIST_BYTES_ENV]: String(share) })({ jsonrpc: "2.0", id: 1, method: "tools/list" });
    const listed = (answer!.result as { tools: Tool[] }).tools;
    expect(listed.map((entry) => entry.name)).toEqual(all.map((entry) => entry.name));
    expect(toolListBytes(listed)).toBeLessThanOrEqual(share);
    expect(listed.map((entry) => shape(entry.inputSchema))).toEqual(all.map((entry) => shape(entry.inputSchema)));
    const plain = await agentsMcp({})({ jsonrpc: "2.0", id: 1, method: "tools/list" });
    expect((plain!.result as { tools: Tool[] }).tools).toEqual(all);
  });
});
