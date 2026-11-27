// LexeBot: this file is new, not part of OpenMausBot.
// LexeBot: dedicated in-app "Bugs & Änderungen" board where both users and bots record app bugs,
// bot/tool problems, and change requests — with live sync, filters, notes, and Markdown export.
import { useMemo, useState, type FormEvent } from "react";
import {
  AlertCircle,
  Bot as BotIcon,
  Bug,
  Check,
  CheckCircle2,
  ChevronLeft,
  Clock3,
  Copy,
  MessageSquarePlus,
  Plus,
  Search,
  Sparkles,
  Trash2,
  UserRound,
  X,
} from "lucide-react";

import {
  APP_FEEDBACK_LIMITS,
  formatAppFeedbackMarkdown,
  type AppFeedbackItem,
  type AppFeedbackKind,
  type AppFeedbackSeverity,
  type AppFeedbackStatus,
} from "../../shared/app-feedback";
import { appVersion } from "@/lib/app-links";
import { isAndroidAppShell } from "@/lib/android-notifications";
import { cn } from "@/lib/cn";
import { copyText } from "@/lib/copy-text";
import { activeLocale, t } from "@/lib/i18n";
import { useShowThreads } from "@/lib/thread-preferences";
import {
  addAppFeedbackNote,
  clearDoneAppFeedback,
  closeAppFeedbackPage,
  createAppFeedback,
  deleteAppFeedback,
  patchAppFeedback,
  useAppFeedbackBoard,
} from "@/lib/app-feedback";
import { openThread, useStore, type Bot } from "@/state/store";
import { BotAvatar } from "./Avatar";
import { ConfirmDialog } from "./ConfirmDialog";

type StatusFilter = "active" | AppFeedbackStatus | "all";
type SourceFilter = "all" | "bug" | "change" | "bot" | "user";

const AREA_PRESETS = ["Handy", "Desktop", "Chat", "Sprache", "Tools", "Design"] as const;

function currentPlatformLabel(): string {
  if (typeof window === "undefined") return "Browser";
  if (isAndroidAppShell()) return "Android";
  if (window.ogb?.platform === "darwin") return "macOS";
  if (window.ogb?.platform === "win32") return "Windows";
  if (window.ogb?.platform === "linux") return "Linux";
  if (/android/i.test(navigator.userAgent)) return "Android Web";
  if (/iphone|ipad/i.test(navigator.userAgent)) return "iOS Web";
  return "Browser";
}

function formatShortDate(at: number): string {
  if (!at) return "";
  try {
    return new Intl.DateTimeFormat(activeLocale(), {
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(at));
  } catch {
    return new Date(at).toLocaleString();
  }
}

export function AppFeedbackPage() {
  const { state, dispatch } = useStore();
  const showThreads = useShowThreads();
  const { board, loading, error } = useAppFeedbackBoard(state.connected);
  const items = board?.items ?? [];

  const [composerOpen, setComposerOpen] = useState(false);
  const [kind, setKind] = useState<AppFeedbackKind>("bug");
  const [severity, setSeverity] = useState<AppFeedbackSeverity>("normal");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [area, setArea] = useState("");
  const [selectedBotId, setSelectedBotId] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const [statusFilter, setStatusFilter] = useState<StatusFilter>("active");
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>("all");
  const [query, setQuery] = useState("");
  const [copied, setCopied] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [confirmClearDone, setConfirmClearDone] = useState(false);
  const [clearingDone, setClearingDone] = useState(false);
  const [noteOpenId, setNoteOpenId] = useState<string | null>(null);
  const [noteDraft, setNoteDraft] = useState("");

  const visibleBots = useMemo(() => state.bots.filter((bot) => !bot.hidden), [state.bots]);
  const botsById = useMemo(() => new Map(state.bots.map((bot) => [bot.id, bot])), [state.bots]);

  const activeCount = (board?.openCount ?? 0) + (board?.inProgressCount ?? 0);
  const doneCount = board?.doneCount ?? 0;

  const filtered = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase();
    return items.filter((item) => {
      if (statusFilter === "active" && item.status === "done") return false;
      if (statusFilter !== "active" && statusFilter !== "all" && item.status !== statusFilter) return false;
      if (sourceFilter === "bug" && item.kind !== "bug" && item.kind !== "bot_issue") return false;
      if (sourceFilter === "change" && item.kind !== "change") return false;
      if (sourceFilter === "bot" && item.source !== "bot") return false;
      if (sourceFilter === "user" && item.source !== "user") return false;
      if (!needle) return true;
      const haystack = [item.title, item.description, item.area, item.author, item.botName, ...item.notes.map((n) => n.text)]
        .filter(Boolean)
        .join(" ")
        .toLocaleLowerCase();
      return haystack.includes(needle);
    });
  }, [items, statusFilter, sourceFilter, query]);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const cleanTitle = title.trim();
    if (!cleanTitle || submitting) return;
    setSubmitting(true);
    setSubmitError(null);
    const chosenBot = selectedBotId ? botsById.get(selectedBotId) : undefined;
    try {
      await createAppFeedback({
        kind,
        severity,
        title: cleanTitle,
        description: description.trim() || undefined,
        area: area.trim() || undefined,
        ...(chosenBot ? { botId: chosenBot.id, botName: chosenBot.name } : {}),
        platform: currentPlatformLabel(),
        appVersion: appVersion() ?? undefined,
      });
      setTitle("");
      setDescription("");
      setArea("");
      setSelectedBotId("");
      setSeverity("normal");
      setComposerOpen(false);
    } catch (cause) {
      setSubmitError(cause instanceof Error ? cause.message : t("appFeedback.saveFailed"));
    } finally {
      setSubmitting(false);
    }
  };

  const handleStatus = async (item: AppFeedbackItem, next: AppFeedbackStatus) => {
    if (item.status === next || busyId) return;
    setBusyId(item.id);
    setActionError(null);
    try {
      await patchAppFeedback(item.id, { status: next });
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : t("appFeedback.saveFailed"));
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (id: string) => {
    if (busyId) return;
    setBusyId(id);
    setActionError(null);
    try {
      await deleteAppFeedback(id);
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : t("appFeedback.saveFailed"));
    } finally {
      setBusyId(null);
    }
  };

  const handleAddNote = async (id: string) => {
    const text = noteDraft.trim();
    if (!text || busyId) return;
    setBusyId(id);
    setActionError(null);
    try {
      await addAppFeedbackNote(id, text);
      setNoteDraft("");
      setNoteOpenId(null);
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : t("appFeedback.saveFailed"));
    } finally {
      setBusyId(null);
    }
  };

  const handleClearDone = async () => {
    if (clearingDone) return;
    setClearingDone(true);
    setActionError(null);
    try {
      await clearDoneAppFeedback();
      setConfirmClearDone(false);
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : t("appFeedback.saveFailed"));
      setConfirmClearDone(false);
    } finally {
      setClearingDone(false);
    }
  };

  const handleCopyMarkdown = () => {
    void copyText(formatAppFeedbackMarkdown(items)).then((ok) => {
      if (!ok) return;
      setCopied(true);
      setTimeout(() => setCopied(false), 2_500);
    });
  };

  const openBotThreadFromItem = (item: AppFeedbackItem) => {
    if (!item.botId || !item.threadId) return;
    closeAppFeedbackPage();
    openThread(dispatch, { botId: item.botId, threadId: item.threadId }, state, showThreads);
  };

  const showComposer = composerOpen || (!loading && items.length === 0);

  return (
    <main data-app-feedback-page="" className="flex h-full min-h-0 min-w-0 flex-1 flex-col bg-app text-ink">
      <header className="sticky top-0 z-10 flex flex-wrap items-center gap-2 border-b border-hairline/70 bg-app/90 px-4 pb-3 pt-[max(env(safe-area-inset-top),14px)] backdrop-blur-xl md:px-6">
        <button
          type="button"
          onClick={() => closeAppFeedbackPage()}
          aria-label={t("lexePhone.back")}
          className="flex size-9 shrink-0 items-center justify-center rounded-full text-ink-secondary hover:bg-raised hover:text-ink active:bg-ink/[0.08]"
        >
          <ChevronLeft size={20} aria-hidden="true" />
        </button>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h1 className="truncate text-[19px] font-semibold tracking-[-0.015em] text-ink md:text-[21px]">
              {t("appFeedback.title")}
            </h1>
            {activeCount > 0 && (
              <span className="rounded-full bg-accent/15 px-2 py-0.5 text-[12px] font-semibold tabular-nums text-accent-text">
                {activeCount}
              </span>
            )}
          </div>
          <p className="truncate text-[12.5px] text-ink-secondary">
            {t("appFeedback.subtitle")}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {activeCount > 0 && (
            <button
              type="button"
              onClick={handleCopyMarkdown}
              className="ui-button ui-button-sm flex items-center gap-1.5"
              title={t("appFeedback.copyOpenHint")}
            >
              {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
              <span className="max-sm:hidden">{t(copied ? "appFeedback.copied" : "appFeedback.copyOpen")}</span>
            </button>
          )}
          <button
            type="button"
            data-feedback-new=""
            onClick={() => setComposerOpen((open) => !open)}
            className="flex h-9 items-center gap-1.5 rounded-full bg-accent px-3.5 text-[13px] font-medium text-accent-ink shadow-sm transition-opacity hover:brightness-110 active:opacity-85"
          >
            {composerOpen ? <X size={15} aria-hidden="true" /> : <Plus size={15} aria-hidden="true" />}
            <span>{t(composerOpen ? "common.close" : "appFeedback.newEntry")}</span>
          </button>
        </div>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-[max(env(safe-area-inset-bottom),24px)] pt-4 md:px-6">
        <div className="mx-auto flex w-full max-w-[820px] flex-col gap-4">
          {showComposer && (
            <form
              data-feedback-form=""
              onSubmit={(event) => void handleSubmit(event)}
              className="rounded-2xl border border-hairline bg-card p-4 shadow-sm"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label={t("appFeedback.kind.label")}>
                  {([
                    { id: "bug", label: t("appFeedback.kind.bug"), Icon: Bug, activeCls: "bg-danger/15 text-danger border-danger/40" },
                    { id: "change", label: t("appFeedback.kind.change"), Icon: Sparkles, activeCls: "bg-accent/15 text-accent-text border-accent/40" },
                    { id: "bot_issue", label: t("appFeedback.kind.botIssue"), Icon: BotIcon, activeCls: "bg-warning/15 text-warning border-warning/40" },
                  ] as const).map(({ id, label, Icon, activeCls }) => (
                    <button
                      key={id}
                      type="button"
                      role="radio"
                      aria-checked={kind === id}
                      onClick={() => setKind(id)}
                      className={cn(
                        "flex h-8 items-center gap-1.5 rounded-full border px-3 text-[13px] font-medium transition-colors",
                        kind === id ? activeCls : "border-hairline bg-inset text-ink-secondary hover:text-ink",
                      )}
                    >
                      <Icon size={14} aria-hidden="true" />
                      {label}
                    </button>
                  ))}
                </div>
                <div className="flex items-center gap-1" role="radiogroup" aria-label={t("appFeedback.severity.label")}>
                  {(["normal", "important", "critical"] as const).map((level) => (
                    <button
                      key={level}
                      type="button"
                      role="radio"
                      aria-checked={severity === level}
                      onClick={() => setSeverity(level)}
                      className={cn(
                        "h-7 rounded-full px-2.5 text-[12px] font-medium transition-colors",
                        severity === level
                          ? level === "critical"
                            ? "bg-danger text-white"
                            : level === "important"
                              ? "bg-warning/20 text-warning"
                              : "bg-ink text-app"
                          : "bg-ink/[0.06] text-ink-secondary hover:text-ink",
                      )}
                    >
                      {t(`appFeedback.severity.${level}`)}
                    </button>
                  ))}
                </div>
              </div>

              <input
                data-feedback-title=""
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                maxLength={APP_FEEDBACK_LIMITS.titleMax}
                placeholder={t(
                  kind === "change"
                    ? "appFeedback.titlePlaceholderChange"
                    : kind === "bot_issue"
                      ? "appFeedback.titlePlaceholderBot"
                      : "appFeedback.titlePlaceholderBug",
                )}
                aria-label={t("appFeedback.titleField")}
                required
                className="mt-3 w-full rounded-xl border border-hairline/70 bg-inset px-3.5 py-2.5 text-[15px] text-ink placeholder:text-ink-tertiary focus:border-accent-border focus:outline-none"
              />

              <textarea
                data-feedback-description=""
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                maxLength={APP_FEEDBACK_LIMITS.descriptionMax}
                rows={3}
                placeholder={t("appFeedback.descriptionPlaceholder")}
                aria-label={t("appFeedback.descriptionField")}
                className="mt-2.5 w-full resize-y rounded-xl border border-hairline/70 bg-inset px-3.5 py-2.5 text-[14px] leading-relaxed text-ink placeholder:text-ink-tertiary focus:border-accent-border focus:outline-none"
              />

              <div className="mt-2.5 flex flex-wrap items-center gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  {AREA_PRESETS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setArea((prev) => (prev === preset ? "" : preset))}
                      className={cn(
                        "h-7 rounded-full px-2.5 text-[12px] transition-colors",
                        area === preset ? "bg-ink font-medium text-app" : "bg-ink/[0.06] text-ink-secondary hover:text-ink",
                      )}
                    >
                      {preset}
                    </button>
                  ))}
                  <input
                    value={area}
                    onChange={(event) => setArea(event.target.value)}
                    maxLength={APP_FEEDBACK_LIMITS.areaMax}
                    placeholder={t("appFeedback.areaPlaceholder")}
                    aria-label={t("appFeedback.areaField")}
                    className="h-7 w-28 rounded-full border border-hairline/60 bg-inset px-2.5 text-[12px] text-ink placeholder:text-ink-tertiary focus:border-accent-border focus:outline-none"
                  />
                </div>
                {visibleBots.length > 0 && (
                  <select
                    value={selectedBotId}
                    onChange={(event) => setSelectedBotId(event.target.value)}
                    aria-label={t("appFeedback.botField")}
                    className="h-7 rounded-full border border-hairline/60 bg-inset px-2.5 text-[12px] text-ink-secondary focus:border-accent-border focus:outline-none"
                  >
                    <option value="">{t("appFeedback.botOptional")}</option>
                    {visibleBots.map((bot) => (
                      <option key={bot.id} value={bot.id}>{bot.name}</option>
                    ))}
                  </select>
                )}
              </div>

              {submitError && (
                <p role="alert" className="mt-2 text-[13px] text-danger">{submitError}</p>
              )}

              <div className="mt-3 flex items-center justify-between gap-2">
                <span className="text-[12px] text-ink-tertiary">
                  {t("appFeedback.botHint")}
                </span>
                <button
                  type="submit"
                  disabled={!title.trim() || submitting}
                  className="rounded-full bg-accent px-4 py-1.5 text-[13.5px] font-medium text-accent-ink transition-opacity hover:brightness-110 disabled:opacity-50"
                >
                  {t(submitting ? "appFeedback.saving" : "appFeedback.submit")}
                </button>
              </div>
            </form>
          )}

          {/* Filters + Search */}
          <div className="flex flex-col gap-2.5">
            <div className="flex flex-wrap items-center gap-1.5">
              {([
                { id: "active", label: t("appFeedback.status.active"), count: activeCount },
                { id: "open", label: t("appFeedback.status.open"), count: board?.openCount ?? 0 },
                { id: "in_progress", label: t("appFeedback.status.inProgress"), count: board?.inProgressCount ?? 0 },
                { id: "done", label: t("appFeedback.status.done"), count: doneCount },
                { id: "all", label: t("appFeedback.filter.all"), count: items.length },
              ] as const).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  aria-pressed={statusFilter === tab.id}
                  onClick={() => setStatusFilter(tab.id)}
                  className={cn(
                    "flex h-8 items-center gap-1.5 rounded-full px-3 text-[13px] transition-colors",
                    statusFilter === tab.id ? "bg-ink font-semibold text-app" : "bg-ink/[0.06] text-ink-secondary hover:text-ink",
                  )}
                >
                  <span>{tab.label}</span>
                  <span className={cn("text-[11px] tabular-nums", statusFilter === tab.id ? "opacity-80" : "text-ink-tertiary")}>
                    {tab.count}
                  </span>
                </button>
              ))}
              {doneCount > 0 && (
                <button
                  type="button"
                  onClick={() => setConfirmClearDone(true)}
                  className="ms-auto text-[12px] text-ink-secondary hover:text-ink hover:underline"
                >
                  {t("appFeedback.clearDone")}
                </button>
              )}
            </div>

            {actionError && (
              <p role="alert" className="rounded-xl border border-danger/30 bg-danger/10 px-3 py-2 text-[13px] text-danger">
                {actionError}
              </p>
            )}

            <div className="flex flex-wrap items-center gap-2">
              <div className="flex flex-wrap gap-1.5">
                {([
                  { id: "all", label: t("appFeedback.filter.all") },
                  { id: "bug", label: t("appFeedback.filter.bugs") },
                  { id: "change", label: t("appFeedback.filter.changes") },
                  { id: "bot", label: t("appFeedback.filter.fromBots") },
                  { id: "user", label: t("appFeedback.filter.fromUsers") },
                ] as const).map((chip) => (
                  <button
                    key={chip.id}
                    type="button"
                    aria-pressed={sourceFilter === chip.id}
                    onClick={() => setSourceFilter(chip.id)}
                    className={cn(
                      "h-7 rounded-full border px-2.5 text-[12px] transition-colors",
                      sourceFilter === chip.id
                        ? "border-accent/40 bg-accent/15 font-medium text-accent-text"
                        : "border-hairline/70 bg-transparent text-ink-secondary hover:text-ink",
                    )}
                  >
                    {chip.label}
                  </button>
                ))}
              </div>
              <div className="flex h-8 min-w-[180px] flex-1 items-center gap-2 rounded-full border border-hairline/70 bg-inset px-3 text-ink-secondary focus-within:border-accent-border">
                <Search size={14} aria-hidden="true" className="shrink-0" />
                <input
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder={t("appFeedback.searchPlaceholder")}
                  aria-label={t("appFeedback.searchPlaceholder")}
                  className="min-w-0 flex-1 bg-transparent text-[13px] text-ink placeholder:text-ink-tertiary focus:outline-none"
                />
                {query && (
                  <button type="button" onClick={() => setQuery("")} aria-label={t("sidebar.searchClose")} className="text-ink-tertiary hover:text-ink">
                    <X size={13} aria-hidden="true" />
                  </button>
                )}
              </div>
            </div>
          </div>

          {error && (
            <div role="alert" className="rounded-xl border border-danger/30 bg-danger/10 px-3.5 py-2.5 text-[13px] text-danger">
              {error}
            </div>
          )}

          {loading ? (
            <div className="py-12 text-center text-[14px] text-ink-secondary">{t("appFeedback.loading")}</div>
          ) : filtered.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-hairline/80 px-6 py-10 text-center">
              <p className="text-[15px] font-medium text-ink">
                {items.length === 0 ? t("appFeedback.emptyTitle") : t("appFeedback.emptyFilter")}
              </p>
              <p className="mt-1 text-[13px] text-ink-secondary">
                {t("appFeedback.emptyHint")}
              </p>
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              {filtered.map((item) => {
                const bot: Bot | undefined = item.botId ? botsById.get(item.botId) : undefined;
                const noteOpen = noteOpenId === item.id;
                return (
                  <article
                    key={item.id}
                    data-feedback-item={item.id}
                    className={cn(
                      "rounded-2xl border border-hairline bg-card p-3.5 transition-opacity md:p-4",
                      item.status === "done" && "opacity-75",
                    )}
                  >
                    <div className="flex flex-wrap items-center gap-1.5 text-[12px]">
                      <KindBadge kind={item.kind} />
                      {item.severity !== "normal" && <SeverityBadge severity={item.severity} />}
                      {item.area && (
                        <span className="rounded-full bg-ink/[0.06] px-2 py-0.5 text-[11.5px] text-ink-secondary">
                          {item.area}
                        </span>
                      )}
                      <span className="inline-flex items-center gap-1 rounded-full bg-ink/[0.05] px-2 py-0.5 text-[11.5px] text-ink-secondary">
                        {item.source === "bot" ? (
                          bot ? <BotAvatar bot={bot} size={14} animated={false} /> : <BotIcon size={12} aria-hidden="true" />
                        ) : (
                          <UserRound size={12} aria-hidden="true" />
                        )}
                        <span className="max-w-[140px] truncate">{item.botName || item.author}</span>
                      </span>
                      {(item.platform || item.appVersion) && (
                        <span className="text-[11.5px] text-ink-tertiary">
                          {[item.platform, item.appVersion ? `v${item.appVersion}` : ""].filter(Boolean).join(" · ")}
                        </span>
                      )}
                      <span className="ms-auto text-[11.5px] tabular-nums text-ink-tertiary">
                        {formatShortDate(item.updatedAt || item.createdAt)}
                      </span>
                    </div>

                    <h2 className={cn("mt-2 text-[15.5px] font-semibold leading-snug text-ink", item.status === "done" && "line-through")}>
                      {item.title}
                    </h2>

                    {item.description && (
                      <p dir="auto" className="mt-1 whitespace-pre-wrap break-words text-[13.5px] leading-relaxed text-ink-secondary">
                        {item.description}
                      </p>
                    )}

                    {item.notes.length > 0 && (
                      <div className="mt-2.5 flex flex-col gap-1.5 border-l-2 border-hairline pl-3">
                        {item.notes.map((note) => (
                          <div key={note.id} className="text-[12.5px] leading-relaxed text-ink-secondary">
                            <span className="font-medium text-ink">{note.author}</span>
                            <span className="mx-1.5 text-ink-tertiary">·</span>
                            <span className="text-[11.5px] text-ink-tertiary">{formatShortDate(note.at)}</span>
                            <p dir="auto" className="mt-0.5 whitespace-pre-wrap break-words">{note.text}</p>
                          </div>
                        ))}
                      </div>
                    )}

                    {noteOpen && (
                      <div className="mt-3 flex gap-2">
                        <input
                          value={noteDraft}
                          onChange={(event) => setNoteDraft(event.target.value)}
                          onKeyDown={(event) => {
                            if (event.key === "Enter" && !event.shiftKey) {
                              event.preventDefault();
                              void handleAddNote(item.id);
                            }
                          }}
                          placeholder={t("appFeedback.notePlaceholder")}
                          aria-label={t("appFeedback.notePlaceholder")}
                          autoFocus
                          className="min-w-0 flex-1 rounded-xl border border-hairline/70 bg-inset px-3 py-1.5 text-[13px] text-ink placeholder:text-ink-tertiary focus:border-accent-border focus:outline-none"
                        />
                        <button
                          type="button"
                          disabled={!noteDraft.trim() || busyId === item.id}
                          onClick={() => void handleAddNote(item.id)}
                          className="rounded-xl bg-accent px-3 py-1.5 text-[12.5px] font-medium text-accent-ink disabled:opacity-50"
                        >
                          {t("appFeedback.addNote")}
                        </button>
                      </div>
                    )}

                    <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-hairline/40 pt-2.5">
                      {([
                        { id: "open", label: t("appFeedback.status.open"), Icon: AlertCircle },
                        { id: "in_progress", label: t("appFeedback.status.inProgress"), Icon: Clock3 },
                        { id: "done", label: t("appFeedback.status.done"), Icon: CheckCircle2 },
                      ] as const).map(({ id, label, Icon }) => (
                        <button
                          key={id}
                          type="button"
                          disabled={busyId === item.id}
                          onClick={() => void handleStatus(item, id)}
                          className={cn(
                            "flex h-7 items-center gap-1 rounded-full px-2.5 text-[12px] transition-colors",
                            item.status === id
                              ? id === "done"
                                ? "bg-success/15 font-medium text-success"
                                : id === "in_progress"
                                  ? "bg-accent/15 font-medium text-accent-text"
                                  : "bg-ink font-medium text-app"
                              : "bg-ink/[0.05] text-ink-secondary hover:text-ink",
                          )}
                        >
                          <Icon size={12} aria-hidden="true" />
                          {label}
                        </button>
                      ))}

                      {item.botId && item.threadId && (
                        <button
                          type="button"
                          onClick={() => openBotThreadFromItem(item)}
                          className="flex h-7 items-center gap-1 rounded-full bg-ink/[0.05] px-2.5 text-[12px] text-accent-text hover:bg-ink/[0.09]"
                        >
                          {t("appFeedback.openThread")}
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => {
                          setNoteOpenId((prev) => (prev === item.id ? null : item.id));
                          setNoteDraft("");
                        }}
                        className="ms-auto flex h-7 items-center gap-1 rounded-full px-2.5 text-[12px] text-ink-secondary hover:bg-ink/[0.06] hover:text-ink"
                      >
                        <MessageSquarePlus size={13} aria-hidden="true" />
                        <span>{t("appFeedback.noteButton")}</span>
                      </button>

                      <button
                        type="button"
                        disabled={busyId === item.id}
                        onClick={() => void handleDelete(item.id)}
                        aria-label={t("appFeedback.delete")}
                        title={t("appFeedback.delete")}
                        className="flex size-7 items-center justify-center rounded-full text-ink-tertiary hover:bg-danger/10 hover:text-danger"
                      >
                        <Trash2 size={13} aria-hidden="true" />
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      </div>

      <ConfirmDialog
        open={confirmClearDone}
        title={t("appFeedback.clearDone")}
        body={`${doneCount} × ${t("appFeedback.status.done")}`}
        confirmLabel={t("appFeedback.clearDone")}
        pending={clearingDone}
        onCancel={() => { if (!clearingDone) setConfirmClearDone(false); }}
        onConfirm={() => void handleClearDone()}
      />
    </main>
  );
}

function KindBadge({ kind }: { kind: AppFeedbackKind }) {
  if (kind === "bug") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-danger/15 px-2 py-0.5 text-[11.5px] font-semibold text-danger">
        <Bug size={11} aria-hidden="true" />
        {t("appFeedback.kind.bug")}
      </span>
    );
  }
  if (kind === "bot_issue") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-warning/15 px-2 py-0.5 text-[11.5px] font-semibold text-warning">
        <BotIcon size={11} aria-hidden="true" />
        {t("appFeedback.kind.botIssue")}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-accent/15 px-2 py-0.5 text-[11.5px] font-semibold text-accent-text">
      <Sparkles size={11} aria-hidden="true" />
      {t("appFeedback.kind.change")}
    </span>
  );
}

function SeverityBadge({ severity }: { severity: AppFeedbackSeverity }) {
  return (
    <span
      className={cn(
        "rounded-full px-2 py-0.5 text-[11px] font-semibold",
        severity === "critical" ? "bg-danger text-white" : "bg-warning/20 text-warning",
      )}
    >
      {t(`appFeedback.severity.${severity}`)}
    </span>
  );
}
