// LexeBot: this file is new, not part of OpenMausBot.
// LexeBot: speech is heard on this server itself when its speech folder is there (OMB_SPEECH_DIR): the open
// transcribe.cpp library and the Parakeet Ultra model, the pair T3 Code dictates with. No key, no service, nothing
// leaves the server. The folder is staged by the server image (Dockerfile, stage `speech`); a place without it keeps
// hearing through OpenAI.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { userErrorThrown } from "../user-errors.ts";

export const LOCAL_SPEECH_MODEL_FILE = "parakeet-ultra-Q8_0.gguf";
const RATE = 16_000;
/** The model leaves memory after this long without speech. */
const IDLE_MS = 10 * 60_000;
/** A clip shorter than this holds no word; the model is not asked. */
const MIN_SAMPLES = RATE / 10;

interface SpeechModel {
  transcribe(pcm: Float32Array, options?: { signal?: AbortSignal }): Promise<{ text: string }>;
  dispose(): void;
}
interface SpeechLibrary {
  TranscribeModel: { load(path: string, options?: { backend?: string }): Promise<SpeechModel> };
}

export interface LocalSpeechPaths { library: string; model: string }

/** Where the library and the model are, or null where this server has no speech folder. */
export function localSpeechPaths(env: NodeJS.ProcessEnv = process.env): LocalSpeechPaths | null {
  const dir = env.OMB_SPEECH_DIR?.trim();
  if (!dir) return null;
  const library = join(dir, "node_modules", "transcribe-cpp", "dist", "index.js");
  const model = env.OMB_SPEECH_MODEL?.trim() || join(dir, "models", LOCAL_SPEECH_MODEL_FILE);
  return existsSync(library) && existsSync(model) ? { library, model } : null;
}

/** 16 kHz mono samples from a 16-bit PCM WAV; other rates and stereo are brought to that. Null: not such a file. */
export function wavSamples(wav: Buffer): Float32Array | null {
  if (wav.length < 44 || wav.toString("latin1", 0, 4) !== "RIFF" || wav.toString("latin1", 8, 12) !== "WAVE") return null;
  let format: { channels: number; rate: number } | null = null;
  for (let at = 12; at + 8 <= wav.length;) {
    const id = wav.toString("latin1", at, at + 4);
    const size = wav.readUInt32LE(at + 4);
    const start = at + 8;
    if (id === "fmt " && start + 16 <= wav.length) {
      if (wav.readUInt16LE(start) !== 1 || wav.readUInt16LE(start + 14) !== 16) return null;
      format = { channels: wav.readUInt16LE(start + 2), rate: wav.readUInt32LE(start + 4) };
      if (format.channels < 1 || format.channels > 8 || format.rate < 4_000 || format.rate > 192_000) return null;
    } else if (id === "data") {
      if (!format) return null;
      // A recorder that streams may leave the size open; what is there is the sound.
      const bytes = Math.min(size, wav.length - start);
      const frames = Math.floor(bytes / (2 * format.channels));
      const mono = new Float32Array(frames);
      for (let i = 0; i < frames; i++) {
        let sum = 0;
        for (let c = 0; c < format.channels; c++) sum += wav.readInt16LE(start + (i * format.channels + c) * 2);
        mono[i] = sum / format.channels / 32768;
      }
      return format.rate === RATE ? mono : resample(mono, format.rate);
    }
    at = start + size + (size % 2);
  }
  return null;
}

function resample(samples: Float32Array, from: number): Float32Array {
  const out = new Float32Array(Math.floor(samples.length * RATE / from));
  const step = from / RATE;
  for (let i = 0; i < out.length; i++) {
    const at = i * step;
    const low = Math.floor(at);
    const high = Math.min(low + 1, samples.length - 1);
    out[i] = samples[low]! + (samples[high]! - samples[low]!) * (at - low);
  }
  return out;
}

export interface LocalSpeech {
  /** The speech folder is there and has not failed to start. */
  ready(): boolean;
  /** What was said in a WAV clip. */
  transcribe(wav: Buffer, signal?: AbortSignal): Promise<string>;
  /** Frees the model now (tests, shutdown). */
  close(): void;
}

export function createLocalSpeech(options: {
  paths?: () => LocalSpeechPaths | null;
  load?: (paths: LocalSpeechPaths) => Promise<SpeechModel>;
  idleMs?: number;
  log?: (line: string) => void;
} = {}): LocalSpeech {
  const paths = options.paths ?? (() => localSpeechPaths());
  const load = options.load ?? (async (found: LocalSpeechPaths) => {
    const library = await import(pathToFileURL(found.library).href) as SpeechLibrary;
    return library.TranscribeModel.load(found.model);
  });
  const log = options.log ?? ((line: string) => console.error(line));
  const idleMs = options.idleMs ?? IDLE_MS;
  let found: LocalSpeechPaths | null | undefined;
  let model: Promise<SpeechModel> | null = null;
  let broken = false;
  let inFlight = 0;
  let idle: ReturnType<typeof setTimeout> | null = null;

  const where = () => (found === undefined ? (found = paths()) : found);
  const close = () => {
    if (idle) clearTimeout(idle);
    idle = null;
    const loaded = model;
    model = null;
    void loaded?.then((m) => m.dispose(), () => {});
  };
  const rest = () => {
    if (idle) clearTimeout(idle);
    idle = setTimeout(() => { if (!inFlight) close(); }, idleMs);
    idle.unref?.();
  };

  return {
    ready: () => !broken && where() !== null,
    close,
    async transcribe(wav, signal) {
      const at = where();
      if (broken || !at) throw userErrorThrown("serverError.voice.localHearUnavailable");
      const pcm = wavSamples(wav);
      if (!pcm) throw userErrorThrown("serverError.voice.localHearFormat");
      if (pcm.length < MIN_SAMPLES) return "";
      inFlight += 1;
      if (idle) clearTimeout(idle);
      try {
        model ??= load(at).catch((error: unknown) => {
          // A library this computer cannot start will not start on the next clip either.
          broken = true;
          model = null;
          log(`local speech: could not start (${error instanceof Error ? error.message : String(error)})`);
          throw userErrorThrown("serverError.voice.localHearUnavailable");
        });
        const loaded = await model;
        signal?.throwIfAborted();
        try {
          return (await loaded.transcribe(pcm, signal ? { signal } : {})).text.trim();
        } catch (error) {
          if (signal?.aborted) throw error;
          log(`local speech: a clip failed (${error instanceof Error ? error.message : String(error)})`);
          throw userErrorThrown("serverError.voice.localHearFailed");
        }
      } finally {
        inFlight -= 1;
        if (!inFlight && model) rest();
      }
    },
  };
}

/** This server's own hearing. */
export const localSpeech = createLocalSpeech();
