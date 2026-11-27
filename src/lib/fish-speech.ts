// Take turns and dictation where the Mac's speech helper does not exist: the page records the mic, trims silence, and
// the harness sends each clip to Fish Audio. It speaks the same five-method contract as window.ogb's speech bridge.
import { api, ApiError } from "@/state/api";
import { t } from "./i18n";
import { openMicrophone } from "./microphone";

/** `maxMs`: the longest one manual recording runs before it is heard; call turns keep their own cap. */
type StartOptions = { endpointMs?: number; maxMs?: number };
export type SpeechBridge = Required<
  Pick<NonNullable<Window["ogb"]>, "speechStop" | "speechFinish" | "onSpeechTranscript" | "onSpeechEnd">
> & { speechStart(options?: StartOptions): Promise<void> };
type Line = Parameters<Parameters<SpeechBridge["onSpeechTranscript"]>[0]>[0];
type End = Parameters<Parameters<SpeechBridge["onSpeechEnd"]>[0]>[0];

export const SAMPLE_RATE = 16_000;
const FRAME_SAMPLES = 1024;
const FRAME_MS = (FRAME_SAMPLES / SAMPLE_RATE) * 1000;
const SPEECH_RMS = 0.015;
const SPEECH_FRAMES = 3;
const LEAD_MS = 400;
const TAIL_MS = 400;
const CALL_TURN_MAX_MS = 60_000;
const MANUAL_MAX_MS = 5 * 60_000;
const UPLOAD_TIMEOUT_MS = 70_000;

export function rms(frame: Float32Array): number {
  let sum = 0;
  for (const sample of frame) sum += sample * sample;
  return Math.sqrt(sum / (frame.length || 1));
}

export type Heard = "waiting" | "speaking" | "done";

/** `endpointMs` set: quiet that long after speech ends the turn. Unset: only the cap ends it. */
export function createEndpointer(endpointMs: number | undefined, frameMs = FRAME_MS, manualMaxMs = MANUAL_MAX_MS) {
  const cap = endpointMs === undefined ? manualMaxMs : CALL_TURN_MAX_MS;
  let loud = 0;
  let quiet = 0;
  let elapsed = 0;
  let spoke = false;
  return (level: number): Heard => {
    elapsed += frameMs;
    if (level > SPEECH_RMS) {
      loud += 1;
      quiet = 0;
      if (loud >= SPEECH_FRAMES) spoke = true;
    } else {
      loud = 0;
      if (spoke) quiet += frameMs;
    }
    if (elapsed >= cap || (endpointMs !== undefined && spoke && quiet >= endpointMs)) return "done";
    return spoke ? "speaking" : "waiting";
  };
}

/** Keeps the last LEAD_MS before speech starts and, once it does, everything up to a short tail after the last loud frame. */
export function createClip(frameMs = FRAME_MS) {
  const lead = Math.ceil(LEAD_MS / frameMs) + SPEECH_FRAMES;
  const tail = Math.ceil(TAIL_MS / frameMs);
  let frames: Float32Array[] = [];
  let spoke = false;
  let lastLoud = -1;
  return {
    push(frame: Float32Array, level: number, heard: Heard) {
      frames.push(frame);
      if (!spoke && heard === "waiting" && frames.length > lead) frames = frames.slice(-lead);
      if (heard !== "waiting") spoke = true;
      if (level > SPEECH_RMS) lastLoud = frames.length - 1;
    },
    get spoke() {
      return spoke;
    },
    frames: () => (spoke ? frames.slice(0, lastLoud + 1 + tail) : []),
  };
}

export function encodeWav(frames: Float32Array[], rate = SAMPLE_RATE): Uint8Array<ArrayBuffer> {
  const samples = frames.reduce((n, frame) => n + frame.length, 0);
  const out = new DataView(new ArrayBuffer(44 + samples * 2));
  const text = (at: number, value: string) => [...value].forEach((c, i) => out.setUint8(at + i, c.charCodeAt(0)));
  text(0, "RIFF");
  out.setUint32(4, 36 + samples * 2, true);
  text(8, "WAVEfmt ");
  out.setUint32(16, 16, true);
  out.setUint16(20, 1, true);
  out.setUint16(22, 1, true);
  out.setUint32(24, rate, true);
  out.setUint32(28, rate * 2, true);
  out.setUint16(32, 2, true);
  out.setUint16(34, 16, true);
  text(36, "data");
  out.setUint32(40, samples * 2, true);
  let at = 44;
  for (const frame of frames) {
    for (const sample of frame) {
      const clamped = Math.max(-1, Math.min(1, sample));
      out.setInt16(at, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
      at += 2;
    }
  }
  return new Uint8Array(out.buffer);
}

type Mic = { stream: MediaStream; context: AudioContext; source: MediaStreamAudioSourceNode; processor: ScriptProcessorNode };
type Session =
  | { phase: "idle" }
  | { phase: "opening" }
  | { phase: "listening"; mic: Mic; clip: ReturnType<typeof createClip>; live?: Live }
  | { phase: "transcribing"; abort: AbortController };

// LexeBot: changed from the original. Dictation writes while the person speaks. The recording is cut into phrases at
// short pauses; each phrase is heard once it ends, and the phrase still being spoken is heard again every
// LIVE_EVERY_MS, so its words appear and grow in the box. Calls (an endpoint set) keep hearing one clip per turn.
const LIVE_EVERY_MS = 1_100;
const PAUSE_CUT_MS = 700;
const PHRASE_MAX_MS = 20_000;

type Live = {
  /** Text per phrase: provisional from a partial upload until `finals` marks it heard in full. */
  parts: string[];
  finals: boolean[];
  phrase: number;
  clip: ReturnType<typeof createClip>;
  hear: ReturnType<typeof createEndpointer>;
  quietMs: number;
  spokenMs: number;
  sinceUploadMs: number;
  partialBusy: boolean;
  pending: Array<Promise<void>>;
  failure: End | null;
  abort: AbortController;
};

const createLive = (): Live => ({
  parts: [], finals: [], phrase: 0, clip: createClip(), hear: createEndpointer(undefined, FRAME_MS, Number.POSITIVE_INFINITY),
  quietMs: 0, spokenMs: 0, sinceUploadMs: 0, partialBusy: false, pending: [], failure: null, abort: new AbortController(),
});

const liveText = (live: Live) => live.parts.map((part) => part.trim()).filter(Boolean).join(" ");

const transcriptListeners = new Set<(line: Line) => void>();
const endListeners = new Set<(info: End) => void>();
// Every start, stop and finish bumps this, so a late mic grant or upload can never speak for the next session.
let generation = 0;
let session: Session = { phase: "idle" };

const emitTranscript = (line: Line) => Array.from(transcriptListeners).forEach((fn) => fn(line));
const emitEnd = (info: End) => Array.from(endListeners).forEach((fn) => fn(info));
const completed = (): End => ({ code: 0, reason: "completed" });

function release(mic: Mic) {
  mic.processor.onaudioprocess = null;
  mic.source.disconnect();
  mic.processor.disconnect();
  for (const track of mic.stream.getTracks()) track.stop();
  void mic.context.close().catch(() => {});
}

function teardown() {
  generation += 1;
  if (session.phase === "listening") {
    release(session.mic);
    session.live?.abort.abort();
  }
  if (session.phase === "transcribing") session.abort.abort();
  session = { phase: "idle" };
}

function micFailure(error: unknown): End {
  const name = (error as { name?: string } | null)?.name;
  if (name === "NotAllowedError") return { code: 1, reason: "microphone-blocked", message: t("call.live.micBlocked") };
  if (name === "NotFoundError") return { code: 1, reason: "microphone-missing", message: t("call.live.micMissing") };
  return { code: 1, reason: "microphone-failed" };
}

async function transcribe(frames: Float32Array[], signal: AbortSignal): Promise<string> {
  const { text } = await api<{ text?: string }>("/api/tts/transcribe", {
    method: "POST",
    body: encodeWav(frames),
    headers: { "content-type": "audio/wav" },
    signal,
    timeoutMs: UPLOAD_TIMEOUT_MS,
  });
  return text ?? "";
}

const transcribeFailure = (error: unknown): End =>
  ({ code: 1, reason: "transcribe-failed", ...(error instanceof ApiError ? { message: error.message } : {}) });

function emitLive(gen: number, live: Live) {
  const text = liveText(live);
  if (gen === generation && text) emitTranscript({ partial: true, text });
}

/** Hears the phrase being spoken so far; one upload at a time, and never over a phrase already heard in full. */
function livePartial(gen: number, live: Live) {
  if (live.partialBusy || !live.clip.spoke) return;
  live.partialBusy = true;
  live.sinceUploadMs = 0;
  const phrase = live.phrase;
  void transcribe(live.clip.frames(), live.abort.signal).then((text) => {
    if (gen !== generation || live.finals[phrase]) return;
    live.parts[phrase] = text;
    emitLive(gen, live);
  }, () => { /* a partial only previews: the phrase's own upload decides */ }).finally(() => { live.partialBusy = false; });
}

/** Ends the phrase being spoken and hears it in full; the next phrase starts on a fresh clip. */
function liveCut(gen: number, live: Live) {
  const { clip, phrase } = live;
  Object.assign(live, { clip: createClip(), hear: createEndpointer(undefined, FRAME_MS, Number.POSITIVE_INFINITY), phrase: phrase + 1, quietMs: 0, spokenMs: 0, sinceUploadMs: 0 });
  if (!clip.spoke) return;
  live.pending.push(transcribe(clip.frames(), live.abort.signal).then((text) => {
    if (gen !== generation) return;
    live.parts[phrase] = text;
    live.finals[phrase] = true;
    emitLive(gen, live);
  }, (error: unknown) => {
    live.failure ??= transcribeFailure(error);
  }));
}

function listenLive(gen: number, live: Live, frame: Float32Array, level: number) {
  live.clip.push(frame, level, live.hear(level));
  if (!live.clip.spoke) return;
  live.spokenMs += FRAME_MS;
  live.sinceUploadMs += FRAME_MS;
  live.quietMs = level > SPEECH_RMS ? 0 : live.quietMs + FRAME_MS;
  if (live.quietMs >= PAUSE_CUT_MS || live.spokenMs >= PHRASE_MAX_MS) liveCut(gen, live);
  else if (live.sinceUploadMs >= LIVE_EVERY_MS) livePartial(gen, live);
}

/** The person stopped dictating: hear the last phrase, then hand over the whole text once every phrase is heard. */
function finishLive(gen: number, live: Live) {
  liveCut(gen, live);
  if (!live.pending.length) {
    session = { phase: "idle" };
    return emitEnd(completed());
  }
  session = { phase: "transcribing", abort: live.abort };
  void Promise.all(live.pending).then(() => {
    if (gen !== generation) return;
    session = { phase: "idle" };
    const text = liveText(live);
    if (text) emitTranscript({ partial: false, text });
    emitEnd(live.failure ?? completed());
  });
}

async function upload(gen: number, frames: Float32Array[], abort: AbortController) {
  try {
    const text = await transcribe(frames, abort.signal);
    if (gen !== generation) return;
    session = { phase: "idle" };
    // An empty final would make a call listen twice: once for it, once for the end.
    if (text?.trim()) emitTranscript({ partial: false, text });
    emitEnd(completed());
  } catch (error) {
    if (gen !== generation) return;
    session = { phase: "idle" };
    emitEnd(transcribeFailure(error));
  }
}

function finishCapture(gen: number) {
  if (gen !== generation || session.phase !== "listening") return;
  const { mic, clip, live } = session;
  release(mic);
  if (live) return finishLive(gen, live);
  if (!clip.spoke) {
    session = { phase: "idle" };
    return emitEnd(completed());
  }
  const abort = new AbortController();
  session = { phase: "transcribing", abort };
  void upload(gen, clip.frames(), abort);
}

export const fishSpeech: SpeechBridge = {
  async speechStart(options) {
    teardown();
    const gen = generation;
    session = { phase: "opening" };
    let stream: MediaStream | undefined;
    let mic: Mic;
    try {
      // LexeBot: changed from the original. The chosen microphone, never a game controller's jack by accident.
      stream = await openMicrophone({ echoCancellation: true, noiseSuppression: true, autoGainControl: true });
      const context = new AudioContext({ sampleRate: SAMPLE_RATE });
      mic = { stream, context, source: context.createMediaStreamSource(stream), processor: context.createScriptProcessor(FRAME_SAMPLES, 1, 1) };
    } catch (error) {
      stream?.getTracks().forEach((track) => track.stop());
      if (gen !== generation) return;
      session = { phase: "idle" };
      return emitEnd(micFailure(error));
    }
    if (gen !== generation) return release(mic);
    const endpointed = options?.endpointMs !== undefined;
    const hear = createEndpointer(options?.endpointMs, FRAME_MS, options?.maxMs);
    const clip = createClip();
    const live = endpointed ? undefined : createLive();
    let announced = false;
    mic.processor.onaudioprocess = (event) => {
      if (gen !== generation) return;
      const frame = new Float32Array(event.inputBuffer.getChannelData(0));
      const level = rms(frame);
      const heard = hear(level);
      if (live) {
        listenLive(gen, live, frame, level);
        if (heard === "done") finishCapture(gen);
        return;
      }
      clip.push(frame, level, heard);
      if (endpointed && !announced && heard !== "waiting") {
        announced = true;
        emitTranscript({ partial: true, text: "…" });
      }
      if (heard === "done") finishCapture(gen);
    };
    mic.source.connect(mic.processor);
    mic.processor.connect(mic.context.destination);
    void mic.context.resume().catch(() => {});
    session = { phase: "listening", mic, clip, ...(live ? { live } : {}) };
  },
  async speechStop() {
    teardown();
  },
  async speechFinish() {
    if (session.phase === "listening") return finishCapture(generation);
    if (session.phase === "opening") {
      teardown();
      emitEnd(completed());
    }
  },
  onSpeechTranscript(cb) {
    transcriptListeners.add(cb);
    return () => transcriptListeners.delete(cb);
  },
  onSpeechEnd(cb) {
    endListeners.add(cb);
    return () => endListeners.delete(cb);
  },
};
