// LexeBot: this file is new, not part of OpenMausBot.
import { describe, expect, it } from "vitest";
import type { GroupTask } from "@/state/store";
import type { RoomThreadSummary } from "../../../shared/room-threads";
import { feedThreads } from "./use-room-threads";

const task = (threadId: string, patch: Partial<GroupTask> = {}): GroupTask => ({ threadId, title: threadId, createdAt: 1, ...patch });
const summary = (threadId: string, at: number): RoomThreadSummary => ({ threadId, first: { at } } as unknown as RoomThreadSummary);

describe("the threads a room's feed shows", () => {
  it("are the person's own threads that have a first line, oldest first, without the archived ones", () => {
    const tasks = [task("b"), task("a"), task("gone", { archivedAt: 5 }), task("empty")];
    const summaries = [summary("b", 20), summary("a", 10), summary("gone", 5), { threadId: "empty" } as RoomThreadSummary];
    expect(feedThreads(tasks, summaries).map((row) => row.task.threadId)).toEqual(["a", "b"]);
  });

  // Its first line is a copy of one the feed already shows, and what the bot answers there is posted into that thread.
  it("leave out a member's own thread for a line that named several bots", () => {
    const tasks = [task("main"), task("lane", { title: "∥ Selin", parallelLane: { botId: "selin", slot: 1 } })];
    expect(feedThreads(tasks, [summary("main", 10), summary("lane", 11)]).map((row) => row.task.threadId)).toEqual(["main"]);
  });
});
