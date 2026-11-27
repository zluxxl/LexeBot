// LexeBot: this file is new, not part of OpenMausBot.
// The New bot window, as the app opens it: /new-bot-preview.html
import { StrictMode, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { NewBotNameHost } from "@/components/NewBotName";
import { StoreRefContext } from "@/state/store-ref-context";
import { makeNewBot } from "@/lib/new-bot";
import { loadLocale } from "@/lib/i18n";
import "./styles.css";

document.documentElement.dataset.skin = new URLSearchParams(window.location.search).get("skin") ?? "midnight";
const bots = [{ name: "LexeBot", color: "yellow" }, { name: "Pesto", color: "blue" }, { name: "Turnip", color: "coral" }];
const ref = { dispatch: () => {}, state: () => ({ bots }) } as never;

function Open() {
  useEffect(() => { void makeNewBot({ type: "newBot" }, [], () => {}, false, (async () => { throw new Error("preview"); }) as never); }, []);
  return null;
}

await loadLocale("de");
createRoot(document.getElementById("root")!).render(
  <StrictMode><StoreRefContext.Provider value={ref}><div className="min-h-screen bg-app" /><NewBotNameHost /><Open /></StoreRefContext.Provider></StrictMode>,
);
