// LexeBot: this file is new, not part of OpenMausBot.
//
// Dedicated sidebar entry right below Notizblätter for Published Apps & Website Hub.
import { Rocket } from "lucide-react";

import { closeAppFeedbackPage, useAppFeedbackPage } from "@/lib/app-feedback-nav";
import { closeBotSheetsPage, useBotSheetsPage } from "@/lib/bot-sheet-nav";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { useWebsiteCatalog } from "@/lib/websites";
import { closeInbox } from "@/state/inbox";
import { useStore } from "@/state/store";

export function SidebarWebsitesRow({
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
  const botSheets = useBotSheetsPage();
  const appFeedbackOpen = useAppFeedbackPage();
  const { catalog } = useWebsiteCatalog(!remoteClient && state.connected);

  if (remoteClient) return null;

  const active = state.activeView === "published-apps" && !botSheets.open && !appFeedbackOpen;
  const count = catalog?.websites.length ?? 0;
  const shown = count > 99 ? "99+" : String(count);
  const label = t("sidebar.nav.publishedApps");

  const toggle = () => {
    if (active) {
      dispatch({ type: "showChat" });
      return;
    }
    closeInbox();
    closeBotSheetsPage();
    closeAppFeedbackPage();
    dispatch({ type: "showPublishedApps" });
    onOpened?.();
  };

  if (icons) {
    return (
      <button
        type="button"
        data-sidebar-published-apps={count}
        aria-label={label}
        title={label}
        aria-current={active ? "page" : undefined}
        onClick={toggle}
        className={cn(
          "relative mx-auto mb-1 flex size-[46px] shrink-0 items-center justify-center rounded-xl text-ink-secondary hover:bg-raised hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus",
          active && "bg-raised text-ink",
        )}
      >
        <Rocket size={20} aria-hidden="true" />
        {count > 0 && (
          <span
            aria-hidden="true"
            className="absolute -right-0.5 -top-0.5 flex min-w-4 items-center justify-center rounded-full bg-ink/80 px-0.5 text-[10px] font-semibold leading-4 tabular-nums text-app"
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
        data-sidebar-published-apps={count}
        aria-label={label}
        title={label}
        aria-current={active ? "page" : undefined}
        onClick={toggle}
        className={cn(
          "flex w-full min-w-0 items-center gap-2.5 rounded-lg px-2 py-1.5 text-left outline-none hover:bg-raised/60 focus-visible:ring-2 focus-visible:ring-accent/60",
          active && "bg-raised/80",
        )}
      >
        <span
          className={cn(
            "relative grid shrink-0 place-items-center rounded-full",
            active ? "bg-ink/[0.16] text-ink" : "bg-raised text-ink-secondary",
            large ? "size-9" : "size-8",
          )}
        >
          <Rocket size={16} aria-hidden="true" />
        </span>
        <span className="min-w-0 flex-1 truncate text-[14px] font-medium leading-5 text-ink">
          {label}
        </span>
        {count > 0 && (
          <span
            aria-hidden="true"
            className="shrink-0 rounded-full bg-ink/[0.12] px-1.5 text-[11px] font-semibold leading-[18px] tabular-nums text-ink-secondary"
          >
            {shown}
          </span>
        )}
      </button>
    </div>
  );
}
