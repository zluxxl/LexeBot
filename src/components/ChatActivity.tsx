import { useMemo, useRef, useState, type CSSProperties } from "react";
import { List } from "lucide-react";
import { usePopoverDismiss } from "@/hooks/use-popover-dismiss";
import { cn } from "@/lib/cn";
import { ELEVATED_FLOAT, ELEVATED_HOVER } from "./elevated";
import { MENU_SHEET } from "./menu-recipe";
import { Switch } from "./SettingsPrimitives";
import { t } from "@/lib/i18n";
import type { Message } from "@/state/store";
import { useStoreDispatch } from "@/state/store-select";

/** Advanced mode's "Chat activity": whether routine updates and finished tool entries show in the chat, kept on this device. */
export interface ChatActivity {
  routines: boolean;
  tools: boolean;
  toggleRoutines(): void;
  toggleTools(): void;
}

function useVisibility(key: string) {
  const [visible, setVisible] = useState(() => {
    try { return localStorage.getItem(key) !== "hide"; }
    catch { return true; }
  });
  const toggle = () => {
    setVisible(!visible);
    try { localStorage.setItem(key, visible ? "hide" : "show"); }
    catch { /* Keep the preference for this visit. */ }
  };
  return [visible, toggle] as const;
}

export function useChatActivity(): ChatActivity {
  const [routines, toggleRoutines] = useVisibility("omb-advanced-chat-automation");
  const [tools, toggleTools] = useVisibility("omb-advanced-chat-tools");
  // One object per pair of choices, so the chat's filtered list changes only when a switch does.
  // eslint-disable-next-line react-hooks/exhaustive-deps -- each toggle is fresh exactly when its value changes
  return useMemo(() => ({ routines, tools, toggleRoutines, toggleTools }), [routines, tools]);
}

/** The messages the chat draws: everything outside Advanced mode; there, without what the person hid. Anything that
 * still needs the person (a pending approval, a waiting or failed run) always stays. */
export function chatActivityMessages(messages: Message[], advanced: boolean, activity: ChatActivity, pinnedMessageId?: string): Message[] {
  if (!advanced || (activity.routines && activity.tools)) return messages;
  return messages.filter((message) => {
    if (message.role !== "bot" || message.id === pinnedMessageId) return true;
    const approval = message.kind === "options" && message.card?.requestId && message.card.tool ? message.card : undefined;
    if (approval && !approval.answered && !approval.dismissed && !approval.expired) return true;
    if (approval && !activity.tools) return false;
    if (activity.routines) return true;
    if (message.kind === "routine.run") return message.routineRun?.status === "waiting" || message.routineRun?.status === "failed";
    return !message.automation || Boolean(message.automation.needsYou || message.automation.failed || message.automation.partial || message.automation.copyOf);
  });
}

/** The chat header's Chat activity button and, once opened, its two switches and the way to the bot's run history. */
// LexeBot: changed from the original. Match Simple mode's clean circular header buttons with a floating popover so Developer controls stay 1 click away without cluttering the header.
export function ChatActivityControls({ activity, botId, style }: { activity: ChatActivity; botId: string; style?: CSSProperties }) {
  const dispatch = useStoreDispatch();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLElement>(null);
  usePopoverDismiss(open, rootRef, () => setOpen(false));
  const filtered = !activity.routines || !activity.tools;
  return (
    <section
      ref={rootRef}
      aria-label={t("chat.automation.activity")}
      className="relative flex shrink-0 items-center"
      style={style}
      onKeyDown={(event) => {
        if (event.key === "Escape" && open) {
          event.preventDefault();
          event.stopPropagation();
          setOpen(false);
        }
      }}
    >
      <button
        type="button"
        aria-expanded={open}
        aria-label={t("chat.automation.activity")}
        title={t("chat.automation.activity")}
        onClick={() => setOpen((was) => !was)}
        className={cn(
          "relative flex size-9 shrink-0 items-center justify-center rounded-full",
          ELEVATED_FLOAT,
          ELEVATED_HOVER,
          open || filtered ? "text-accent" : "text-ink-secondary hover:text-ink",
        )}
      >
        <List size={16} aria-hidden="true" />
        {filtered && <span aria-hidden="true" className="absolute right-1.5 top-1.5 size-1.5 rounded-full bg-accent" />}
      </button>
      {open && (
        <section className={cn("chat-run-log-actions absolute left-0 top-full z-40 mt-2 flex w-[264px] flex-col gap-1 p-1.5", MENU_SHEET)}>
          <label className="flex min-h-8 cursor-pointer items-center justify-between gap-3 rounded-lg px-2.5 py-1.5 text-[13px] leading-[18px] text-ink transition-colors hover:bg-menu-hover">
            <span className="min-w-0 truncate">{t("chat.automation.showInChat")}</span>
            <Switch compact aria-label={t("chat.automation.showInChat")} checked={activity.routines} onClick={activity.toggleRoutines} />
          </label>
          <label className="flex min-h-8 cursor-pointer items-center justify-between gap-3 rounded-lg px-2.5 py-1.5 text-[13px] leading-[18px] text-ink transition-colors hover:bg-menu-hover">
            <span className="min-w-0 truncate">{t("chat.automation.showTools")}</span>
            <Switch compact aria-label={t("chat.automation.showTools")} checked={activity.tools} onClick={activity.toggleTools} />
          </label>
          <div role="separator" className="my-0.5 h-px bg-ink/[0.08]" />
          <button
            type="button"
            className="flex min-h-8 w-full items-center rounded-lg px-2.5 py-1.5 text-left text-[13px] leading-[18px] text-ink-secondary transition-colors hover:bg-menu-hover hover:text-ink"
            onClick={() => {
              setOpen(false);
              dispatch({ type: "showRoutines", section: "logs", botId });
            }}
          >
            {t("chat.automation.openLogs")}
          </button>
        </section>
      )}
    </section>
  );
}
