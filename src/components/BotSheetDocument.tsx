// LexeBot: this file is new, not part of OpenMausBot.
//
// Reusable Notion-style document body for a single bot's focus sheet: editable page title,
// interactive open/important checklist, collapsible done section, and Markdown notes with live sync.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronRight,
  Flag,
  NotebookText,
  Pencil,
  Plus,
  Trash2,
} from "lucide-react";

import {
  BOT_SHEET_PRIORITIES,
  emptyBotSheet,
  sortDoneSheetItems,
  sortOpenSheetItems,
  type BotSheet,
  type BotSheetItem,
  type BotSheetPriority,
  type BotSheetResponse,
} from "../../shared/bot-sheet";
import {
  fetchBotSheet,
  runBotSheetAction,
  saveBotSheetNotes,
} from "@/lib/bot-sheet";
import { cn } from "@/lib/cn";
import { activeLocale, t } from "@/lib/i18n";
import { listenLiveFrames } from "@/lib/live-events";
import type { Bot } from "@/state/store";
import { ChatMarkdown } from "./ChatMarkdown";

const AUTOSAVE_MS = 700;
const SAVED_BADGE_MS = 1_400;

export type SheetSaveState = "idle" | "saving" | "saved" | "error";

export function formatSheetRelativeTime(at: number): string {
  if (!at || !Number.isFinite(at)) return "";
  const seconds = Math.max(0, Math.round((Date.now() - at) / 1000));
  if (seconds < 45) return t("botSheet.time.justNow");
  const format = new Intl.RelativeTimeFormat(activeLocale(), { numeric: "auto" });
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return format.format(-minutes, "minute");
  const hours = Math.round(minutes / 60);
  if (hours < 24) return format.format(-hours, "hour");
  return format.format(-Math.round(hours / 24), "day");
}

export function sheetPriorityLabel(priority: BotSheetPriority): string {
  if (priority === "needs_user") return t("botSheet.priority.needsUser");
  if (priority === "important") return t("botSheet.priority.important");
  return t("botSheet.priority.normal");
}

export function nextSheetPriority(current: BotSheetPriority): BotSheetPriority {
  const index = BOT_SHEET_PRIORITIES.indexOf(current);
  return BOT_SHEET_PRIORITIES[(index + 1) % BOT_SHEET_PRIORITIES.length]!;
}

export function PriorityPills({ value, onChange }: { value: BotSheetPriority; onChange: (next: BotSheetPriority) => void }) {
  return (
    <div className="flex flex-wrap items-center gap-1" role="radiogroup" aria-label={t("botSheet.priority.label")}>
      {BOT_SHEET_PRIORITIES.map((option) => {
        const active = value === option;
        return (
          <button
            key={option}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => onChange(option)}
            className={cn(
              "rounded-full px-2 py-0.5 text-[11px] font-medium transition-colors",
              active
                ? option === "needs_user"
                  ? "bg-accent/20 text-accent ring-1 ring-accent/40"
                  : option === "important"
                    ? "bg-warning/20 text-warning ring-1 ring-warning/40"
                    : "bg-ink/12 text-ink ring-1 ring-ink/20"
                : "text-ink-tertiary hover:bg-ink/[0.06] hover:text-ink-secondary",
            )}
          >
            {sheetPriorityLabel(option)}
          </button>
        );
      })}
    </div>
  );
}

interface SheetItemRowProps {
  item: BotSheetItem;
  onToggle: (item: BotSheetItem) => void;
  onCyclePriority: (item: BotSheetItem) => void;
  onSaveEdit: (item: BotSheetItem, patch: { title: string; note: string; priority: BotSheetPriority }) => void;
  onRemove: (item: BotSheetItem) => void;
}

export function SheetItemRow({ item, onToggle, onCyclePriority, onSaveEdit, onRemove }: SheetItemRowProps) {
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(item.title);
  const [note, setNote] = useState(item.note ?? "");
  const [priority, setPriority] = useState<BotSheetPriority>(item.priority);

  useEffect(() => {
    if (!editing) {
      setTitle(item.title);
      setNote(item.note ?? "");
      setPriority(item.priority);
    }
  }, [editing, item.title, item.note, item.priority]);

  const submitEdit = () => {
    const cleanTitle = title.trim();
    if (!cleanTitle) return;
    onSaveEdit(item, { title: cleanTitle, note: note.trim(), priority });
    setEditing(false);
  };

  if (editing) {
    return (
      <div className="flex flex-col gap-2 rounded-xl border border-hairline/70 bg-card px-3 py-2.5 shadow-xs">
        <input
          type="text"
          dir="auto"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") { e.preventDefault(); submitEdit(); }
            if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setEditing(false); }
          }}
          placeholder={t("botSheet.item.titlePlaceholder")}
          autoFocus
          className="w-full bg-transparent text-[14px] font-medium text-ink outline-none placeholder:text-ink-tertiary"
        />
        <textarea
          value={note}
          onChange={(e) => setNote(e.target.value)}
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === "Enter") { e.preventDefault(); submitEdit(); }
            if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setEditing(false); }
          }}
          rows={2}
          placeholder={t("botSheet.item.notePlaceholder")}
          className="w-full resize-none rounded-lg bg-inset/70 px-2.5 py-1.5 text-[13px] leading-relaxed text-ink outline-none placeholder:text-ink-tertiary focus:ring-1 focus:ring-accent/40"
        />
        <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
          <PriorityPills value={priority} onChange={setPriority} />
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setEditing(false)}
              className="rounded-lg px-2.5 py-1 text-[12px] text-ink-secondary hover:bg-ink/[0.06] hover:text-ink"
            >
              {t("common.cancel")}
            </button>
            <button
              type="button"
              onClick={submitEdit}
              disabled={!title.trim()}
              className="rounded-lg bg-ink px-2.5 py-1 text-[12px] font-medium text-app disabled:opacity-40"
            >
              {t("common.save")}
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      data-sheet-item={item.id}
      className={cn(
        "group flex items-start gap-2.5 rounded-xl px-2.5 py-2 transition-colors hover:bg-ink/[0.035]",
        !item.done && item.priority === "needs_user" && "bg-accent/[0.05] hover:bg-accent/[0.08]",
      )}
    >
      <button
        type="button"
        role="checkbox"
        aria-checked={item.done}
        aria-label={item.done ? t("botSheet.item.reopenAria", { title: item.title }) : t("botSheet.item.completeAria", { title: item.title })}
        onClick={() => onToggle(item)}
        className={cn(
          "mt-0.5 flex size-[18px] shrink-0 items-center justify-center rounded-[5px] border transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus",
          item.done
            ? "border-accent bg-accent text-accent-ink"
            : item.priority === "needs_user"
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
            onDoubleClick={() => setEditing(true)}
            className={cn(
              "text-[14px] leading-snug [overflow-wrap:anywhere]",
              item.done ? "text-ink-tertiary line-through" : item.priority === "normal" ? "text-ink" : "font-medium text-ink",
            )}
          >
            {item.title}
          </span>
          {!item.done && item.priority !== "normal" && (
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
            className={cn(
              "mt-0.5 whitespace-pre-wrap text-[12.5px] leading-relaxed [overflow-wrap:anywhere]",
              item.done ? "text-ink-tertiary/80" : "text-ink-secondary",
            )}
          >
            {item.note}
          </p>
        )}
      </div>

      <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 touch:opacity-100">
        {!item.done && (
          <button
            type="button"
            onClick={() => onCyclePriority(item)}
            aria-label={t("botSheet.item.cyclePriorityAria")}
            title={t("botSheet.item.cyclePriorityAria")}
            className="flex size-6 items-center justify-center rounded-md text-ink-tertiary hover:bg-ink/[0.06] hover:text-ink"
          >
            <Flag size={13} aria-hidden="true" />
          </button>
        )}
        <button
          type="button"
          onClick={() => setEditing(true)}
          aria-label={t("botSheet.item.editAria")}
          title={t("botSheet.item.editAria")}
          className="flex size-6 items-center justify-center rounded-md text-ink-tertiary hover:bg-ink/[0.06] hover:text-ink"
        >
          <Pencil size={13} aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={() => onRemove(item)}
          aria-label={t("botSheet.item.deleteAria")}
          title={t("botSheet.item.deleteAria")}
          className="flex size-6 items-center justify-center rounded-md text-ink-tertiary hover:bg-danger/10 hover:text-danger"
        >
          <Trash2 size={13} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}

export interface BotSheetDocumentProps {
  bot: Bot;
  initialData?: BotSheetResponse | null;
  maxWidthClass?: string;
  onSaveStateChange?: (state: SheetSaveState) => void;
  onEscapeUnhandled?: () => void;
}

export function BotSheetDocument({
  bot,
  initialData = null,
  maxWidthClass = "max-w-[740px]",
  onSaveStateChange,
  onEscapeUnhandled,
}: BotSheetDocumentProps) {
  const [sheet, setSheet] = useState<BotSheet>(() => initialData?.sheet ?? emptyBotSheet());
  const [hash, setHash] = useState(() => initialData?.hash ?? "");
  const [loading, setLoading] = useState(() => initialData === null);
  const [saveState, setSaveState] = useState<SheetSaveState>("idle");

  // Title editing
  const [titleDraft, setTitleDraft] = useState(() => initialData?.sheet.title ?? "");
  const titleDirty = useRef(false);

  // Quick-add state
  const [addingFocused, setAddingFocused] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [newNote, setNewNote] = useState("");
  const [showNewNote, setShowNewNote] = useState(false);
  const [newPriority, setNewPriority] = useState<BotSheetPriority>("important");

  // Filter + Done drawer
  const [onlyUrgent, setOnlyUrgent] = useState(false);
  const [doneOpen, setDoneOpen] = useState(false);

  // Notes editor (autosaved with hash conflict safety)
  const [editingNotes, setEditingNotes] = useState(false);
  const [notesDraft, setNotesDraft] = useState(() => initialData?.sheet.notes ?? "");
  const notesLatest = useRef(initialData?.sheet.notes ?? "");
  const notesOnDisk = useRef({ text: initialData?.sheet.notes ?? "", hash: initialData?.hash ?? "" });
  const notesTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const notesSaving = useRef<Promise<void> | null>(null);
  const notesFieldRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    onSaveStateChange?.(saveState);
  }, [saveState, onSaveStateChange]);

  const applyResponse = useCallback((res: BotSheetResponse, forceNotes = false) => {
    setSheet(res.sheet);
    setHash(res.hash);
    if (!titleDirty.current) setTitleDraft(res.sheet.title ?? "");
    const notesUnedited = notesLatest.current === notesOnDisk.current.text;
    if (forceNotes || (notesUnedited && !notesSaving.current)) {
      notesLatest.current = res.sheet.notes;
      notesOnDisk.current = { text: res.sheet.notes, hash: res.hash };
      setNotesDraft(res.sheet.notes);
    } else {
      notesOnDisk.current = { ...notesOnDisk.current, hash: res.hash };
    }
  }, []);

  useEffect(() => {
    let alive = true;
    const load = (force = false) => {
      void fetchBotSheet(bot.id)
        .then((res) => {
          if (!alive) return;
          applyResponse(res, force);
          setLoading(false);
        })
        .catch(() => {
          if (alive) setLoading(false);
        });
    };
    load(true);
    const stop = listenLiveFrames({
      onFrame: (frame) => {
        if (alive && frame.kind === "bot.sheet" && frame.botId === bot.id) load(false);
      },
      onMissedFrames: () => { if (alive) load(false); },
    });
    return () => {
      alive = false;
      stop();
    };
  }, [bot.id, applyResponse]);

  useEffect(() => {
    if (saveState !== "saved") return;
    const timer = setTimeout(() => setSaveState((curr) => (curr === "saved" ? "idle" : curr)), SAVED_BADGE_MS);
    return () => clearTimeout(timer);
  }, [saveState]);

  useLayoutEffect(() => {
    const el = notesFieldRef.current;
    if (!el || !editingNotes) return;
    el.style.height = "auto";
    el.style.height = `${Math.max(180, el.scrollHeight)}px`;
  }, [notesDraft, editingNotes]);

  const flushNotes = useCallback(async () => {
    if (notesTimer.current) { clearTimeout(notesTimer.current); notesTimer.current = null; }
    while (notesSaving.current) await notesSaving.current;
    if (notesLatest.current === notesOnDisk.current.text) return;
    setSaveState("saving");
    const run = (async () => {
      let attempts = 0;
      while (notesLatest.current !== notesOnDisk.current.text && attempts < 4) {
        attempts += 1;
        const draft = notesLatest.current;
        const baseText = notesOnDisk.current.text;
        const baseHash = notesOnDisk.current.hash || hash;
        try {
          const result = await saveBotSheetNotes(bot.id, draft, baseHash);
          if (result.ok) {
            notesOnDisk.current = { text: result.data.sheet.notes, hash: result.data.hash };
            setSheet(result.data.sheet);
            setHash(result.data.hash);
            if (notesLatest.current === result.data.sheet.notes) setSaveState("saved");
          } else {
            notesOnDisk.current = { text: result.current.notes, hash: result.currentHash };
            setSheet(result.current);
            setHash(result.currentHash);
            if (result.current.notes === baseText) {
              // Only items or title changed on the server while notes were edited: rebase cleanly onto the new hash.
              continue;
            }
            // Both server and user modified notes: preserve the user's draft instead of silently overwriting it.
            setSaveState("error");
            break;
          }
        } catch {
          setSaveState("error");
          break;
        }
      }
    })();
    notesSaving.current = run;
    try {
      await run;
    } finally {
      if (notesSaving.current === run) notesSaving.current = null;
    }
  }, [bot.id, hash]);

  const flushNotesRef = useRef(flushNotes);
  flushNotesRef.current = flushNotes;
  useEffect(() => () => void flushNotesRef.current(), []);

  const performAction = async (action: Parameters<typeof runBotSheetAction>[1]): Promise<boolean> => {
    setSaveState("saving");
    try {
      const res = await runBotSheetAction(bot.id, action);
      applyResponse(res, false);
      setSaveState("saved");
      return true;
    } catch {
      setSaveState("error");
      return false;
    }
  };

  const commitTitle = () => {
    titleDirty.current = false;
    const trimmed = titleDraft.trim();
    if (trimmed === (sheet.title ?? "")) return;
    void performAction({ action: "set_title", title: trimmed });
  };

  const submitQuickAdd = () => {
    const clean = newTitle.trim();
    if (!clean) return;
    const note = newNote.trim();
    void performAction({
      action: "add_item",
      title: clean,
      ...(note ? { note } : {}),
      priority: newPriority,
    }).then((ok) => {
      if (!ok) return;
      setNewTitle("");
      setNewNote("");
      setShowNewNote(false);
    });
  };

  const openItems = sortOpenSheetItems(sheet.items);
  const doneItems = sortDoneSheetItems(sheet.items);
  const urgentItems = openItems.filter((item) => item.priority === "important" || item.priority === "needs_user");
  const visibleOpen = onlyUrgent && urgentItems.length > 0 ? urgentItems : openItems;
  const showFilter = urgentItems.length > 0 && urgentItems.length < openItems.length;

  const updatedByText = sheet.updatedAt
    ? t(sheet.updatedBy === "bot" ? "botSheet.meta.byBot" : "botSheet.meta.byUser", {
        name: bot.name,
        when: formatSheetRelativeTime(sheet.updatedAt),
      })
    : t("botSheet.meta.empty");

  return (
    <div
      className={cn("mx-auto flex w-full flex-col px-6 pb-16 pt-6", maxWidthClass)}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.defaultPrevented) return;
        if (editingNotes) {
          event.stopPropagation();
          void flushNotes();
          setEditingNotes(false);
          return;
        }
        onEscapeUnhandled?.();
      }}
    >
      {/* Notion-style document title & meta */}
      <div className="mb-6">
        <input
          type="text"
          dir="auto"
          value={titleDraft}
          placeholder={t("botSheet.defaultTitle", { name: bot.name })}
          aria-label={t("botSheet.titleAria")}
          onChange={(event) => {
            titleDirty.current = true;
            setTitleDraft(event.target.value);
          }}
          onBlur={commitTitle}
          onKeyDown={(event) => {
            if (event.key === "Enter") { event.preventDefault(); event.currentTarget.blur(); }
          }}
          className="w-full bg-transparent text-[24px] font-semibold leading-tight tracking-tight text-ink outline-none placeholder:text-ink/80"
        />
        <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] text-ink-tertiary">
          <span className="inline-flex items-center gap-1">
            <NotebookText size={12} aria-hidden="true" />
            {openItems.length > 0 ? t("botSheet.meta.openCount", { count: openItems.length }) : t("botSheet.meta.allClear")}
          </span>
          <span aria-hidden="true">·</span>
          <span>{updatedByText}</span>
        </div>
      </div>

      {loading ? (
        <div className="flex flex-col gap-2.5 py-4">
          <div className="h-9 w-full animate-pulse rounded-xl bg-ink/[0.05]" />
          <div className="h-9 w-4/5 animate-pulse rounded-xl bg-ink/[0.04]" />
        </div>
      ) : (
        <>
          {/* Section 1: Interactive open & important checklist */}
          <section aria-label={t("botSheet.section.open")} className="flex flex-col gap-1">
            <div className="mb-1 flex items-center justify-between gap-2 px-1">
              <div className="flex items-center gap-2">
                <h2 className="text-[11px] font-semibold uppercase tracking-[0.06em] text-ink-tertiary">
                  {t("botSheet.section.open")}
                </h2>
                {openItems.length > 0 && (
                  <span className="rounded-full bg-ink/[0.07] px-1.5 py-0.5 text-[11px] font-medium leading-none tabular-nums text-ink-secondary">
                    {openItems.length}
                  </span>
                )}
              </div>
              {showFilter && (
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setOnlyUrgent(false)}
                    className={cn(
                      "rounded-full px-2 py-0.5 text-[11px] font-medium transition-colors",
                      !onlyUrgent ? "bg-ink/10 text-ink" : "text-ink-tertiary hover:text-ink-secondary",
                    )}
                  >
                    {t("botSheet.filter.all")}
                  </button>
                  <button
                    type="button"
                    onClick={() => setOnlyUrgent(true)}
                    className={cn(
                      "rounded-full px-2 py-0.5 text-[11px] font-medium transition-colors",
                      onlyUrgent ? "bg-accent/15 text-accent" : "text-ink-tertiary hover:text-ink-secondary",
                    )}
                  >
                    {t("botSheet.filter.important", { count: urgentItems.length })}
                  </button>
                </div>
              )}
            </div>

            {visibleOpen.length > 0 ? (
              <div className="flex flex-col gap-0.5">
                {visibleOpen.map((item) => (
                  <SheetItemRow
                    key={item.id}
                    item={item}
                    onToggle={(entry) => void performAction({ action: "toggle_item", id: entry.id })}
                    onCyclePriority={(entry) =>
                      void performAction({ action: "update_item", id: entry.id, priority: nextSheetPriority(entry.priority) })
                    }
                    onSaveEdit={(entry, patch) =>
                      void performAction({
                        action: "update_item",
                        id: entry.id,
                        title: patch.title,
                        note: patch.note || null,
                        priority: patch.priority,
                      })
                    }
                    onRemove={(entry) => void performAction({ action: "remove_item", id: entry.id })}
                  />
                ))}
              </div>
            ) : (
              <p className="px-2.5 py-2 text-[13px] text-ink-tertiary">
                {t("botSheet.emptyOpen", { name: bot.name })}
              </p>
            )}

            {/* Quick-add bar */}
            <div
              className={cn(
                "mt-1 rounded-xl border transition-colors",
                addingFocused || newTitle
                  ? "border-hairline/70 bg-card px-3 py-2.5 shadow-xs"
                  : "border-transparent px-2.5 py-1.5 hover:bg-ink/[0.03]",
              )}
            >
              <div className="flex items-center gap-2">
                <Plus size={15} aria-hidden="true" className="shrink-0 text-ink-tertiary" />
                <input
                  type="text"
                  dir="auto"
                  data-bot-sheet-add=""
                  value={newTitle}
                  onFocus={() => setAddingFocused(true)}
                  onChange={(e) => setNewTitle(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") { e.preventDefault(); submitQuickAdd(); }
                    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setNewTitle(""); setNewNote(""); setAddingFocused(false); e.currentTarget.blur(); }
                  }}
                  placeholder={t("botSheet.addPlaceholder")}
                  className="min-w-0 flex-1 bg-transparent text-[13.5px] text-ink outline-none placeholder:text-ink-tertiary"
                />
              </div>
              {(addingFocused || newTitle) && (
                <div className="mt-2 flex flex-col gap-2 pl-[23px]">
                  {showNewNote && (
                    <textarea
                      value={newNote}
                      onChange={(e) => setNewNote(e.target.value)}
                      onKeyDown={(e) => {
                        if ((e.metaKey || e.ctrlKey) && e.key === "Enter") { e.preventDefault(); submitQuickAdd(); }
                      }}
                      rows={2}
                      placeholder={t("botSheet.item.notePlaceholder")}
                      className="w-full resize-none rounded-lg bg-inset/70 px-2.5 py-1.5 text-[12.5px] leading-relaxed text-ink outline-none placeholder:text-ink-tertiary"
                    />
                  )}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <PriorityPills value={newPriority} onChange={setNewPriority} />
                      {!showNewNote && (
                        <button
                          type="button"
                          onClick={() => setShowNewNote(true)}
                          className="text-[11.5px] text-ink-tertiary hover:text-ink-secondary"
                        >
                          {t("botSheet.addNoteLink")}
                        </button>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => { setNewTitle(""); setNewNote(""); setShowNewNote(false); setAddingFocused(false); }}
                        className="rounded-lg px-2 py-1 text-[12px] text-ink-secondary hover:bg-ink/[0.06] hover:text-ink"
                      >
                        {t("common.cancel")}
                      </button>
                      <button
                        type="button"
                        onClick={submitQuickAdd}
                        disabled={!newTitle.trim()}
                        className="rounded-lg bg-ink px-2.5 py-1 text-[12px] font-medium text-app disabled:opacity-40"
                      >
                        {t("botSheet.addButton")}
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Collapsible Done section */}
            {doneItems.length > 0 && (
              <div className="mt-2 pt-1">
                <div className="flex items-center justify-between px-1">
                  <button
                    type="button"
                    onClick={() => setDoneOpen((open) => !open)}
                    className="flex items-center gap-1 rounded-md px-1.5 py-1 text-[12px] font-medium text-ink-tertiary hover:bg-ink/[0.04] hover:text-ink-secondary"
                  >
                    {doneOpen ? <ChevronDown size={13} aria-hidden="true" /> : <ChevronRight size={13} aria-hidden="true" />}
                    <span>{t("botSheet.section.done", { count: doneItems.length })}</span>
                  </button>
                  {doneOpen && (
                    <button
                      type="button"
                      onClick={() => void performAction({ action: "clear_done" })}
                      className="rounded-md px-2 py-1 text-[11.5px] text-ink-tertiary hover:bg-ink/[0.05] hover:text-ink-secondary"
                    >
                      {t("botSheet.clearDone")}
                    </button>
                  )}
                </div>
                {doneOpen && (
                  <div className="mt-1 flex flex-col gap-0.5">
                    {doneItems.map((item) => (
                      <SheetItemRow
                        key={item.id}
                        item={item}
                        onToggle={(entry) => void performAction({ action: "toggle_item", id: entry.id })}
                        onCyclePriority={(entry) =>
                          void performAction({ action: "update_item", id: entry.id, priority: nextSheetPriority(entry.priority) })
                        }
                        onSaveEdit={(entry, patch) =>
                          void performAction({
                            action: "update_item",
                            id: entry.id,
                            title: patch.title,
                            note: patch.note || null,
                            priority: patch.priority,
                          })
                        }
                        onRemove={(entry) => void performAction({ action: "remove_item", id: entry.id })}
                      />
                    ))}
                  </div>
                )}
              </div>
            )}
          </section>

          <div className="my-6 border-t border-hairline/40" />

          {/* Section 2: Free Notion-style Markdown notes surface */}
          <section aria-label={t("botSheet.section.notes")} className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2 px-1">
              <h2 className="text-[11px] font-semibold uppercase tracking-[0.06em] text-ink-tertiary">
                {t("botSheet.section.notes")}
              </h2>
              <button
                type="button"
                data-bot-sheet-notes-toggle=""
                onClick={() => {
                  if (editingNotes) {
                    void flushNotes();
                    setEditingNotes(false);
                  } else {
                    setEditingNotes(true);
                  }
                }}
                className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[12px] font-medium text-ink-secondary transition-colors hover:bg-ink/[0.06] hover:text-ink"
              >
                {editingNotes ? (
                  <>
                    <Check size={13} aria-hidden="true" />
                    <span>{t("botSheet.notes.done")}</span>
                  </>
                ) : (
                  <>
                    <Pencil size={12} aria-hidden="true" />
                    <span>{t("botSheet.notes.edit")}</span>
                  </>
                )}
              </button>
            </div>

            {editingNotes ? (
              <div className="flex flex-col gap-1.5">
                <textarea
                  ref={notesFieldRef}
                  dir="auto"
                  spellCheck
                  autoFocus
                  data-bot-sheet-notes-editor=""
                  value={notesDraft}
                  placeholder={t("botSheet.notes.placeholder", { name: bot.name })}
                  onChange={(event) => {
                    const value = event.target.value;
                    notesLatest.current = value;
                    setNotesDraft(value);
                    setSaveState("idle");
                    if (notesTimer.current) clearTimeout(notesTimer.current);
                    notesTimer.current = setTimeout(() => void flushNotesRef.current(), AUTOSAVE_MS);
                  }}
                  onBlur={() => void flushNotes()}
                  className="min-h-[180px] w-full resize-none overflow-hidden rounded-xl border border-hairline/50 bg-card/70 px-3.5 py-3 text-[14.5px] leading-[1.65] text-ink caret-accent outline-none placeholder:text-ink-tertiary focus:border-accent/50"
                />
                <p className="px-1 text-[11.5px] text-ink-tertiary">{t("botSheet.notes.markdownHint")}</p>
              </div>
            ) : notesDraft.trim() ? (
              <div
                data-bot-sheet-notes-view=""
                onDoubleClick={() => setEditingNotes(true)}
                className="rounded-xl px-2 py-1 text-[14.5px] leading-[1.65] text-ink transition-colors hover:bg-ink/[0.02]"
              >
                <ChatMarkdown text={notesDraft} />
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setEditingNotes(true)}
                className="rounded-xl border border-dashed border-hairline/60 px-4 py-5 text-left text-[13.5px] leading-relaxed text-ink-tertiary transition-colors hover:border-hairline hover:bg-ink/[0.025] hover:text-ink-secondary"
              >
                {t("botSheet.notes.empty", { name: bot.name })}
              </button>
            )}
          </section>
        </>
      )}
    </div>
  );
}
