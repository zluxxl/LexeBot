// LexeBot: this file is new, not part of OpenMausBot.
// The phone app (and any tab) can sit in the background for hours and keep the page it loaded first. When the person
// comes back to it, this asks the server for its page once more and, if a newer build went out meanwhile, reloads, so
// a server update reaches the phone without the app having to be closed by hand. It never reloads during a call.
import { isLiveCallRunning, liveMedia } from "./live-call-media";

const BUNDLE = /\/assets\/index-[\w-]+\.js/;
const MIN_GAP_MS = 30_000;

/** The entry bundle a page's HTML names, or null (a dev server has none). */
export function entryBundle(html: string): string | null {
  return BUNDLE.exec(html)?.[0] ?? null;
}

let lastCheck = 0;

async function checkForNewBuild(): Promise<void> {
  const loaded = [...document.querySelectorAll<HTMLScriptElement>("script[src]")].map((script) => entryBundle(script.src)).find(Boolean);
  if (!loaded || Date.now() - lastCheck < MIN_GAP_MS) return;
  lastCheck = Date.now();
  try {
    const response = await fetch(`${location.origin}/`, { cache: "no-store", credentials: "same-origin" });
    if (!response.ok) return;
    const served = entryBundle(await response.text());
    if (!served || served === loaded) return;
    if (isLiveCallRunning(liveMedia().phase)) return;
    location.reload();
  } catch { /* offline or the server restarting: try again on the next return */ }
}

/** Checks for a newer build each time the page comes back into view. */
export function watchForNewBuild(): void {
  if (typeof document === "undefined") return;
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") void checkForNewBuild(); });
  window.addEventListener("focus", () => void checkForNewBuild());
}
