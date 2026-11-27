// LexeBot: this file is new, not part of OpenMausBot.
// LexeBot: a server with its own speech recognition (config.tts.hearsHere) needs no key to listen.
import { describe, expect, it } from "vitest";
import type { ConfigStatus } from "@/state/store";
import { fishSpeech } from "./fish-speech";
import { fishListeningReady, listensHere, missingListenKey, pageRecords } from "./speech";

const dictation = (engine: DesktopCapabilities["dictation"]["engine"]) =>
  ({ dictation: { available: true, engine, onDevice: false } }) as DesktopCapabilities;
const hearsHere = { tts: { configured: false, ready: false, voice: "", hearsHere: true } } as unknown as ConfigStatus;

describe("a server that hears speech itself", () => {
  it("listens without any saved key, in the browser, on the phone and in the Windows app", () => {
    expect(fishListeningReady(hearsHere)).toBe(true);
    for (const engine of ["fish-audio", "windows-speech"] as const) {
      expect(listensHere(dictation(engine), hearsHere)).toBe(true);
      expect(missingListenKey(dictation(engine), hearsHere)).toBeNull();
      expect(pageRecords(dictation(engine), hearsHere)).toBe(true);
    }
    expect(fishSpeech.speechStart).toBeTypeOf("function");
  });

  it("still needs the OpenAI key on a server that cannot", () => {
    expect(fishListeningReady(null)).toBe(false);
    expect(listensHere(dictation("fish-audio"), { tts: { configured: false, ready: false, voice: "" } } as unknown as ConfigStatus)).toBe(false);
  });
});
