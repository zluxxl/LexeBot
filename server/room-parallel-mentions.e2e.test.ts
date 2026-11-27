// LexeBot: this file is new, not part of OpenMausBot.
// The fake Claude CLI in `slow` mode holds every reply until the gate file exists, so "both still working" is a state the
// test controls. What a bot is told, a restart in the middle and replies that name other bots are in the scripted tests
// (the P series in room-roots.e2e.test.ts).
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { launchVerificationServer, runControlOmb } from "../scripts/control-omb.ts";
import type { WireGroup } from "../shared/wire.ts";
import { parallelLaneTitle } from "./room-parallel-mentions.ts";

type Message = { role: string; kind: string; text?: string; tool?: { name?: string; ok?: boolean }; from?: { botId: string }; parallelFrom?: string };

describe.skipIf(process.platform === "win32")("a line that names several bots of a room", () => {
  it("is worked on by all of them at once, their answers come back to the thread it was written in, and Stop there stops them all", async () => {
    const gateDir = mkdtempSync(join(tmpdir(), "omb-parallel-mentions-"));
    const gate = join(gateDir, "finish.gate");
    const fixture = await launchVerificationServer({ ...process.env, FAKE_CLAUDE_MODE: "slow", FAKE_CLAUDE_SLOW_FINISH_GATE: gate });
    const { url } = fixture.info;
    const control = (...args: string[]) => runControlOmb([...args, "--url", url]) as Promise<any>;
    // With the page's origin, as the app sends it: a line without one is a program's, and a program's line is not split.
    const api = async (method: string, path: string, body?: unknown) => {
      const response = await fetch(url + path, {
        method,
        headers: { origin: url, ...(body === undefined ? {} : { "content-type": "application/json" }) },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const result = await response.json() as any;
      expect(response.ok, `${method} ${path}: ${JSON.stringify(result)}`).toBe(true);
      return result;
    };
    const room = async (id: string) => ((await api("GET", "/api/bots?messages=0")) as { groups: WireGroup[] }).groups.find((group) => group.id === id)!;
    const messages = async (threadId: string) => (await api("GET", `/api/threads/${threadId}/messages?limit=80`)).messages as Message[];
    const lane = async (roomId: string, botName: string) => (await room(roomId)).tasks?.find((item) => item.title === parallelLaneTitle(botName));
    const lanes = async (roomId: string) => (await room(roomId)).tasks?.filter((item) => item.parallelLane) ?? [];
    const answers = async (threadId: string) => (await messages(threadId)).filter((message) => message.role === "bot" && message.kind === "text").map((message) => message.from?.botId);
    const POLL = { timeout: 30_000, interval: 100 };

    try {
      const xena = (await control("new-bot", "--name", "Xena")).bot;
      const yuri = (await control("new-bot", "--name", "Yuri")).bot;
      const zed = (await control("new-bot", "--name", "Zed")).bot;
      const trio = (await control("new-channel", "--name", "Trio room", "--members", `${xena.id},${yuri.id},${zed.id}`)).channel;
      const main = trio.activeTaskId as string;

      await api("POST", `/api/groups/${trio.id}/messages`, { text: "@Xena count the rows @Yuri tidy the list", threadId: main });

      // Both at work at the same moment, each in its own thread beside the one the line was written in.
      await expect.poll(async () => [(await lane(trio.id, "Xena"))?.busyBotId ?? null, (await lane(trio.id, "Yuri"))?.busyBotId ?? null], POLL).toEqual([xena.id, yuri.id]);
      expect((await lanes(trio.id)).map((item) => [item.title, item.parallelLane]).sort(), "each thread belongs to its bot, and a member the line did not name gets none")
        .toEqual([["∥ Xena", { botId: xena.id, slot: 1 }], ["∥ Yuri", { botId: yuri.id, slot: 1 }]]);
      expect((await room(trio.id)).tasks?.find((item) => item.threadId === main), "the written thread shows that work is going on beside it, so the page offers Stop there and still takes a new line at once")
        .toMatchObject({ working: true, parallelOnly: true, busyBotId: null });
      expect((await room(trio.id)).threadId, "the written thread stays the one that is open").toBe(main);
      const xenaLane = (await lane(trio.id, "Xena"))!.threadId, yuriLane = (await lane(trio.id, "Yuri"))!.threadId;
      const written = await messages(main);
      expect(written.filter((message) => message.role === "user").map((message) => message.text)).toEqual(["@Xena count the rows @Yuri tidy the list"]);
      expect(written.some((message) => message.kind === "activity" && (message.tool?.name ?? "").startsWith("notice: Xena, Yuri ")), "the room says who works on it, as a notice the page always shows").toBe(true);
      expect(await answers(main), "nobody answers in the written thread while they work").toEqual([]);
      // Each bot's thread holds the whole line, addressed to it alone, and nothing the person did not write.
      expect((await messages(xenaLane)).find((message) => message.role === "user")?.text).toBe("@Xena count the rows Yuri tidy the list");
      expect((await messages(yuriLane)).find((message) => message.role === "user")?.text).toBe("Xena count the rows @Yuri tidy the list");

      writeFileSync(gate, "finish");
      await expect.poll(async () => (await answers(main)).sort(), POLL).toEqual([xena.id, yuri.id].sort());
      await expect.poll(async () => (await room(trio.id)).tasks?.some((item) => item.working || item.busyBotId), POLL).toBe(false);
      // A bot may write several lines while it works; only the reply its turn ended with went back, and each thread holds its own bot alone.
      expect([...new Set(await answers(xenaLane))]).toEqual([xena.id]);
      expect([...new Set(await answers(yuriLane))]).toEqual([yuri.id]);
      const copies = (await messages(main)).filter((message) => message.role === "bot" && message.kind === "text");
      expect(copies.every((message) => typeof message.parallelFrom === "string"), "each copy names the reply it was copied from").toBe(true);
      // The news is in the thread the person wrote in; the bots' own threads, whose replies were carried over, are read.
      const after = await room(trio.id);
      expect(after.tasks?.find((item) => item.threadId === main)?.unread).toBe(true);
      expect(after.tasks?.filter((item) => item.parallelLane).map((item) => Boolean(item.unread))).toEqual([false, false]);

      // A second line goes to the same two threads, and each answer comes back once, not the first one again.
      rmSync(gate);
      await api("POST", `/api/groups/${trio.id}/messages`, { text: "@Yuri once more @Xena you too", threadId: main });
      await expect.poll(async () => [(await lane(trio.id, "Xena"))?.busyBotId ?? null, (await lane(trio.id, "Yuri"))?.busyBotId ?? null], POLL).toEqual([xena.id, yuri.id]);
      expect((await lanes(trio.id)).length).toBe(2);

      // A third line while both bots are still at work waits its turn in the same two threads: a bot does one thing at a
      // time, and its thread is where it has what it did before.
      await api("POST", `/api/groups/${trio.id}/messages`, { text: "@Xena and @Yuri a third thing", threadId: main });
      await expect.poll(async () => (await messages(main)).filter((message) => message.kind === "activity" && / is still at work in its thread /.test(message.tool?.name ?? "")).length, POLL).toBe(2);
      expect((await lanes(trio.id)).map((item) => item.title).sort(), "no further threads").toEqual(["∥ Xena", "∥ Yuri"]);
      expect((await messages(xenaLane)).filter((message) => message.role === "user").length, "the waiting copy is not in the thread yet").toBe(2);

      // Stop in the written thread stops them all: the two at work, and the two copies that waited never start.
      await api("POST", `/api/groups/${trio.id}/interrupt`, { threadId: main });
      await expect.poll(async () => (await room(trio.id)).tasks?.some((item) => item.working || item.busyBotId), POLL).toBe(false);
      expect((await answers(main)).length, "a stopped bot gives nothing back").toBe(2);
      expect((await messages(main)).filter((message) => message.kind === "activity" && message.parallelFrom).length, "and the room does not report a missing reply the person stopped themself").toBe(0);
      expect((await messages(main)).filter((message) => message.kind === "activity" && /You stopped this/.test(message.tool?.name ?? "")).length, "the written thread says it was stopped").toBe(1);
      await new Promise((resolve) => setTimeout(resolve, 1_500));
      expect((await messages(xenaLane)).filter((message) => message.role === "user").length, "the copy that waited did not start after Stop").toBe(2);
      expect((await messages(yuriLane)).filter((message) => message.role === "user").length).toBe(2);

      // After Stop the same threads take the next line, and both answers come back.
      writeFileSync(gate, "finish");
      await api("POST", `/api/groups/${trio.id}/messages`, { text: "@Xena @Yuri and now a fourth", threadId: main });
      await expect.poll(async () => (await answers(main)).length, POLL).toBe(4);
      await expect.poll(async () => (await room(trio.id)).tasks?.some((item) => item.working || item.busyBotId), POLL).toBe(false);
      expect((await lanes(trio.id)).length).toBe(2);
      rmSync(gate);

      // One name is the ordinary round in the written thread.
      writeFileSync(gate, "finish");
      await api("POST", `/api/groups/${trio.id}/messages`, { text: "@Zed just you", threadId: main });
      await expect.poll(async () => (await answers(main)).includes(zed.id), POLL).toBe(true);
      expect((await lanes(trio.id)).some((item) => item.parallelLane!.botId === zed.id)).toBe(false);
    } finally {
      if (!existsSync(gate)) writeFileSync(gate, "finish");
      await fixture.close();
      rmSync(gateDir, { recursive: true, force: true });
    }
  }, 180_000);
});
