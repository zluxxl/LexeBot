// LexeBot: this file is new, not part of OpenMausBot.
// The phone's home: a messenger-style list of the bots and rooms (name, last line, time, who is at work), a button for a
// new bot, and the bar at the bottom with Bots, Inbox, Team and Settings. It replaces the sidebar below Tailwind's md
// breakpoint (App.tsx); on a computer the sidebar stays as it was.
import { memo, useMemo, useRef, useState } from "react";
import { LayoutGrid, NotebookText, Plus, Search, X } from "lucide-react";
import { openBotSheetsPage, useBotSheetsOverview } from "@/lib/bot-sheet";
import { closeBotSheetsPage } from "@/lib/bot-sheet-nav";
import { cn } from "@/lib/cn";
import { activeLocale, t } from "@/lib/i18n";
import { useShowThreads } from "@/lib/thread-preferences";
import { openInbox } from "@/state/inbox";
import { openBotRow, useStore, visibleMessages, type Bot, type Group, type Message } from "@/state/store";
import { BotAvatar } from "../Avatar";
import { lastLine } from "../sidebar-preview";
import { sidebarBotStatus } from "../SidebarBotActivity";
import { SidebarPopoverMenu } from "../SidebarPopoverMenu";
import { usePhoneToolItems } from "../SidebarPhoneBar";
import { useBotUnread } from "../unread-notice";
import { PhoneTabBar } from "./PhoneTabBar";

type Filter = "all" | "working" | "unread";

interface Row {
  key: string;
  at: number;
  chief: boolean;
  working: boolean;
  unread: boolean;
  name: string;
  render: () => React.ReactNode;
}

const newest = (messages: readonly Message[]): number => messages.reduce((latest, message) => Math.max(latest, message.at ?? 0), 0);

/** "14:02" today, "Gestern", a weekday within the week, else a short date. */
export function phoneTime(at: number, now = Date.now()): string {
  if (!at) return "";
  const when = new Date(at);
  const today = new Date(now);
  const startOfToday = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
  const locale = activeLocale();
  if (at >= startOfToday) return when.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" });
  if (at >= startOfToday - 86_400_000) return t("lexePhone.yesterday");
  if (at >= startOfToday - 6 * 86_400_000) return when.toLocaleDateString(locale, { weekday: "short" });
  return when.toLocaleDateString(locale, { day: "numeric", month: "numeric" });
}

const ROW = "group flex w-full items-center gap-3.5 px-4 py-2.5 text-left transition-colors active:bg-ink/[0.06] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus";

function RowText({ name, crown, time, line, tone, unread }: { name: string; crown?: boolean; time: string; line: string; tone: "plain" | "working" | "waiting" | "failed"; unread: boolean }) {
  return (
    <span className="min-w-0 flex-1 border-b border-hairline/40 py-0.5 pb-2.5 group-last:border-b-0">
      <span className="flex items-baseline gap-1.5">
        <span className={cn("truncate text-[15.5px] leading-5 tracking-[-0.01em] text-ink", unread ? "font-semibold" : "font-medium")}>{name}</span>
        {crown && <span aria-hidden="true" className="text-[11px] text-[#e6b422]">♛</span>}
        <span className={cn("ms-auto shrink-0 text-[12px] tabular-nums", unread ? "font-semibold text-accent-text" : "text-ink-tertiary")}>{time}</span>
      </span>
      <span className="mt-1 flex items-center gap-2">
        <span dir="auto" className={cn("min-w-0 flex-1 truncate text-[13.5px] leading-[18px]",
          tone === "working" ? "font-medium text-accent-text" : tone === "waiting" ? "font-medium text-warning" : tone === "failed" ? "text-danger" : unread ? "text-ink" : "text-ink-secondary")}>
          {tone === "working" && <span aria-hidden="true" className="me-1.5 inline-block size-1.5 -translate-y-px animate-pulse rounded-full bg-accent align-middle" />}
          {line}
        </span>
        {unread && <span aria-label={t("task.unread")} className="size-2.5 shrink-0 rounded-full bg-accent" />}
      </span>
    </span>
  );
}

const PhoneBotRow = memo(function PhoneBotRow({ bot, selected, queued, onOpen }: { bot: Bot; selected: boolean; queued: Record<string, unknown[]>; onOpen: (bot: Bot) => void }) {
  const { state } = useStore();
  const visible = useMemo(() => visibleMessages({ messages: bot.messages, activeLeafId: bot.activeLeafId }), [bot.messages, bot.activeLeafId]);
  const { waiting, working, failed } = sidebarBotStatus(bot, queued, visible);
  const { unread } = useBotUnread(bot);
  const line = waiting ? t("sidebar.preview.waiting") : working ? t("lexePhone.working") : failed ? t("sidebar.preview.failed")
    : lastLine(bot, visible, state.instances, false) || bot.title || t("lexePhone.sayHello");
  return (
    <button type="button" data-phone-bot={bot.id} aria-current={selected ? "page" : undefined} onClick={() => onOpen(bot)} className={cn(ROW, selected && "bg-ink/[0.04]")}>
      <span className="relative shrink-0 self-start">
        <BotAvatar bot={bot} size={48} />
        {working && <span aria-hidden="true" className="absolute -bottom-0.5 -right-0.5 size-3 animate-pulse rounded-full bg-accent ring-2 ring-app" />}
      </span>
      <RowText name={bot.name} crown={bot.chiefOfStaff} time={phoneTime(newest(visible))} line={line} unread={unread}
        tone={waiting ? "waiting" : working ? "working" : failed ? "failed" : "plain"} />
    </button>
  );
});

function PhoneRoomRow({ group, bots, selected, onOpen }: { group: Group; bots: readonly Bot[]; selected: boolean; onOpen: (group: Group) => void }) {
  const { state } = useStore();
  const members = group.memberIds.map((id) => bots.find((bot) => bot.id === id)).filter((bot): bot is Bot => Boolean(bot));
  const visible = group.messages;
  const line = members[0] ? lastLine(members[0], visible, state.instances, false) : "";
  return (
    <button type="button" data-phone-room={group.id} aria-current={selected ? "page" : undefined} onClick={() => onOpen(group)} className={cn(ROW, selected && "bg-ink/[0.04]")}>
      <span className="relative size-[48px] shrink-0 self-start">
        {members[0] && <span className="absolute left-0 top-0"><BotAvatar bot={members[0]} size={33} /></span>}
        {members[1] && <span className="absolute bottom-0 right-0 rounded-full ring-2 ring-app"><BotAvatar bot={members[1]} size={33} /></span>}
      </span>
      <RowText name={group.name} time={phoneTime(newest(visible))} line={line || members.map((bot) => bot.name).join(", ")} unread={group.unread} tone="plain" />
    </button>
  );
}

export function PhoneHome({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { state, dispatch } = useStore();
  const showThreads = useShowThreads();
  // The team map has its own tab below. Selecting any tool closes the phone home list so the page is visible.
  const tools = usePhoneToolItems()
    .filter((item) => item.key !== "team-map")
    .map((item) => ({
      ...item,
      onSelect: () => {
        item.onSelect();
        onClose();
      },
    }));
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);

  const openBot = (bot: Bot) => {
    openBotRow(dispatch, bot, showThreads, state.selectedId === bot.id);
    onClose();
  };
  const openRoom = (group: Group) => {
    closeBotSheetsPage();
    dispatch({ type: "select", id: group.id });
    onClose();
  };
  const sheetBotKey = useMemo(() => state.bots.filter((bot) => !bot.hidden).map((bot) => bot.id).join(","), [state.bots]);
  const { overview: sheetOverview } = useBotSheetsOverview(state.connected, sheetBotKey);
  const sheetOpenCount = sheetOverview?.totalOpen ?? 0;
  const sheetHasUrgent = (sheetOverview?.totalUrgent ?? 0) > 0;

  const rows: Row[] = [
    ...state.bots.filter((bot) => !bot.hidden).map((bot): Row => {
      const visible = visibleMessages({ messages: bot.messages, activeLeafId: bot.activeLeafId });
      const status = sidebarBotStatus(bot, state.pendingQueued, visible);
      return {
        key: bot.id, at: newest(visible), chief: Boolean(bot.chiefOfStaff), working: status.working || status.waiting, unread: bot.unread, name: bot.name,
        render: () => <PhoneBotRow key={bot.id} bot={bot} selected={state.selectedId === bot.id} queued={state.pendingQueued} onOpen={openBot} />,
      };
    }),
    ...state.groups.filter((group) => !group.dm).map((group): Row => ({
      key: group.id, at: newest(group.messages), chief: false, working: false, unread: group.unread, name: group.name,
      render: () => <PhoneRoomRow key={group.id} group={group} bots={state.bots} selected={state.selectedId === group.id} onOpen={openRoom} />,
    })),
  ];
  const needle = query.trim().toLocaleLowerCase();
  const shown = rows
    .filter((row) => (filter === "working" ? row.working : filter === "unread" ? row.unread : true))
    .filter((row) => !needle || row.name.toLocaleLowerCase().includes(needle))
    .sort((a, b) => Number(b.chief) - Number(a.chief) || b.at - a.at);
  const workingCount = rows.filter((row) => row.working).length;
  const unreadCount = rows.filter((row) => row.unread).length;

  const chip = (value: Filter, label: string, count?: number) => (
    <button type="button" aria-pressed={filter === value} onClick={() => setFilter(value)}
      className={cn("flex h-8 shrink-0 items-center gap-1.5 rounded-full px-3 text-[13px]",
        filter === value ? "bg-ink font-semibold text-app" : "bg-ink/[0.07] text-ink-secondary")}>
      {label}
      {count ? <span className={cn("rounded-full px-1.5 text-[11px] font-semibold leading-4", filter === value ? "bg-app/20" : "bg-accent text-accent-ink")}>{count}</span> : null}
    </button>
  );

  return (
    <section
      data-phone-home={open ? "" : undefined}
      aria-label={t("lexePhone.bots")}
      aria-hidden={!open}
      inert={!open}
      className={cn("absolute inset-0 z-40 flex flex-col bg-app transition-transform duration-200 motion-reduce:transition-none",
        open ? "translate-x-0" : "-translate-x-full")}
    >
      <header className="flex items-center gap-1 px-4 pb-2 pt-[max(env(safe-area-inset-top),12px)]">
        {searching ? (
          <div className="flex h-10 min-w-0 flex-1 items-center gap-2 rounded-xl bg-ink/[0.07] px-3 text-ink-secondary">
            <Search size={16} aria-hidden="true" className="shrink-0" />
            <input ref={searchRef} autoFocus value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t("sidebar.search")}
              aria-label={t("sidebar.searchAria")} enterKeyHint="search"
              className="min-w-0 flex-1 bg-transparent text-[15px] text-ink placeholder:text-ink-tertiary focus:outline-none" />
            <button type="button" aria-label={t("sidebar.searchClose")} onClick={() => { setQuery(""); setSearching(false); }}
              className="flex size-7 items-center justify-center rounded-full text-ink-secondary"><X size={16} /></button>
          </div>
        ) : <>
          <h1 className="flex-1 text-[24px] font-semibold tracking-[-0.01em] text-ink">{t("lexePhone.bots")}</h1>
          <button
            type="button"
            aria-label={sheetOpenCount > 0 ? t("botSheet.page.navTitleCount", { count: sheetOpenCount }) : t("botSheet.page.navTitle")}
            onClick={() => { openBotSheetsPage(null); onClose(); }}
            className="relative flex size-10 items-center justify-center rounded-xl text-ink active:bg-ink/[0.08]"
          >
            <NotebookText size={20} aria-hidden="true" />
            {sheetOpenCount > 0 && (
              <span
                aria-hidden="true"
                className={cn(
                  "absolute right-1 top-1 flex min-w-4 items-center justify-center rounded-full px-1 text-[10px] font-semibold leading-4 tabular-nums",
                  sheetHasUrgent ? "bg-accent text-accent-ink" : "bg-ink/80 text-app",
                )}
              >
                {sheetOpenCount > 99 ? "99+" : sheetOpenCount}
              </span>
            )}
          </button>
          <button type="button" aria-label={t("sidebar.search")} onClick={() => setSearching(true)}
            className="flex size-10 items-center justify-center rounded-xl text-ink active:bg-ink/[0.08]"><Search size={20} /></button>
          <SidebarPopoverMenu items={tools} ariaLabel={t("sidebar.tools")} placement="below" align="end" triggerClassName="rounded-xl" triggerTitle={t("sidebar.tools")}
            renderTrigger={({ open: menuOpen }) => (
              <span className={cn("flex size-10 items-center justify-center rounded-xl text-ink", menuOpen && "bg-ink/[0.08]")}><LayoutGrid size={20} aria-hidden="true" /></span>
            )} />
        </>}
      </header>
      <div role="group" aria-label={t("lexePhone.filter")} className="flex gap-2 overflow-x-auto px-4 pb-2 [scrollbar-width:none]">
        {chip("all", t("lexePhone.filter.all"))}
        {chip("working", t("lexePhone.filter.working"), workingCount)}
        {chip("unread", t("lexePhone.filter.unread"), unreadCount)}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-24">
        {shown.map((row) => row.render())}
        {shown.length === 0 && <p className="px-6 py-12 text-center text-[14px] text-ink-secondary">{t(needle ? "lexePhone.noMatch" : "lexePhone.noneHere")}</p>}
      </div>
      <button type="button" data-phone-new-bot="" aria-label={t("lexePhone.newBot")} title={t("lexePhone.newBot")}
        onClick={() => { onClose(); dispatch({ type: "newBot" }); }}
        className="absolute bottom-[calc(76px+env(safe-area-inset-bottom))] right-4 flex size-14 items-center justify-center rounded-2xl bg-accent text-accent-ink shadow-[0_8px_24px_rgba(0,0,0,.35)] active:scale-95">
        <Plus size={24} strokeWidth={2.2} />
      </button>
      <PhoneTabBar current="bots" onBots={() => setFilter("all")} onInbox={() => { onClose(); openInbox(); }} onTeam={() => { onClose(); dispatch({ type: "showTeamMap" }); }}
        onSettings={() => dispatch({ type: "toggleAppSettings", open: true })} />
    </section>
  );
}
