// LexeBot: this file is new, not part of OpenMausBot.
// LexeBot: concise completion summaries for finished-work notifications, especially on phones.
// Short replies stay instant and synchronous; long or structured replies ask the bot's engine for a
// crisp 1-2 sentence plain-text summary (with a tight timeout and deterministic fallback so a notice
// is never delayed long or lost).
import { plainPreviewText } from "../shared/plain-preview.ts";
import { backgroundTextSlots, type JobSlots } from "./job-slots.ts";
import { redactSecretsInText } from "./redact.ts";

export const DONE_SUMMARY_MAX_CHARS = 240;
export const DONE_SUMMARY_TIMEOUT_MS = 5_000;
const SUMMARY_INPUT_MAX_CHARS = 3_000;

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

const SUMMARY_SECTION_HEADER = /^(?:#{1,4}\s*|\*{2})?(?:zusammenfassung|kurzfassung|fazit|ergebnis|summary|tl;?dr|conclusion|takeaway|key\s+takeaways?)(?:\*{2})?\s*[:\-–—]?\s*(.*)$/i;
const FILLER_OPENER = /^(?:(?:ja|klar|gerne|natürlich|alles\s+klar|perfekt|super|verstanden|sure|of\s+course|certainly|absolutely|got\s+it|great|happy\s+to(?:\s+help)?)[!.,:;—–-]+\s+)+/i;
const SUMMARY_PREFIX = /^(?:(?:zusammenfassung|kurzfassung|fazit|summary|tl;?dr)\s*[:\-–—]\s*)/i;
const STRUCTURED_LINE = /^\s*(?:#{1,6}\s+|[-*•]\s+|\d+[.)]\s+)/;

function clipGraphemes(text: string, max: number): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean;
  const cutoff = max - 1;
  const boundary = graphemes.segment(clean).containing(cutoff)?.index ?? cutoff;
  // Prefer a word boundary when it does not throw away too much of the line.
  const sliced = clean.slice(0, boundary);
  const lastSpace = sliced.lastIndexOf(" ");
  const best = lastSpace >= Math.floor(max * 0.65) ? sliced.slice(0, lastSpace) : sliced;
  return `${best.replace(/[,;:\-–—]+$/, "").trimEnd()}…`;
}

function stripFences(text: string): string {
  return text.replace(/```[\s\S]*?```/g, "\n");
}

/** Whether a finished reply is long or structured enough to benefit from a 1-2 sentence AI summary. */
export function needsAiDoneSummary(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  const hadCode = /```/.test(trimmed);
  const withoutCode = stripFences(trimmed);
  const plain = plainPreviewText(withoutCode);
  if (!plain) return false;
  if (plain.length > 220) return true;
  const nonEmptyLines = withoutCode.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const structuredCount = nonEmptyLines.filter((line) => STRUCTURED_LINE.test(line)).length;
  if (structuredCount >= 2 && plain.length > 120) return true;
  if (hadCode && plain.length > 90) return true;
  return false;
}

/**
 * Deterministic short summary of a bot's reply: strips code fences and markdown noise, prefers an
 * explicit summary/conclusion section if the bot wrote one, drops conversational filler openers,
 * and keeps 1-2 clean sentences within `max` characters.
 */
export function extractDoneSummary(text: string, max = DONE_SUMMARY_MAX_CHARS): string {
  const raw = redactSecretsInText(stripFences(text)).trim();
  if (!raw) return "";

  const lines = raw.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  // Look for an explicit Fazit / Zusammenfassung / Summary section first.
  let chosenLines = lines;
  for (let i = 0; i < lines.length; i += 1) {
    const match = SUMMARY_SECTION_HEADER.exec(lines[i]!);
    if (!match) continue;
    const inline = match[1]?.trim() ?? "";
    const following: string[] = [];
    if (inline) following.push(inline);
    for (let j = i + 1; j < lines.length && following.length < 3; j += 1) {
      if (/^#{1,6}\s+/.test(lines[j]!)) break;
      following.push(lines[j]!);
    }
    if (following.length > 0) {
      chosenLines = following;
      break;
    }
  }

  const cleanedParts: string[] = [];
  for (const line of chosenLines) {
    const plain = plainPreviewText(line);
    if (!plain) continue;
    cleanedParts.push(plain);
  }
  if (cleanedParts.length === 0) return plainPreviewText(raw) ? clipGraphemes(plainPreviewText(raw), max) : "";

  // Join distinct lines cleanly so headings/bullets stay legible without mashing words together.
  let combined = cleanedParts[0]!;
  for (let i = 1; i < cleanedParts.length; i += 1) {
    const prev = combined;
    const next = cleanedParts[i]!;
    const sep = /[.!?…:]$/.test(prev) ? " " : " · ";
    combined = `${prev}${sep}${next}`;
    if (combined.length > max * 2) break;
  }

  const stripped = combined.replace(FILLER_OPENER, "").trim();
  const candidate = stripped.length >= 24 ? stripped : combined;
  if (candidate.length <= max) return candidate;

  // Try to end cleanly after 1-2 complete sentences within `max`.
  const sentenceEnds = [...candidate.matchAll(/[.!?](?:\s|$)/g)]
    .map((m) => (m.index ?? 0) + 1)
    .filter((end) => end <= max);
  const goodEnd = sentenceEnds.findLast((end) => end >= Math.floor(max * 0.42));
  if (goodEnd !== undefined) return candidate.slice(0, goodEnd).trim();

  return clipGraphemes(candidate, max);
}

/** Input excerpt for the model: keeps both start and end of very long replies (the conclusion/question is often last). */
function boundedReplyForPrompt(reply: string): string {
  const scrubbed = redactSecretsInText(stripFences(reply)).replace(/\n{3,}/g, "\n\n").trim();
  if (scrubbed.length <= SUMMARY_INPUT_MAX_CHARS) return scrubbed;
  const head = Math.floor(SUMMARY_INPUT_MAX_CHARS * 0.55);
  const tail = SUMMARY_INPUT_MAX_CHARS - head - 8;
  return `${scrubbed.slice(0, head).trimEnd()}\n[...]\n${scrubbed.slice(-tail).trimStart()}`;
}

export function doneSummaryPrompt(input: { reply: string; language?: string; botName?: string }): string {
  const langLine = input.language
    ? `Write in the same language as the reply (preferred language code: ${input.language}).`
    : "Write in the same language as the reply.";
  return [
    "Summarize what the assistant just finished in 1 to 2 very short sentences for a phone notification.",
    langLine,
    "State the concrete result or key question directly. Plain text only: no markdown, no bullet points, no quotes, no label prefix, at most 200 characters.",
    ...(input.botName ? [`Assistant: ${input.botName}`] : []),
    "Reply:",
    boundedReplyForPrompt(input.reply),
  ].join("\n");
}

export function cleanAiDoneSummary(raw: string, max = DONE_SUMMARY_MAX_CHARS): string | null {
  let text = redactSecretsInText(plainPreviewText(stripFences(raw)));
  text = text.replace(/^["'„“‚‘«»]+|["'„“‚‘«»]+$/g, "").trim();
  text = text.replace(SUMMARY_PREFIX, "").trim();
  text = text.replace(/^["'„“‚‘«»]+|["'„“‚‘«»]+$/g, "").trim();
  if (text.length < 6) return null;
  return clipGraphemes(text, max);
}

/**
 * Generates a crisp 1-2 sentence completion summary using the engine's one-shot text helper.
 * Always resolves within `DONE_SUMMARY_TIMEOUT_MS` (returning null on timeout or failure so
 * callers fall back immediately to `extractDoneSummary`).
 */
export async function generateDoneSummary(
  provider: { generateText?: (prompt: string, options?: { signal?: AbortSignal }) => Promise<string> },
  input: { reply: string; language?: string; botName?: string },
  slots: JobSlots = backgroundTextSlots,
  timeoutMs = DONE_SUMMARY_TIMEOUT_MS,
): Promise<string | null> {
  if (!provider.generateText) return null;
  const prompt = doneSummaryPrompt(input);
  return new Promise<string | null>((resolve) => {
    let settled = false;
    const expiry = new AbortController();
    const finish = (value: string | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(value);
    };
    const timer = setTimeout(() => {
      expiry.abort();
      finish(null);
    }, timeoutMs);
    timer.unref?.();
    void slots.run(async () => {
      if (expiry.signal.aborted) return;
      try {
        const text = await provider.generateText!(prompt, { signal: expiry.signal });
        finish(cleanAiDoneSummary(text));
      } catch {
        finish(null);
      }
    }, { interactive: true }).catch(() => finish(null));
  });
}
