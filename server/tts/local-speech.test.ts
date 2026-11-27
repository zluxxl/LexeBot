// LexeBot: this file is new, not part of OpenMausBot.
// LexeBot: the server's own speech recognition (local-speech.ts) and the route that prefers it over OpenAI.
import { existsSync, readFileSync } from "node:fs";
import { Readable } from "node:stream";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { AppConfig } from "../config.ts";
import { createTtsRoutes } from "../routes/tts.ts";
import { createLocalSpeech, localSpeechPaths, wavSamples } from "./local-speech.ts";

function wav(samples: number[], rate = 16_000, channels = 1, extraChunk = false): Buffer {
  const extra = extraChunk ? Buffer.concat([Buffer.from("LIST"), Buffer.from([3, 0, 0, 0]), Buffer.from("abc\0")]) : Buffer.alloc(0);
  const header = Buffer.alloc(36);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + extra.length + samples.length * 2, 4);
  header.write("WAVEfmt ", 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * channels * 2, 28);
  header.writeUInt16LE(channels * 2, 32);
  header.writeUInt16LE(16, 34);
  const data = Buffer.alloc(8 + samples.length * 2);
  data.write("data", 0);
  data.writeUInt32LE(samples.length * 2, 4);
  samples.forEach((sample, i) => data.writeInt16LE(sample, 8 + i * 2));
  return Buffer.concat([header, extra, data]);
}

const second = Array.from({ length: 16_000 }, (_, i) => Math.round(Math.sin(i / 10) * 8000));
const paths = () => ({ library: "lib", model: "model" });

describe("wavSamples", () => {
  it("reads 16 kHz mono, also behind another chunk", () => {
    expect(Array.from(wavSamples(wav([0, 16384, -32768]))!)).toEqual([0, 0.5, -1]);
    expect(Array.from(wavSamples(wav([0, 16384], 16_000, 1, true))!)).toEqual([0, 0.5]);
  });

  it("mixes stereo down and brings another rate to 16 kHz", () => {
    expect(Array.from(wavSamples(wav([16384, 0, -16384, -16384], 16_000, 2))!)).toEqual([0.25, -0.5]);
    expect(wavSamples(wav(Array.from({ length: 48_000 }, () => 100), 48_000))!.length).toBe(16_000);
  });

  it("refuses what is not a 16-bit PCM WAV", () => {
    expect(wavSamples(Buffer.from("RIFF"))).toBeNull();
    expect(wavSamples(Buffer.alloc(100))).toBeNull();
    const float = wav([1, 2]);
    float.writeUInt16LE(3, 20);
    expect(wavSamples(float)).toBeNull();
  });
});

describe("localSpeechPaths", () => {
  it("is nothing without a speech folder, or with one that lacks the library or the model", () => {
    expect(localSpeechPaths({})).toBeNull();
    expect(localSpeechPaths({ OMB_SPEECH_DIR: "/nowhere/at/all" })).toBeNull();
  });
});

describe("local speech", () => {
  it("is not ready and refuses where there is no speech folder", async () => {
    const speech = createLocalSpeech({ paths: () => null });
    expect(speech.ready()).toBe(false);
    await expect(speech.transcribe(wav(second))).rejects.toMatchObject({ errorKey: "serverError.voice.localHearUnavailable" });
  });

  it("loads the model once, hears clips with it and trims the words", async () => {
    const heard: number[] = [];
    const load = vi.fn(async () => ({ transcribe: async (pcm: Float32Array) => { heard.push(pcm.length); return { text: " Guten Abend. " }; }, dispose() {} }));
    const speech = createLocalSpeech({ paths, load });
    expect(speech.ready()).toBe(true);
    expect(await Promise.all([speech.transcribe(wav(second)), speech.transcribe(wav(second))])).toEqual(["Guten Abend.", "Guten Abend."]);
    expect(load).toHaveBeenCalledTimes(1);
    expect(heard).toEqual([16_000, 16_000]);
    speech.close();
  });

  it("answers nothing for a clip too short to hold a word, without loading the model", async () => {
    const load = vi.fn();
    expect(await createLocalSpeech({ paths, load }).transcribe(wav([1, 2, 3]))).toBe("");
    expect(load).not.toHaveBeenCalled();
  });

  it("says a file is unreadable without asking the model", async () => {
    await expect(createLocalSpeech({ paths, load: vi.fn() }).transcribe(Buffer.from("not a wav at all, but long enough to be looked at ......")))
      .rejects.toMatchObject({ errorKey: "serverError.voice.localHearFormat" });
  });

  it("stops being ready once the library cannot start", async () => {
    const lines: string[] = [];
    const load = vi.fn(async () => { throw new Error("GLIBC_2.38 not found"); });
    const speech = createLocalSpeech({ paths, load, log: (line) => lines.push(line) });
    await expect(speech.transcribe(wav(second))).rejects.toMatchObject({ errorKey: "serverError.voice.localHearUnavailable" });
    expect(speech.ready()).toBe(false);
    await expect(speech.transcribe(wav(second))).rejects.toMatchObject({ errorKey: "serverError.voice.localHearUnavailable" });
    expect(load).toHaveBeenCalledTimes(1);
    expect(lines.join("\n")).toContain("GLIBC_2.38");
  });

  it("stays ready when one clip fails", async () => {
    let fail = true;
    const speech = createLocalSpeech({ paths, log() {}, load: async () => ({ transcribe: async () => { if (fail) throw new Error("boom"); return { text: "ok" }; }, dispose() {} }) });
    await expect(speech.transcribe(wav(second))).rejects.toMatchObject({ errorKey: "serverError.voice.localHearFailed" });
    fail = false;
    expect(speech.ready()).toBe(true);
    expect(await speech.transcribe(wav(second))).toBe("ok");
    speech.close();
  });

  it("frees the model after the quiet time and loads it again for the next clip", async () => {
    vi.useFakeTimers();
    try {
      const dispose = vi.fn();
      const load = vi.fn(async () => ({ transcribe: async () => ({ text: "a" }), dispose }));
      const speech = createLocalSpeech({ paths, load, idleMs: 1_000 });
      await speech.transcribe(wav(second));
      await vi.advanceTimersByTimeAsync(1_500);
      expect(dispose).toHaveBeenCalledTimes(1);
      await speech.transcribe(wav(second));
      expect(load).toHaveBeenCalledTimes(2);
      speech.close();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("transcribe route with the server's own hearing", () => {
  afterEach(() => vi.unstubAllGlobals());
  const upload = (bytes: Buffer) =>
    Object.assign(Readable.from([bytes]), { headers: { "content-type": "audio/wav", "content-length": String(bytes.byteLength) } }) as never;
  async function post(cfg: AppConfig, local: { ready(): boolean; transcribe(wav: Buffer, signal?: AbortSignal): Promise<string> }) {
    const answers: Array<[number, unknown]> = [];
    await createTtsRoutes({ config: () => cfg, localSpeech: local })({
      req: upload(wav(second)), res: { on() {}, off() {}, writableEnded: false } as never, url: new URL("http://x/api/tts/transcribe"), path: "/api/tts/transcribe", method: "POST",
      auth: { kind: "loopback", scopes: ["admin", "client"] },
      json: ((_res: unknown, status: number, value: unknown) => { answers.push([status, value]); }) as never, readBody: (async () => ({})) as never,
    });
    return answers;
  }
  const openAiAnswers = (text: string) => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ text }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  };

  it("hears on the server without any key and never asks OpenAI", async () => {
    const fetchMock = openAiAnswers("from openai");
    expect(await post({} as AppConfig, { ready: () => true, transcribe: async () => "hier gehört" })).toEqual([[200, { text: "hier gehört" }]]);
    expect(await post({ openai: { key: "sk-x" } } as AppConfig, { ready: () => true, transcribe: async () => "hier gehört" })).toEqual([[200, { text: "hier gehört" }]]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("falls back to OpenAI when the server's hearing fails and a key is saved", async () => {
    const fetchMock = openAiAnswers("from openai");
    const failing = { ready: () => true, transcribe: async () => { throw new Error("boom"); } };
    expect(await post({ openai: { key: "sk-x" } } as AppConfig, failing)).toEqual([[200, { text: "from openai" }]]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("says what failed when the server's hearing fails and no key is saved", async () => {
    const speech = createLocalSpeech({ paths, log() {}, load: async () => { throw new Error("no"); } });
    const answers = await post({} as AppConfig, speech);
    expect(answers[0]![0]).toBe(502);
    expect(answers[0]![1]).toMatchObject({ errorKey: "serverError.voice.localHearUnavailable" });
  });

  it("still asks for the OpenAI key where the server cannot hear", async () => {
    const answers = await post({} as AppConfig, { ready: () => false, transcribe: async () => "" });
    expect(answers[0]![0]).toBe(409);
    expect(answers[0]![1]).toMatchObject({ errorKey: "serverError.voice.openaiKeyRequired" });
  });

  it("uses OpenAI with a key where the server cannot hear", async () => {
    openAiAnswers(" from openai ");
    expect(await post({ openai: { key: "sk-x" } } as AppConfig, { ready: () => false, transcribe: async () => "" })).toEqual([[200, { text: "from openai" }]]);
  });
});

// Runs only where a real speech folder and a German clip are named, e.g. on the server's test setup:
//   OMB_SPEECH_DIR=/app/speech LEXE_SPEECH_TEST_WAV=/t/de.wav
const realClip = process.env.LEXE_SPEECH_TEST_WAV;
describe.skipIf(!realClip || !existsSync(realClip) || !localSpeechPaths())("local speech with the real model", () => {
  it("hears a German sentence", async () => {
    const speech = createLocalSpeech();
    try {
      const text = await speech.transcribe(readFileSync(realClip!));
      expect(text).toContain("Guten Abend");
      expect(text).toContain("Buchhaltung");
    } finally {
      speech.close();
    }
  }, 120_000);
});
