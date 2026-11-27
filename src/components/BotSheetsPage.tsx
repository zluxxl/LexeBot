// LexeBot: this file is new, not part of OpenMausBot.
//
// Dedicated clean full-page "Notizblätter" workspace accessible directly from the sidebar:
// shows all bots' open points, important remarks, and Notion-style notes at a glance,
// plus 1-click switching into any individual bot's full editable Notion sheet.
import { useMemo, useState } from "react";
import {
  ArrowLeft,
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronRight,
  MessageSquare,
  NotebookText,
  Search,
  X,
} from "lucide-react";

import {
  emptyBotSheet,
  sheetHasContent,
  sortBotSheetOverview,
  sortOpenSheetItems,
  type BotSheetItem,
  type BotSheetOverviewEntry,
} from "../../shared/bot-sheet";
import { useCaptionChrome } from "@/components/DesktopCapabilities";
import {
  closeBotSheetsPage,
  runBotSheetAction,
  selectBotSheetsPageBot,
  useBotSheetsOverview,
  useBotSheetsPage,
} from "@/lib/bot-sheet";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { useShowThreads } from "@/lib/thread-preferences";
import { openBot, useStore, type Bot } from "@/state/store";
import { BotAvatar } from "./Avatar";
import {
  BotSheetDocument,
  formatSheetRelativeTime,
  sheetPriorityLabel,
  type SheetSaveState,
} from "./BotSheetDocument";
import { ChatMarkdown } from "./ChatMarkdown";

type OverviewFilter = "all" | "needs_user" | "important";

interface BotOverviewRow {
  bot: Bot;
  entry: BotSheetOverviewEntry;
  openItems: BotSheetItem[];
  filteredItems: BotSheetItem[];
  hasNotes: boolean;
  notesMatch: boolean;
}

function itemMatchesFilter(item: BotSheetItem, filter: OverviewFilter): boolean {
  if (filter === "needs_user") return item.priority === "needs_user";
  if (filter === "important") return item.priority === "needs_user" || item.priority === "important";
  return true;
}

function textMatchesQuery(text: string | undefined, needle: string): boolean {
  if (!needle) return true;
  return (text ?? "").toLowerCase().includes(needle);
}

export function BotSheetsPage() {
  const { dragProps } = useCaptionChrome();
  const { state, dispatch } = useStore();
  const showThreads = useShowThreads();
  const page = useBotSheetsPage();

  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<OverviewFilter>("all");
  const [quietBotsOpen, setQuietBotsOpen] = useState(false);
  const [saveState, setSaveState] = useState<SheetSaveState>("idle");
  const [busyItemId, setBusyItemId] = useState<string | null>(null);
  const [overviewError, setOverviewError] = useState<string | null>(null);

  const visibleBots = useMemo(
    () => state.bots.filter((candidate) => !candidate.hidden),
    [state.bots],
  );
  const botKey = useMemo(() => visibleBots.map((b) => b.id).join(","), [visibleBots]);
  const { overview, loading } = useBotSheetsOverview(true, botKey);

  const entriesByBot = useMemo(() => {
    const map = new Map<string, BotSheetOverviewEntry>();
    for (const entry of overview?.sheets ?? []) map.set(entry.botId, entry);
    return map;
  }, [overview]);

  const orderedBots = useMemo(() => {
    const wrapped = visibleBots.map((bot) => {
      const entry: BotSheetOverviewEntry = entriesByBot.get(bot.id) ?? {
        botId: bot.id,
        sheet: emptyBotSheet(),
        hash: "",
        openCount: 0,
        urgentCount: 0,
        needsUserCount: 0,
      };
      return { bot, entry, openCount: entry.openCount, urgentCount: entry.urgentCount, needsUserCount: entry.needsUserCount, sheet: entry.sheet };
    });
    return sortBotSheetOverview(wrapped);
  }, [visibleBots, entriesByBot]);

  const selectedBot = page.botId ? visibleBots.find((b) => b.id === page.botId) ?? null : null;
  const selectedEntry = selectedBot ? entriesByBot.get(selectedBot.id) ?? null : null;

  const needle = query.trim().toLowerCase();

  const overviewRows = useMemo<BotOverviewRow[]>(() => {
    return orderedBots.map(({ bot, entry }) => {
      const openItems = sortOpenSheetItems(entry.sheet.items);
      const botNameMatches = textMatchesQuery(bot.name, needle) || textMatchesQuery(entry.sheet.title, needle);
      const filteredItems = openItems.filter((item) => {
        if (!itemMatchesFilter(item, filter)) return false;
        if (!needle || botNameMatches) return true;
        return textMatchesQuery(item.title, needle) || textMatchesQuery(item.note, needle);
      });
      const hasNotes = entry.sheet.notes.trim().length > 0;
      const notesMatch = hasNotes && filter === "all" && (!needle || botNameMatches || textMatchesQuery(entry.sheet.notes, needle));
      return { bot, entry, openItems, filteredItems, hasNotes, notesMatch };
    });
  }, [orderedBots, filter, needle]);

  const activeRows = useMemo(
    () => overviewRows.filter((row) => row.filteredItems.length > 0 || row.notesMatch),
    [overviewRows],
  );
  const quietRows = useMemo(
    () => overviewRows.filter((row) => !sheetHasContent(row.entry.sheet)),
    [overviewRows],
  );

  const totalOpen = overview?.totalOpen ?? 0;
  const totalNeedsUser = overview?.totalNeedsUser ?? 0;
  const totalUrgent = overview?.totalUrgent ?? 0;

  const goToBotChat = (bot: Bot) => {
    closeBotSheetsPage();
    openBot(dispatch, bot, showThreads);
  };

  const toggleItemFromOverview = async (botId: string, item: BotSheetItem) => {
    setBusyItemId(item.id);
    setOverviewError(null);
    try {
      await runBotSheetAction(botId, { action: "toggle_item", id: item.id, done: !item.done });
    } catch {
      setOverviewError(t("botSheet.saveError"));
    } finally {
      setBusyItemId((current) => (current === item.id ? null : current));
    }
  };

  const saveHint =
    saveState === "saving" ? t("common.saving")
      : saveState === "saved" ? t("common.saved")
        : saveState === "error" ? t("botSheet.saveError") : "";

  return (
    <main
      data-bot-sheets-page=""
      aria-label={t("botSheet.page.navTitle")}
      className="relative flex h-full min-h-0 min-w-0 flex-1 flex-col bg-app text-ink"
    >
      {/* Top sticky page bar */}
      <header
        {...dragProps}
        className="flex min-h-[54px] shrink-0 flex-wrap items-center justify-between gap-3 border-b border-hairline/30 px-6 py-2.5 max-md:pl-14"
      >
        {selectedBot ? (
          <>
            <div className="flex min-w-0 items-center gap-2.5">
              <button
                type="button"
                data-bot-sheets-back=""
                onClick={() => selectBotSheetsPageBot(null)}
                className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[13px] font-medium text-ink-secondary transition-colors hover:bg-ink/[0.06] hover:text-ink"
              >
                <ArrowLeft size={14} aria-hidden="true" />
                <span>{t("botSheet.page.allBots")}</span>
              </button>
              <span aria-hidden="true" className="text-ink-tertiary/60">/</span>
              <div className="flex min-w-0 items-center gap-2">
                <BotAvatar bot={selectedBot} size={22} />
                <span className="truncate text-[14px] font-medium text-ink">{selectedBot.name}</span>
                {saveHint && (
                  <span
                    role="status"
                    aria-live="polite"
                    className={cn("text-[12px]", saveState === "error" ? "text-danger" : "text-ink-tertiary")}
                  >
                    · {saveHint}
                  </span>
                )}
              </div>
            </div>
            <button
              type="button"
              onClick={() => goToBotChat(selectedBot)}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-hairline/50 bg-card/70 px-3 py-1.5 text-[12.5px] font-medium text-ink-secondary transition-colors hover:bg-raised hover:text-ink"
            >
              <MessageSquare size={13} aria-hidden="true" />
              <span>{t("botSheet.page.openChat")}</span>
            </button>
          </>
        ) : (
          <>
            <div className="flex min-w-0 items-center gap-2.5">
              <NotebookText size={17} aria-hidden="true" className="shrink-0 text-ink-secondary" />
              <h1 className="truncate text-[15px] font-semibold tracking-tight text-ink">
                {t("botSheet.page.navTitle")}
              </h1>
              {overviewError && (
                <span role="alert" className="text-[12px] text-danger">
                  · {overviewError}
                </span>
              )}
              {totalOpen > 0 && (
                <span className="hidden items-center gap-1.5 text-[12.5px] text-ink-tertiary sm:inline-flex">
                  <span aria-hidden="true">·</span>
                  <span>{t("botSheet.meta.openCount", { count: totalOpen })}</span>
                  {totalNeedsUser > 0 && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-medium text-accent">
                        {t("botSheet.page.needsUserSummary", { count: totalNeedsUser })}
                      </span>
                    </>
                  )}
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <label className="flex h-8 w-[190px] items-center gap-2 rounded-full border border-hairline/40 bg-inset/60 px-3 focus-within:border-accent/50 sm:w-[220px]">
                <Search size={13} aria-hidden="true" className="shrink-0 text-ink-tertiary" />
                <input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={t("botSheet.page.searchPlaceholder")}
                  aria-label={t("botSheet.page.searchPlaceholder")}
                  className="min-w-0 flex-1 bg-transparent text-[12.5px] text-ink outline-none placeholder:text-ink-tertiary [&::-webkit-search-cancel-button]:hidden"
                />
                {query && (
                  <button
                    type="button"
                    aria-label={t("sidebar.searchClose")}
                    onClick={() => setQuery("")}
                    className="text-ink-tertiary hover:text-ink"
                  >
                    <X size={12} aria-hidden="true" />
                  </button>
                )}
              </label>

              {totalOpen > 0 && (
                <div className="flex items-center gap-1 rounded-full bg-ink/[0.04] p-0.5 ring-1 ring-hairline/30">
                  <button
                    type="button"
                    onClick={() => setFilter("all")}
                    className={cn(
                      "rounded-full px-2.5 py-1 text-[11.5px] font-medium transition-colors",
                      filter === "all" ? "bg-card text-ink shadow-xs" : "text-ink-tertiary hover:text-ink-secondary",
                    )}
                  >
                    {t("botSheet.filter.all")}
                  </button>
                  {totalNeedsUser > 0 && (
                    <button
                      type="button"
                      onClick={() => setFilter("needs_user")}
                      className={cn(
                        "rounded-full px-2.5 py-1 text-[11.5px] font-medium transition-colors",
                        filter === "needs_user" ? "bg-accent/18 text-accent" : "text-ink-tertiary hover:text-ink-secondary",
                      )}
                    >
                      {t("botSheet.page.filterNeedsUser", { count: totalNeedsUser })}
                    </button>
                  )}
                  {totalUrgent > 0 && (
                    <button
                      type="button"
                      onClick={() => setFilter("important")}
                      className={cn(
                        "rounded-full px-2.5 py-1 text-[11.5px] font-medium transition-colors",
                        filter === "important" ? "bg-warning/18 text-warning" : "text-ink-tertiary hover:text-ink-secondary",
                      )}
                    >
                      {t("botSheet.filter.important", { count: totalUrgent })}
                    </button>
                  )}
                </div>
              )}
            </div>
          </>
        )}
      </header>

      {/* Clean horizontal bot selector strip */}
      <nav
        aria-label={t("botSheet.page.botStripAria")}
        className="flex shrink-0 items-center gap-1.5 overflow-x-auto border-b border-hairline/25 px-6 py-2"
      >
        <button
          type="button"
          data-bot-sheets-tab="all"
          aria-current={selectedBot === null ? "page" : undefined}
          onClick={() => selectBotSheetsPageBot(null)}
          className={cn(
            "inline-flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1.5 text-[12.5px] font-medium transition-colors",
            selectedBot === null
              ? "bg-ink text-app"
              : "text-ink-secondary hover:bg-ink/[0.06] hover:text-ink",
          )}
        >
          <span>{t("botSheet.page.allBots")}</span>
          {totalOpen > 0 && (
            <span
              className={cn(
                "rounded-full px-1.5 text-[11px] tabular-nums leading-4",
                selectedBot === null ? "bg-app/20 text-app" : "bg-ink/[0.09] text-ink-secondary",
              )}
            >
              {totalOpen}
            </span>
          )}
        </button>

        {orderedBots.map(({ bot, entry }) => {
          const active = selectedBot?.id === bot.id;
          return (
            <button
              key={bot.id}
              type="button"
              data-bot-sheets-tab={bot.id}
              aria-current={active ? "page" : undefined}
              onClick={() => selectBotSheetsPageBot(bot.id)}
              className={cn(
                "inline-flex shrink-0 items-center gap-2 rounded-full px-2.5 py-1 text-[12.5px] font-medium transition-colors",
                active
                  ? "bg-raised text-ink ring-1 ring-hairline/60"
                  : "text-ink-secondary hover:bg-ink/[0.05] hover:text-ink",
              )}
            >
              <BotAvatar bot={bot} size={18} />
              <span className="max-w-[140px] truncate">{bot.name}</span>
              {entry.openCount > 0 && (
                <span
                  className={cn(
                    "rounded-full px-1.5 text-[10.5px] font-semibold tabular-nums leading-4",
                    entry.needsUserCount > 0
                      ? "bg-accent/18 text-accent"
                      : entry.urgentCount > 0
                        ? "bg-warning/18 text-warning"
                        : "bg-ink/[0.09] text-ink-secondary",
                  )}
                >
                  {entry.openCount}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* Main scrollable page body */}
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-y-contain">
        {selectedBot ? (
          <BotSheetDocument
            key={selectedBot.id}
            bot={selectedBot}
            initialData={selectedEntry}
            maxWidthClass="max-w-[760px]"
            onSaveStateChange={setSaveState}
          />
        ) : (
          <div className="mx-auto flex w-full max-w-[880px] flex-col px-6 pb-16 pt-7">
            <div className="mb-6">
              <h2 className="text-[24px] font-semibold leading-tight tracking-tight text-ink">
                {t("botSheet.page.heading")}
              </h2>
              <p className="mt-1 text-[13.5px] text-ink-secondary">
                {t("botSheet.page.subtitle")}
              </p>
            </div>

            {loading ? (
              <div className="flex flex-col gap-4">
                <div className="h-36 animate-pulse rounded-2xl bg-ink/[0.04]" />
                <div className="h-32 animate-pulse rounded-2xl bg-ink/[0.035]" />
              </div>
            ) : activeRows.length > 0 ? (
              <div className="flex flex-col gap-5">
                {activeRows.map(({ bot, entry, filteredItems, notesMatch }) => {
                  const title = entry.sheet.title?.trim();
                  const when = entry.sheet.updatedAt ? formatSheetRelativeTime(entry.sheet.updatedAt) : "";
                  return (
                    <section
                      key={bot.id}
                      data-bot-sheet-card={bot.id}
                      aria-label={bot.name}
                      className="rounded-2xl border border-hairline/40 bg-card/45 transition-colors hover:border-hairline/65"
                    >
                      {/* Clean bot header */}
                      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-hairline/25 px-5 py-3.5">
                        <button
                          type="button"
                          onClick={() => selectBotSheetsPageBot(bot.id)}
                          className="group flex min-w-0 items-center gap-3 text-left"
                        >
                          <BotAvatar bot={bot} size={30} />
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                              <span className="text-[15px] font-semibold text-ink group-hover:text-accent">
                                {bot.name}
                              </span>
                              {title && (
                                <span className="truncate text-[13px] text-ink-secondary">
                                  · {title}
                                </span>
                              )}
                            </div>
                            <div className="flex flex-wrap items-center gap-x-2 text-[12px] text-ink-tertiary">
                              <span>
                                {entry.openCount > 0
                                  ? t("botSheet.meta.openCount", { count: entry.openCount })
                                  : t("botSheet.meta.allClear")}
                              </span>
                              {when && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span>
                                    {t(entry.sheet.updatedBy === "bot" ? "botSheet.meta.byBot" : "botSheet.meta.byUser", {
                                      name: bot.name,
                                      when,
                                    })}
                                  </span>
                                </>
                              )}
                            </div>
                          </div>
                        </button>

                        <div className="flex shrink-0 items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => selectBotSheetsPageBot(bot.id)}
                            className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[12px] font-medium text-ink-secondary transition-colors hover:bg-ink/[0.06] hover:text-ink"
                          >
                            <span>{t("botSheet.page.openSheet")}</span>
                            <ArrowUpRight size={13} aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            onClick={() => goToBotChat(bot)}
                            className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[12px] font-medium text-ink-tertiary transition-colors hover:bg-ink/[0.06] hover:text-ink"
                          >
                            <MessageSquare size={12.5} aria-hidden="true" />
                            <span>{t("botSheet.page.chatShort")}</span>
                          </button>
                        </div>
                      </div>

                      {/* All open points for this bot */}
                      {filteredItems.length > 0 && (
                        <div className="flex flex-col gap-0.5 px-3 py-2.5">
                          {filteredItems.map((item) => {
                            const busy = busyItemId === item.id;
                            return (
                              <div
                                key={item.id}
                                data-overview-item={item.id}
                                className={cn(
                                  "flex items-start gap-2.5 rounded-xl px-2.5 py-2 transition-colors hover:bg-ink/[0.035]",
                                  item.priority === "needs_user" && "bg-accent/[0.05] hover:bg-accent/[0.08]",
                                )}
                              >
                                <button
                                  type="button"
                                  role="checkbox"
                                  aria-checked={item.done}
                                  disabled={busy}
                                  aria-label={t("botSheet.item.completeAria", { title: item.title })}
                                  onClick={() => void toggleItemFromOverview(bot.id, item)}
                                  className={cn(
                                    "mt-0.5 flex size-[18px] shrink-0 items-center justify-center rounded-[5px] border transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus disabled:opacity-50",
                                    item.priority === "needs_user"
                                      ? "border-accent/70 bg-transparent hover:bg-accent/10"
                                      : "border-hairline bg-transparent hover:border-ink-secondary",
                                  )}
                                >
                                  {item.done && <Check size={12} strokeWidth={2.75} aria-hidden="true" />}
                                </button>
                                <div className="min-w-0 flex-1">
                                  <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                                    <span
                                      dir="auto"
                                      className={cn(
                                        "text-[14px] leading-snug [overflow-wrap:anywhere]",
                                        item.priority === "normal" ? "text-ink" : "font-medium text-ink",
                                      )}
                                    >
                                      {item.title}
                                    </span>
                                    {item.priority !== "normal" && (
                                      <span
                                        className={cn(
                                          "inline-flex shrink-0 items-center rounded-full px-1.5 py-[1px] text-[10.5px] font-medium leading-4",
                                          item.priority === "needs_user" ? "bg-accent/15 text-accent" : "bg-warning/15 text-warning",
                                        )}
                                      >
                                        {sheetPriorityLabel(item.priority)}
                                      </span>
                                    )}
                                  </div>
                                  {item.note && (
                                    <p
                                      dir="auto"
                                      className="mt-0.5 whitespace-pre-wrap text-[12.5px] leading-relaxed text-ink-secondary [overflow-wrap:anywhere]"
                                    >
                                      {item.note}
                                    </p>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}

                      {/* Free Notion-style notes / remarks preview */}
                      {notesMatch && (
                        <div
                          className={cn(
                            "px-5 py-4",
                            filteredItems.length > 0 && "border-t border-hairline/25",
                          )}
                        >
                          <div className="mb-2 text-[11px] font-semibold uppercase tracking-[0.06em] text-ink-tertiary">
                            {t("botSheet.page.notesLabel")}
                          </div>
                          <div className="text-[14px] leading-[1.6] text-ink">
                            <ChatMarkdown text={entry.sheet.notes} />
                          </div>
                        </div>
                      )}
                    </section>
                  );
                })}
              </div>
            ) : (
              <div className="rounded-2xl border border-dashed border-hairline/55 px-6 py-12 text-center">
                <NotebookText size={24} aria-hidden="true" className="mx-auto text-ink-tertiary" />
                <p className="mt-3 text-[15px] font-medium text-ink">
                  {needle || filter !== "all" ? t("botSheet.page.noMatch") : t("botSheet.page.emptyTitle")}
                </p>
                <p className="mx-auto mt-1 max-w-md text-[13px] leading-relaxed text-ink-secondary">
                  {needle || filter !== "all" ? t("botSheet.page.noMatchHint") : t("botSheet.page.emptyHint")}
                </p>
                {!needle && filter === "all" && visibleBots.length > 0 && (
                  <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
                    {visibleBots.slice(0, 6).map((bot) => (
                      <button
                        key={bot.id}
                        type="button"
                        onClick={() => selectBotSheetsPageBot(bot.id)}
                        className="inline-flex items-center gap-2 rounded-full border border-hairline/50 bg-card/70 px-3 py-1.5 text-[12.5px] font-medium text-ink-secondary transition-colors hover:bg-raised hover:text-ink"
                      >
                        <BotAvatar bot={bot} size={18} />
                        <span>{bot.name}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Quiet collapsible row for bots without open points/notes */}
            {!needle && filter === "all" && activeRows.length > 0 && quietRows.length > 0 && (
              <div className="mt-6">
                <button
                  type="button"
                  onClick={() => setQuietBotsOpen((open) => !open)}
                  className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-[12.5px] font-medium text-ink-tertiary transition-colors hover:bg-ink/[0.04] hover:text-ink-secondary"
                >
                  {quietBotsOpen ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronRight size={14} aria-hidden="true" />}
                  <span>{t("botSheet.page.quietBots", { count: quietRows.length })}</span>
                </button>
                {quietBotsOpen && (
                  <div className="mt-2 flex flex-wrap gap-2 px-1">
                    {quietRows.map(({ bot }) => (
                      <button
                        key={bot.id}
                        type="button"
                        onClick={() => selectBotSheetsPageBot(bot.id)}
                        className="inline-flex items-center gap-2 rounded-full border border-hairline/40 bg-card/50 px-3 py-1.5 text-[12.5px] font-medium text-ink-secondary transition-colors hover:bg-raised hover:text-ink"
                      >
                        <BotAvatar bot={bot} size={18} />
                        <span>{bot.name}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </main>
  );
}
