// LexeBot: this file is new, not part of OpenMausBot.
import { describe, expect, it, vi } from "vitest";
import { createJobSlots } from "./job-slots.ts";
import { cleanAiDoneSummary, doneSummaryPrompt, extractDoneSummary, generateDoneSummary, needsAiDoneSummary } from "./done-summary.ts";

describe("needsAiDoneSummary", () => {
  it("keeps short direct replies on the instant path", () => {
    expect(needsAiDoneSummary("")).toBe(false);
    expect(needsAiDoneSummary("Done.")).toBe(false);
    expect(needsAiDoneSummary("Ich habe die Datei aktualisiert und die Tests laufen durch.")).toBe(false);
  });

  it("requests an AI summary for long or structured multi-point replies", () => {
    const longPlan = [
      "Tag 5-7: Ads starten & testen",
      "- Kleines Budget (~10-15€/Tag) auf TikTok oder Meta, 2-3 Creatives gegeneinander testen",
      "- Nach 2-3 Tagen Daten auswerten: Klickrate, Add-to-Cart, Kaufrate",
      "Willst du, dass ich dir direkt beim Produkt-Research helfe oder zuerst den Shopify-Store aufsetze?",
    ].join("\n");
    expect(needsAiDoneSummary(longPlan)).toBe(true);
    expect(needsAiDoneSummary("A".repeat(240))).toBe(true);
  });
});

describe("extractDoneSummary", () => {
  it("prefers an explicit Fazit or Zusammenfassung section when present", () => {
    const reply = [
      "## Details",
      "Sehr viele einzelne Schritte wurden geprüft und durchlaufen.",
      "## Zusammenfassung",
      "Alle 3 Container wurden erfolgreich neu gebaut und laufen gesund. Die App kann jetzt neu geladen werden.",
    ].join("\n");
    expect(extractDoneSummary(reply)).toBe("Alle 3 Container wurden erfolgreich neu gebaut und laufen gesund. Die App kann jetzt neu geladen werden.");
  });

  it("drops conversational filler openers and ends on a clean sentence boundary when long", () => {
    const reply = "Gerne! Ich habe die fünf Produktideen ausgewertet und nach Marge sortiert. Zwei Produkte haben starkes Potenzial für TikTok Ads. Außerdem gibt es noch viele weitere Details zu Lieferzeiten, Versandkosten, Lieferanten, Retourenquote und Verpackung, die wir danach klären können.";
    const summary = extractDoneSummary(reply, 180);
    expect(summary.startsWith("Ich habe die fünf Produktideen")).toBe(true);
    expect(summary.endsWith(".")).toBe(true);
    expect(summary.length).toBeLessThanOrEqual(180);
  });

  it("joins headings and bullets legibly without code blocks", () => {
    const reply = "### Ergebnis\n```ts\nconst x = 1;\n```\n- Build erfolgreich\n- Server gestartet";
    expect(extractDoneSummary(reply)).toBe("Build erfolgreich · Server gestartet");
  });

  it("redacts secrets in extracted and AI-cleaned done summaries", () => {
    const secret = `sk-ant-api03-${"a1b2c3d4e5f6g7h8i9j0"}`;
    expect(extractDoneSummary(`Deploy fertig mit Token ${secret} auf dem Server.`)).not.toContain(secret);
    expect(cleanAiDoneSummary(`Bearer ${secret} erfolgreich eingesetzt und getestet.`)).not.toContain(secret);
  });
});

describe("cleanAiDoneSummary & generateDoneSummary", () => {
  it("strips quotes and summary prefixes from model output", () => {
    expect(cleanAiDoneSummary('Zusammenfassung: "Die 5 Produktideen sind fertig; soll ich mit dem Store starten?"'))
      .toBe("Die 5 Produktideen sind fertig; soll ich mit dem Store starten?");
    expect(cleanAiDoneSummary("ok")).toBeNull();
  });

  it("builds a prompt with language hint and end of long replies", () => {
    const prompt = doneSummaryPrompt({
      reply: `${"Start. ".repeat(400)}Soll ich zuerst den Shopify-Store aufsetzen?`,
      language: "de",
      botName: "Business",
    });
    expect(prompt).toContain("preferred language code: de");
    expect(prompt).toContain("Assistant: Business");
    expect(prompt).toContain("Soll ich zuerst den Shopify-Store aufsetzen?");
  });

  it("returns the cleaned AI summary and falls back to null on timeout", async () => {
    const slots = createJobSlots(1);
    const fast = await generateDoneSummary(
      { generateText: vi.fn(async () => "5 Produktideen sind bereit. Soll ich zuerst Research oder Shopify starten?") },
      { reply: "Langer Text...", language: "de", botName: "Business" },
      slots,
      1_000,
    );
    expect(fast).toBe("5 Produktideen sind bereit. Soll ich zuerst Research oder Shopify starten?");

    const slow = await generateDoneSummary(
      {
        generateText: vi.fn((_prompt: string, opts?: { signal?: AbortSignal }) => new Promise<string>((_res, rej) => {
          opts?.signal?.addEventListener("abort", () => rej(new Error("aborted")));
        })),
      },
      { reply: "Langer Text...", language: "de" },
      slots,
      20,
    );
    expect(slow).toBeNull();
  });
});
