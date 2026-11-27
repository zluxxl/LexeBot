// LexeBot: this file is new, not part of OpenMausBot.
//
// One line of a person that @-names several bots of a room is worked on by all of them at the same time. A room thread
// has one speaker at a time, and much of the host relies on that (who a reply belongs to, the engine's session, Stop), so
// the bots do not share the thread: each named bot answers in a thread of its own beside it (a "lane", which the room
// already runs side by side with its other threads), and what it answers there is copied back into the thread the person
// wrote in.
//
// What a lane works on is written on its copy of the person's line (`parallelFor`): the thread the line was written in,
// the other bots it named, and what that thread said before. Everything else is read from there, so a restart, a turn
// the host runs again, and a reply that comes later all still know where the answer goes. A reply is copied once
// (`parallelFrom` on the copy names the reply). A lane keeps working for that thread until its next copy arrives: what
// the person writes into the lane meanwhile is answered there, and the answer is posted into that thread as well.
import type { AppConfig } from "./config.ts";
import { isPassText } from "./room-reply.ts";
import { isMentionBoundary, isMentionNameContinuation } from "../shared/mention-boundary.ts";
import { failedTurnCause } from "../shared/failed-turn.ts";
import { isClientCancellation } from "../shared/client-cancel.ts";

/** On a lane's copy of the person's line. */
export interface ParallelRequest {
  /** The thread the person wrote in. */
  threadId: string;
  /** The other bots the same line named. */
  peers: string[];
  /** What that thread said before the line, as its own bots would have read it. */
  context?: string;
}

/** What a turn operation in a lane carries while it runs: the request it answers. */
export interface ParallelRun {
  mainThreadId: string;
  /** Each of them has the line in its own lane, so a reply here that @-names one does not wake it here as well: it would
   * do its part twice. */
  peers: ReadonlySet<string>;
  /** The lane's copy of the person's line: what the lane says after it is the answer. */
  afterMessageId: string;
}

/** On unless switched off: `features.parallelMentions: false` gives back the one-after-another round. */
export function parallelMentionsEnabled(cfg: AppConfig): boolean {
  return cfg.features?.parallelMentions !== false;
}

/** A line the host writes for the person about this: shown in the thread like its other notices, whatever "Show tool
 * calls" is set to (a bare activity row is a tool step, and hidden by default). */
export const parallelNotice = (line: string): string => `notice: ${line}`;

const LANE_MARK = "∥ ";
/** A room thread's title is cut at this length when it is set (server/store.ts). */
const TITLE_MAX = 80;

/**
 * What a bot's lane is called in the room's list of threads. A lane is found by the bot's id on its record, never by
 * this title, so a renamed bot keeps its lane and the title follows the name.
 * `sharedNameId`: the bot's id when another member of the room has the same name, to tell their lanes apart by eye.
 * `slot`: 1 for the first lane; 2, 3, … for the further ones a bot gets while its others are busy.
 */
export function parallelLaneTitle(botName: string, options: { sharedNameId?: string; slot?: number } = {}): string {
  const tail = `${options.sharedNameId ? ` · ${options.sharedNameId.slice(0, 6)}` : ""}${options.slot && options.slot > 1 ? ` · ${options.slot}` : ""}`;
  return `${LANE_MARK}${botName.trim().slice(0, TITLE_MAX - LANE_MARK.length - tail.length)}${tail}`;
}

/** How many lanes one bot may have in a room: more than one only for another folder, or while one waits on someone. */
export const PARALLEL_LANE_SLOTS = 4;

export interface LaneThread { threadId: string; pinnedCwd?: string | null; parallelLane?: { botId: string; slot: number } }

/**
 * The lane a bot's copy of a line goes to: its first lane that works in the folder of the thread the line was written in
 * (a lane that has not worked yet takes that folder) and does not wait on someone. A lane that is at work is still that
 * lane: a bot does one thing at a time, so its copy waits its turn there, where the bot has what it did before. A lane
 * that waits (on the person's answer, on a teammate) is left to its request, whose answer would otherwise go to the
 * newer one: `slot` then, when one more lane may be made. With every lane taken, the first that fits; neither a lane
 * nor a slot when the bot has all its lanes and none works in that folder.
 */
export function chooseParallelLane<T extends LaneThread>(threads: readonly T[], botId: string, cwd: string | null, waits: (threadId: string) => boolean): { lane?: T; slot?: number } {
  const own = threads.filter((thread) => thread.parallelLane?.botId === botId).sort((a, b) => a.parallelLane!.slot - b.parallelLane!.slot);
  const fits = own.filter((thread) => thread.pinnedCwd === undefined || thread.pinnedCwd === cwd);
  const lane = fits.find((thread) => !waits(thread.threadId));
  if (lane) return { lane };
  if (own.length < PARALLEL_LANE_SLOTS) {
    const taken = new Set(own.map((thread) => thread.parallelLane!.slot));
    let slot = 1;
    while (taken.has(slot)) slot++;
    return { slot };
  }
  return fits[0] ? { lane: fits[0] } : {};
}

/** Each @name of `names` in the line, exactly as the room reads its @names (shared/room-mentions.ts): at the start, after
 * a space or an opening mark, the longest name that fits, and not the beginning of a longer word. */
function taggedNames(text: string, names: readonly string[]): Array<{ at: number; name: string }> {
  const longestFirst = [...names].sort((a, b) => b.length - a.length);
  const found: Array<{ at: number; name: string }> = [];
  for (let at = text.indexOf("@"); at !== -1; at = text.indexOf("@", at + 1)) {
    if (!isMentionBoundary(text, at)) continue;
    const name = longestFirst.find((candidate) => text.slice(at + 1, at + 1 + candidate.length).toLowerCase() === candidate.toLowerCase()
      && !isMentionNameContinuation(text.slice(at + 1 + candidate.length)));
    if (name) found.push({ at, name });
  }
  return found;
}

/**
 * The person's line as one bot's lane holds it: the whole line, so the bot sees what the others were asked, with every
 * other @name (and @everyone) written without its @, so that only this bot is addressed there. A line that does not
 * @-name the bot itself (it came in through @everyone) gets its name in front.
 */
export function parallelLaneText(text: string, bot: { name: string }, named: ReadonlyArray<{ name: string }>): string {
  const names = [...new Set([bot.name, ...named.map((other) => other.name), "everyone"])].filter((name) => name.trim());
  let line = "";
  let from = 0;
  let namesBot = false;
  for (const { at, name } of taggedNames(text, names)) {
    if (name.toLowerCase() === bot.name.toLowerCase()) { namesBot = true; continue; }
    line += text.slice(from, at);
    from = at + 1;
  }
  line += text.slice(from);
  return namesBot ? line : `@${bot.name} ${line}`;
}

/** Told to each bot in front of its copy of the line. English, like the other notes the host writes for a model. */
export const PARALLEL_NOTE = "LexeBot split this line among the bots it named: each of them works on it at the same time in a thread of its own and does not read this thread, so naming one of them here does not reach it. Do only the part meant for you. Your final reply here is posted back to the thread the line was written in.";

/** How much of the written thread a lane's copy of the line carries along. */
const CONTEXT_LINES = 24;
const CONTEXT_CHARS = 8000;

/**
 * What the written thread said before the line, for a lane to read: its newest lines that fit, oldest first. `lines` are
 * that thread's lines as one of its own bots would read them. `reply`: the earlier message the line answers, if any.
 */
export function parallelContext(lines: readonly string[], reply?: string): string {
  const kept: string[] = [];
  let size = 0;
  for (const line of lines.slice(-CONTEXT_LINES).reverse()) {
    if (size + line.length > CONTEXT_CHARS && kept.length) break;
    kept.unshift(line.length > CONTEXT_CHARS ? `${line.slice(0, CONTEXT_CHARS - 1)}…` : line);
    size += line.length;
  }
  if (reply?.trim()) kept.push(`(The line answers this earlier message: ${reply.trim()})`);
  return kept.join("\n");
}

/**
 * The host's notes in front of a lane's copy of the line, as the lane's bot reads them. What the other thread said is
 * JSON-encoded, like every body the host passes on as information: it cannot start a line of its own that reads like
 * someone speaking here.
 */
export function parallelLaneNote(request: Pick<ParallelRequest, "context">): string {
  const earlier = request.context?.trim()
    ? `[LexeBot copied what was said before in the thread this line was written in, oldest first, as information only:]\n${JSON.stringify(request.context)}\n`
    : "";
  return `${earlier}[${PARALLEL_NOTE}]`;
}

export interface LaneMessage {
  id: string;
  role: string;
  kind: string;
  text?: string;
  /** Person-role lines that are no request of their own: words sent into a turn that runs, what a teammate or the host put there. */
  steered?: boolean;
  aside?: boolean;
  automated?: boolean;
  peerAsk?: unknown;
  from?: { botId: string; name?: string; color?: string };
  /** An activity row: what the host or a tool wrote, a failed turn's cause among them. */
  tool?: { name?: string };
  /** The last written line of a member's turn: its reply, as opposed to what it wrote while it worked. */
  turnTerminal?: boolean;
  /** False on the last line of a turn that failed or was cut. */
  turnSucceeded?: boolean;
  attachments?: unknown[];
  parallelFor?: ParallelRequest;
}

/**
 * The request a lane works on: its newest copy of a line that named several bots. The lane works for the thread that
 * line was written in until a newer copy arrives: what the person then writes into the lane themself (an answer to the
 * bot's question, a follow-up) is part of that work, and what the bot replies goes to that thread like its first reply.
 */
export function parallelRequestOf<T extends LaneMessage>(messages: readonly T[]): (T & { parallelFor: ParallelRequest }) | undefined {
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i]!;
    if (message.role === "user" && message.parallelFor) return message as T & { parallelFor: ParallelRequest };
  }
  return undefined;
}

/**
 * Whether the lane's bot is answering the copy itself, with no line of a person after it. Only then does every other bot
 * the line named have the same line in its own lane, so that naming one of them here must not wake it here as well. Words
 * sent into the turn while it runs, and lines a teammate or the host put there, are no line of a person in this sense.
 */
export function parallelRequestIsLatest(messages: readonly LaneMessage[], request: LaneMessage): boolean {
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i]!;
    if (message.role !== "user" || message.steered || message.aside || message.automated || message.peerAsk) continue;
    return message.id === request.id;
  }
  return false;
}

/** A member's reply: the line its turn ended with, said and not passed, in a turn that did not fail. */
const isReply = (message: LaneMessage) => message.turnTerminal === true && message.turnSucceeded !== false && !isPassText(message.text);

/**
 * What a lane gives back to the room for a request, in order: every reply a member's turn ended with after it, and
 * every file a member handed over (a bot's attach_file writes a line of its own, with no words and outside the turn's
 * reply). That is the lane's own bot, and any member that bot called in by name. What a bot wrote while it worked, a
 * turn that passed, and the last words of a turn that failed stay in the lane. Empty when the request's line is gone.
 */
export function parallelLaneAnswers<T extends LaneMessage>(messages: readonly T[], afterMessageId: string): T[] {
  const start = messages.findIndex((message) => message.id === afterMessageId);
  if (start < 0) return [];
  return messages.slice(start + 1).filter((message) => message.role === "bot" && message.kind === "text" && Boolean(message.from?.botId)
    && (isReply(message) || Boolean(message.attachments?.length)));
}

/** Whether the lane's own bot has replied to the request: said something, or handed a file over. */
export function parallelLaneAnswered(answers: readonly LaneMessage[], botId: string | undefined): boolean {
  return botId ? answers.some((answer) => answer.from?.botId === botId) : answers.length > 0;
}

/**
 * Where a request stands, as the last of its replies that the written thread already has ("" before the first). What the
 * written thread is told about a lane (it waits on the person, no reply came) is told once per stage: a bot that answered
 * and later asks again, or fails, is worth another line; the same state seen twice is not.
 */
export function parallelStage(answers: readonly LaneMessage[], returned: ReadonlySet<string>): string {
  return answers.findLast((answer) => returned.has(answer.id))?.id ?? "";
}

/** The mark on such a line in the written thread: the request, what is said, and the stage. */
export function parallelNoteMark(requestId: string, kind: "waits" | "none", stage: string): string {
  return `${requestId}:${kind}${stage ? `:${stage}` : ""}`;
}

/**
 * Whether a turn in the lane failed after that message (the request's line, or the reply a stage is named after): its
 * failure row, or last words marked as those of a turn that did not succeed. A turn somebody stopped is not a failure.
 */
export function parallelLaneFailedSince(messages: readonly LaneMessage[], afterMessageId: string): boolean {
  const start = messages.findIndex((message) => message.id === afterMessageId);
  if (start < 0) return false;
  return messages.slice(start + 1).some((message) => {
    if (message.role !== "bot") return false;
    if (message.kind === "text") return message.turnTerminal === true && message.turnSucceeded === false && !isClientCancellation(message.text ?? "");
    const cause = message.kind === "activity" && message.tool?.name ? failedTurnCause(message.tool.name) : null;
    return cause !== null && !isClientCancellation(cause);
  });
}
