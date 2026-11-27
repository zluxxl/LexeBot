// LexeBot: changed from the original. New bot always asks first: the bot's name, figure and colour, then makes it.
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Shuffle } from "lucide-react";
import { t } from "@/lib/i18n";
import { cn } from "@/lib/cn";
import { setNewBotNameAsker, type NewBotChoice } from "@/lib/new-bot";
import { imeComposing } from "@/lib/send-key";
import { LEXE_COLOR_LABEL, LEXE_COLOR_NAMES, colorSwatch, type LexeColor } from "@/lib/mascot";
import { bodyName, colorName } from "@/lib/mascot-names";
import { randomBotName } from "@/lib/random-bot-name";
import { useStoreRef } from "@/state/store-ref";
import { BOT_PROFILE_LIMITS } from "../../shared/bot-profile";
import { EVERYDAY_BODY_IDS, type BotBodyId } from "../../shared/bot-body";
import { DEFAULT_MASCOT_BODY } from "../../shared/mascot-bodies";
import { LexeAvatar } from "./Avatar";

const STARTER_COLORS: readonly LexeColor[] = LEXE_COLOR_NAMES.filter((color) => color !== "silver" && color !== "chrome");

/** A colour no bot here wears yet, when one is left; the same rule the server uses for a bot nobody styled. */
export function freshColor(worn: readonly LexeColor[], random: () => number = Math.random): LexeColor {
  const unworn = STARTER_COLORS.filter((color) => !worn.includes(color));
  const pool = unworn.length ? unworn : STARTER_COLORS;
  return pool[Math.min(pool.length - 1, Math.floor(random() * pool.length))]!;
}

/** New bot: name, figure and colour, asked before the bot is made. */
export function NewBotNameHost() {
  const [answer, setAnswer] = useState<((choice: NewBotChoice | null) => void) | null>(null);
  const [name, setName] = useState("");
  const [color, setColor] = useState<LexeColor>("yellow");
  const [body, setBody] = useState<BotBodyId>(DEFAULT_MASCOT_BODY);
  const input = useRef<HTMLInputElement>(null);
  const store = useStoreRef();
  useEffect(() => {
    setNewBotNameAsker(() => new Promise((resolve) => {
      setName("");
      setColor(freshColor(store.state().bots.map((bot) => bot.color)));
      setBody(DEFAULT_MASCOT_BODY);
      setAnswer(() => resolve);
    }));
    return () => setNewBotNameAsker(null);
  }, [store]);
  const open = answer !== null;
  useEffect(() => {
    if (!open) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    input.current?.focus();
    return () => { if (opener?.isConnected) opener.focus(); };
  }, [open]);
  if (!answer) return null;
  const done = (value: NewBotChoice | null) => { setAnswer(null); answer(value); };
  const create = () => { if (name.trim()) done({ name: name.trim(), color, mascotBody: body }); };
  const randomName = () => setName(randomBotName(Math.random() < 0.5 ? "female" : "male", name, store.state().bots.map((bot) => bot.name)));
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onMouseDown={(event) => { if (event.target === event.currentTarget) done(null); }}>
      <form data-new-bot-name role="dialog" aria-modal="true" aria-labelledby="new-bot-name-title"
        className="max-h-[94dvh] w-full max-w-[460px] overflow-y-auto rounded-2xl border border-hairline/50 bg-panel p-5 text-ink shadow-2xl"
        onSubmit={(event) => { event.preventDefault(); create(); }}
        onKeyDown={(event) => {
          if (imeComposing(event.nativeEvent)) { event.stopPropagation(); return; }
          if (event.key === "Escape") { event.stopPropagation(); done(null); }
          if (event.key !== "Tab") return;
          const controls = [...event.currentTarget.querySelectorAll<HTMLElement>("input, button:enabled")];
          const first = controls[0], last = controls.at(-1);
          if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
          else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
        }}>
        <h2 id="new-bot-name-title" className="mb-4 text-[17px] font-semibold">{t("sidebar.newBotSimple")}</h2>

        <div className="mb-4 flex justify-center" data-new-bot-preview>
          <LexeAvatar color={color} bodyId={body} size={104} state="happy" trackPointer={false} />
        </div>

        <label htmlFor="new-bot-name-input" className="block text-[13px] text-ink-secondary">{t("botSettings.simple.name")}</label>
        <div className="mt-1 flex gap-2">
          <input id="new-bot-name-input" ref={input} value={name} maxLength={BOT_PROFILE_LIMITS.name} onChange={(event) => setName(event.target.value)}
            placeholder={t("newBot.quick.namePlaceholder")}
            className="min-w-0 flex-1 rounded-lg border border-hairline/50 bg-inset px-3 py-2 text-[14px] text-ink placeholder:text-ink-secondary" />
          <button type="button" onClick={randomName} title={t("newBot.randomName")} aria-label={t("newBot.randomName")}
            className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-control text-ink-secondary hover:bg-raised-hover hover:text-ink">
            <Shuffle size={16} />
          </button>
        </div>

        <div className="mb-2 mt-4 text-[12px] font-medium uppercase tracking-[0.08em] text-ink-secondary">{t("newBot.quick.figure")}</div>
        <div className="grid grid-cols-5 gap-1.5" data-new-bot-figures>
          {EVERYDAY_BODY_IDS.map((id) => (
            <button key={id} type="button" aria-pressed={body === id} aria-label={t("mascot.useBody", { name: bodyName(id) })} title={bodyName(id)}
              onClick={() => setBody(id)}
              className={cn("flex flex-col items-center gap-0.5 rounded-lg py-1.5 text-[11px]",
                body === id ? "bg-control text-ink ring-2 ring-accent-border" : "text-ink-secondary hover:bg-control/60")}>
              <LexeAvatar color={color} bodyId={id} size={38} animated={false} trackPointer={false} />
              <span className="max-w-full truncate px-1">{bodyName(id)}</span>
            </button>
          ))}
        </div>

        <div className="mb-2 mt-4 text-[12px] font-medium uppercase tracking-[0.08em] text-ink-secondary">{t("botIdentity.color")}</div>
        <div className="flex flex-wrap gap-2" data-new-bot-colors>
          {LEXE_COLOR_NAMES.map((candidate) => (
            <button key={candidate} type="button" aria-pressed={color === candidate} onClick={() => setColor(candidate)}
              title={t(LEXE_COLOR_LABEL[candidate])} aria-label={t("mascot.useColor", { color: colorName(candidate) })}
              className={cn("size-8 rounded-full transition-transform hover:scale-110",
                color === candidate && "ring-2 ring-accent-border ring-offset-2 ring-offset-panel")}
              style={{ background: colorSwatch(candidate) }} />
          ))}
        </div>

        <p className="mt-4 text-[12px] text-ink-secondary">{t("newBot.quick.later")}</p>
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" onClick={() => done(null)} className="rounded-lg px-3 py-2 text-[13px] text-ink-secondary hover:bg-raised">{t("common.cancel")}</button>
          <button type="submit" disabled={!name.trim()} className="rounded-lg bg-accent px-4 py-2 text-[13px] font-medium text-white disabled:opacity-40">{t("newBot.create")}</button>
        </div>
      </form>
    </div>, document.body,
  );
}
