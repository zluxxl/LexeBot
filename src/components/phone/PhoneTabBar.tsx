// LexeBot: this file is new, not part of OpenMausBot.
// The phone's bottom bar: Bots, Inbox (with what waits on the person), Team and Settings.
import { Inbox, MessageCircle, Settings, UsersRound } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { useInboxView } from "@/state/inbox";
import { useStore } from "@/state/store";
import { useTeamPeople } from "@/state/team-people";
import { inboxFixes, waitingCount } from "../inbox/inbox-view";
import { inboxAttentionEntries, unreadConversations } from "../inbox/InboxActive";

export type PhoneTab = "bots" | "inbox" | "team" | "settings";

function useInboxCount(): number {
  const { state } = useStore();
  const view = useInboxView();
  const team = useTeamPeople();
  return waitingCount(view) + inboxFixes(team?.needsYou, view).length + unreadConversations(inboxAttentionEntries(state, view), view);
}

export function PhoneTabBar({ current, onBots, onInbox, onTeam, onSettings }: {
  current: PhoneTab; onBots: () => void; onInbox: () => void; onTeam: () => void; onSettings: () => void;
}) {
  const inbox = useInboxCount();
  const tab = (id: PhoneTab, label: string, icon: ReactNode, onClick: () => void, badge = 0) => (
    <button type="button" data-phone-tab={id} aria-current={current === id ? "page" : undefined} onClick={onClick}
      className={cn("relative flex min-w-0 flex-1 flex-col items-center gap-0.5 pt-1.5 text-[10.5px] leading-3 transition-colors",
        current === id ? "font-semibold text-ink" : "text-ink-tertiary active:text-ink")}>
      <span className={cn("flex h-7 w-12 items-center justify-center rounded-full transition-colors", current === id && "bg-ink/[0.09]")}>
        {icon}
      </span>
      <span className="max-w-full truncate px-0.5">{label}</span>
      {badge > 0 && <span className="absolute left-1/2 top-1 ms-1.5 min-w-4 rounded-full bg-accent px-1 text-center text-[10px] font-bold leading-4 text-accent-ink ring-2 ring-app">{badge > 9 ? "9+" : badge}</span>}
    </button>
  );
  return (
    <nav aria-label={t("lexePhone.tabs")} data-phone-tabs=""
      className="absolute inset-x-0 bottom-0 z-10 flex border-t border-hairline/70 bg-app/90 pb-[max(env(safe-area-inset-bottom),8px)] backdrop-blur-xl">
      {tab("bots", t("lexePhone.tab.bots"), <MessageCircle size={21} aria-hidden="true" />, onBots)}
      {tab("inbox", t("lexePhone.tab.inbox"), <Inbox size={21} aria-hidden="true" />, onInbox, inbox)}
      {tab("team", t("lexePhone.tab.team"), <UsersRound size={21} aria-hidden="true" />, onTeam)}
      {tab("settings", t("lexePhone.tab.settings"), <Settings size={21} aria-hidden="true" />, onSettings)}
    </nav>
  );
}
