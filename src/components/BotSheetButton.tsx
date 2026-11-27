// LexeBot: this file is new, not part of OpenMausBot.
import { NotebookText } from "lucide-react";

import { toggleBotSheet, useBotSheetCounts, useBotSheetPanel } from "@/lib/bot-sheet";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { useStoreDispatch } from "@/state/store-select";
import { ELEVATED_FLOAT, ELEVATED_HOVER } from "./elevated";

/** 1-click button in the Chat header that toggles the bot's Notion-style sheet beside the chat. */
export function BotSheetButton({ botId }: { botId: string }) {
  const dispatch = useStoreDispatch();
  const panel = useBotSheetPanel();
  const { openCount, urgentCount } = useBotSheetCounts(botId);
  const open = panel?.botId === botId;

  const label = open
    ? t("botSheet.close")
    : openCount > 0
      ? t("botSheet.openWithCount", { count: openCount })
      : t("botSheet.open");

  return (
    <button
      type="button"
      data-bot-sheet-trigger=""
      aria-label={label}
      aria-pressed={open}
      title={label}
      onClick={(event) => toggleBotSheet(botId, dispatch, event.currentTarget)}
      className={cn(
        "relative flex size-9 items-center justify-center rounded-full",
        ELEVATED_FLOAT,
        ELEVATED_HOVER,
        open ? "text-accent" : "text-ink-secondary hover:text-ink",
      )}
    >
      <NotebookText size={16} aria-hidden="true" />
      {openCount > 0 && (
        <span
          aria-hidden="true"
          data-bot-sheet-badge={urgentCount > 0 ? "urgent" : "open"}
          className={cn(
            "pointer-events-none absolute -right-0.5 -top-0.5 flex h-4 min-w-[16px] items-center justify-center rounded-full px-1 text-[10px] font-semibold leading-none tabular-nums shadow-sm",
            urgentCount > 0 ? "bg-accent text-accent-ink" : "bg-ink/80 text-app",
          )}
        >
          {openCount > 9 ? "9+" : openCount}
        </span>
      )}
    </button>
  );
}
