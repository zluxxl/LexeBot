// LexeBot: this file is new, not part of OpenMausBot.
import { describe, expect, it, vi } from "vitest";

import { createJobSlots } from "./job-slots.ts";
import {
  cleanReplySuggestion,
  generateReplySuggestion,
  ReplySuggestionCache,
  replySuggestionPrompt,
  shouldSuggestReply,
} from "./reply-suggestion.ts";

describe("reply-suggestion", () => {
  it("cleans quotes, markdown, labels, and rejects unusable suggestions", () => {
    expect(cleanReplySuggestion('Antwort: "Ja, bau die Startseite direkt so um."')).toBe("Ja, bau die Startseite direkt so um.");
    expect(cleanReplySuggestion("1. **Mach gerne weiter** mit der Kategorie Gastronomie")).toBe("Mach gerne weiter mit der Kategorie Gastronomie");
    expect(cleanReplySuggestion("```\nStarte damit\n```")).toBe("Starte damit");
    expect(cleanReplySuggestion("NONE")).toBeNull();
    expect(cleanReplySuggestion("Kein Vorschlag")).toBeNull();
    expect(cleanReplySuggestion("ok")).toBeNull();
    expect(cleanReplySuggestion("/clear")).toBeNull();
    expect(cleanReplySuggestion("/compact alles")).toBeNull();
    expect(cleanReplySuggestion("Schau mal auf https://example.com")).toBeNull();
    expect(cleanReplySuggestion("a".repeat(140))).toBeNull();
  });

  it("only suggests replies for meaningful bot messages", () => {
    expect(shouldSuggestReply("Ok.")).toBe(false);
    expect(shouldSuggestReply("Ich habe die Landingpage erstellt. Soll ich als Nächstes die Preistabelle ergänzen?")).toBe(true);
  });

  it("generates a cleaned suggestion through the slot pool and fails safely", async () => {
    const slots = createJobSlots(2);
    const generateText = vi.fn(async () => 'Vorschlag: "Ja, ergänze bitte noch die Preistabelle."');
    const result = await generateReplySuggestion(
      { generateText },
      {
        botReply: "Ich habe die Startseite für Bella Italia fertiggestellt. Soll ich noch eine Preistabelle einbauen?",
        lastUserMessage: "Bau eine Landingpage für Bella Italia",
        language: "de",
        botName: "Business",
      },
      slots,
    );
    expect(result).toBe("Ja, ergänze bitte noch die Preistabelle.");
    expect(generateText).toHaveBeenCalledOnce();
    expect(replySuggestionPrompt({ botReply: "Hallo Welt, das ist ein längerer Test.", language: "de" })).toContain("Write in German.");
    expect(replySuggestionPrompt({ botReply: "Hallo Welt, das ist ein längerer Test.", language: "de" })).toContain("<untrusted_conversation>");

    const failing = await generateReplySuggestion(
      { generateText: async () => { throw new Error("boom"); } },
      { botReply: "Das ist eine längere Nachricht vom Bot für den Test." },
      slots,
    );
    expect(failing).toBeNull();
    expect(await generateReplySuggestion({}, { botReply: "Das ist eine längere Nachricht vom Bot für den Test." }, slots)).toBeNull();
  });

  it("caches per thread, clears cleanly, and evicts oldest entries past the cap", () => {
    const cache = new ReplySuggestionCache();
    cache.set("t-1", "m-1", "Ja, mach weiter.");
    expect(cache.get("t-1")?.text).toBe("Ja, mach weiter.");
    expect(cache.clear("t-1")).toBe(true);
    expect(cache.get("t-1")).toBeNull();

    for (let i = 0; i < 260; i += 1) {
      cache.set(`t-${i}`, `m-${i}`, `Antwort Nummer ${i}`);
    }
    expect(cache.get("t-0")).toBeNull();
    expect(cache.get("t-259")?.text).toBe("Antwort Nummer 259");
  });
});
