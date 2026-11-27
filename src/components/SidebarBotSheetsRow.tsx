// LexeBot: this file is new, not part of OpenMausBot.
//
// Dedicated sidebar entry right below Inbox ("Notizblätter") that opens the clean full-page
// Notion-style overview of all bots' open points, important remarks, and notes.
import { useMemo } from "react";
import { NotebookText } from "lucide-react";

import { toggleBotSheetsPage, useBotSheetsOverview, useBotSheetsPage } from "@/lib/bot-sheet";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { closeInbox } from "@/state/inbox";
import { useStore } from "@/state/store";

export function SidebarBotSheetsRow({
  icons,
  large,
  onOpened,
}: {
  icons: boolean;
  large: boolean;
  onOpened?: () => void;
}) {
  const remoteClient = typeof window !== "undefined" && window.ogb?.remoteClient?.active === true;
  const { state, dispatch } = useStore();
  const page = useBotSheetsPage();
  const botKey = useMemo(
    () => state.bots.filter((bot) => !bot.hidden).map((bot) => bot.id).join(","),
    [state.bots],
  );
  const { overview } = useBotSheetsOverview(!remoteClient && state.connected, botKey);

  if (remoteClient) return null;

  const count = overview?.totalOpen ?? 0;
  const urgent = (overview?.totalUrgent ?? 0) > 0;
  const shown = count > 99 ? "99+" : String(count);
  const label = count > 0
    ? t("botSheet.page.navTitleCount", { count })
    : t("botSheet.page.navTitle");

  const toggle = () => {
    if (page.open) {
      toggleBotSheetsPage(page.botId);
      return;
    }
    closeInbox();
    if (state.activeView !== "chat") dispatch({ type: "showChat" });
    toggleBotSheetsPage(null);
    onOpened?.();
  };

  if (icons) {
    return (
      <button
        type="button"
        data-sidebar-bot-sheets={count}
        aria-label={label}
        title={label}
        aria-current={page.open ? "page" : undefined}
        onClick={toggle}
        className={cn(
          "relative mx-auto mb-1 flex size-[46px] shrink-0 items-center justify-center rounded-xl text-ink-secondary hover:bg-raised hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus",
          page.open && "bg-raised text-ink",
        )}
      >
        <NotebookText size={20} aria-hidden="true" />
        {count > 0 && (
          <span
            aria-hidden="true"
            className={cn(
              "absolute -right-0.5 -top-0.5 flex min-w-4 items-center justify-center rounded-full px-0.5 text-[10px] font-semibold leading-4 tabular-nums",
              urgent ? "bg-accent text-accent-ink" : "bg-ink/80 text-app",
            )}
          >
            {shown}
          </span>
        )}
      </button>
    );
  }

  return (
    <div className="px-3 pb-1">
      <button
        type="button"
        data-sidebar-bot-sheets={count}
        aria-label={label}
        title={label}
        aria-current={page.open ? "page" : undefined}
        onClick={toggle}
        className={cn(
          "flex w-full min-w-0 items-center gap-2.5 rounded-lg px-2 py-1.5 text-left outline-none hover:bg-raised/60 focus-visible:ring-2 focus-visible:ring-accent/60",
          page.open && "bg-raised/80",
        )}
      >
        <span
          className={cn(
            "relative grid shrink-0 place-items-center rounded-full",
            page.open ? "bg-ink/[0.16] text-ink" : "bg-raised text-ink-secondary",
            large ? "size-9" : "size-8",
          )}
        >
          <NotebookText size={16} aria-hidden="true" />
        </span>
        <span className="min-w-0 flex-1 truncate text-[14px] font-medium leading-5 text-ink">
          {t("botSheet.page.navTitle")}
        </span>
        {count > 0 && (
          <span
            aria-hidden="true"
            className={cn(
              "shrink-0 rounded-full px-1.5 text-[11px] font-semibold tabular-nums leading-[18px]",
              urgent ? "bg-accent text-accent-ink" : "bg-ink/[0.12] text-ink-secondary",
            )}
          >
            {shown}
          </span>
        )}
      </button>
    </div>
  );
}
