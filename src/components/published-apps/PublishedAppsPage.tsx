// LexeBot: changed from the original.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowUpRight, Eye, FolderOpen, Globe, MessageSquare, Pencil, Plus, Search, Trash2 } from "lucide-react";

import type { PublishedApp, PublishedAppDeleteRefusal, PublishedAppsList } from "../../../shared/published-apps";
import { WEBSITE_STATUSES, type WebsiteEntry, type WebsiteStatus } from "../../../shared/websites";
import { openExternalLink } from "@/lib/app-links";
import { t } from "@/lib/i18n";
import type { LocaleKey } from "@/locales";
import { relativeTime } from "@/lib/memory";
import { showAppBesideChat } from "@/lib/page-open";
import { rememberPublishedApps } from "@/lib/published-apps";
import { createWebsite, deleteWebsite, updateWebsite, useWebsiteCatalog } from "@/lib/websites";
import { api, ApiError } from "@/state/api";
import { useStore, type AppState } from "@/state/store";
import { ConfirmDialog } from "../ConfirmDialog";
import { TOOL_PAGE_TITLE, ToolPage, ToolPageHeader } from "../ToolPageShell";
import { PublishedAppCard, type DeleteProblem } from "./PublishedAppCard";
import { SiteThumb } from "./SiteThumb";
import { WebsiteModal, type WebsiteFormValues } from "./WebsiteModal";
import { WebsitePreviewModal } from "./WebsitePreviewModal";

const DELETE_PROBLEMS: Record<PublishedAppDeleteRefusal, LocaleKey> = {
  gone: "publishedApps.delete.failed", failed: "publishedApps.delete.failed", forbidden: "publishedApps.delete.forbidden",
  no_token: "publishedApps.delete.noToken", token_refused: "publishedApps.delete.tokenRefused",
};

const WEBSITE_STATUS_LABELS: Record<WebsiteStatus, LocaleKey> = {
  draft: "websites.status.draft",
  in_progress: "websites.status.inProgress",
  ready: "websites.status.ready",
  live: "websites.status.live",
};

const WEBSITE_STATUS_TONES: Record<WebsiteStatus, string> = {
  draft: "bg-inset text-ink-secondary",
  in_progress: "bg-warning/15 text-warning",
  ready: "bg-accent/15 text-accent-text",
  live: "bg-success/15 text-success",
};

type GroupMode = "category" | "client" | "none";
type SortMode = "order" | "updated" | "title";

/** Where the bot's chat about this app opens: the conversation it was published in when the bot still has it, else
 * the bot's chat, else the room that conversation belongs to. Null when the bot and the room are gone. */
export function chatFor(
  app: { bot: { id: string }; threadId?: string },
  state: Pick<AppState, "bots" | "groups">,
): { type: "switchTask"; botId: string; threadId: string } | { type: "select"; id: string } | null {
  const bot = state.bots.find((candidate) => candidate.id === app.bot.id);
  const holds = (owner: { threadId: string; tasks?: ReadonlyArray<{ threadId: string }> }) => owner.threadId === app.threadId || (owner.tasks ?? []).some((task) => task.threadId === app.threadId);
  if (bot && app.threadId && holds(bot)) return { type: "switchTask", botId: bot.id, threadId: app.threadId };
  const room = app.threadId ? state.groups.find(holds) : undefined;
  return room ? { type: "select", id: room.id } : bot ? { type: "select", id: bot.id } : null;
}

function resolveWebsiteExternalUrl(raw: string): string {
  try { return new URL(raw, window.location.origin).href; }
  catch { return ""; }
}

function WebsiteCard({
  site,
  onPreview,
  onOpenBeside,
  onOpenExternal,
  onEdit,
  onDelete,
  hasBotChat,
}: {
  site: WebsiteEntry;
  onPreview: () => void;
  onOpenBeside: () => void;
  onOpenExternal: (url: string) => void;
  onEdit: () => void;
  onDelete: () => Promise<void>;
  hasBotChat: boolean;
}) {
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState(false);
  const previewUrl = site.previewUrl || site.url || "";
  const externalUrl = site.url || (previewUrl ? resolveWebsiteExternalUrl(previewUrl) : "");
  const meta = [site.botName, relativeTime(site.updatedAt)].filter(Boolean).join(" · ");
  const icon = "ui-icon-button shrink-0 hover:bg-raised hover:text-ink";

  return (
    <li data-website-card={site.id} data-category={site.category} className="flex flex-col overflow-hidden rounded-xl border border-hairline/40 bg-card">
      {previewUrl ? (
        <button
          type="button"
          onClick={onPreview}
          aria-label={t("publishedApps.card.previewOf", { name: site.title })}
          className="block w-full border-b border-hairline/30 text-left focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus"
        >
          <SiteThumb url={previewUrl} title={site.title} loginOnly={false} />
        </button>
      ) : (
        <div className="border-b border-hairline/30"><SiteThumb url="" title={site.title} loginOnly={false} /></div>
      )}

      <div className="flex min-w-0 flex-1 flex-col gap-2 p-3.5">
        <div className="min-w-0">
          <div className="flex items-start justify-between gap-2">
            <h3 dir="auto" className="truncate text-[15px] font-semibold text-ink" title={site.title}>{site.title}</h3>
            <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium ${WEBSITE_STATUS_TONES[site.status]}`}>
              {t(WEBSITE_STATUS_LABELS[site.status])}
            </span>
          </div>

          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            <span className="inline-block rounded-full bg-inset px-2 py-0.5 text-[12px] text-ink-secondary">{site.category}</span>
            {site.client && (
              <span className="inline-block truncate rounded-full bg-inset px-2 py-0.5 text-[12px] text-ink" title={site.client}>
                {t("websites.card.forClient", { client: site.client })}
              </span>
            )}
            {site.localPreview && (
              <span className="inline-block rounded-full bg-inset px-2 py-0.5 text-[12px] text-ink-tertiary">
                {t("websites.card.inApp")}
              </span>
            )}
          </div>

          {site.purpose && (
            <p dir="auto" className="mt-2 line-clamp-2 text-[13px] leading-[18px] text-ink-secondary" title={site.purpose}>
              {site.purpose}
            </p>
          )}
          {meta && <p dir="auto" className="mt-1.5 truncate text-[12px] text-ink-tertiary">{meta}</p>}
          {deleteError && <p role="alert" className="mt-1.5 text-[12px] text-danger">{t("publishedApps.delete.failed")}</p>}
        </div>

        <div className="mt-auto flex flex-wrap items-center gap-1.5 pt-1">
          {previewUrl && (
            <button type="button" className="ui-button ui-button-md" onClick={onPreview}>
              <Eye size={14} aria-hidden="true" />
              {t("websites.card.openInApp")}
            </button>
          )}
          {externalUrl && (
            <button type="button" className="ui-button ui-button-md" onClick={() => onOpenExternal(externalUrl)}>
              <ArrowUpRight size={14} aria-hidden="true" />
              {t("chat.page.open")}
            </button>
          )}
          <span className="ml-auto flex items-center">
            {hasBotChat && (
              <button type="button" className={icon} onClick={onOpenBeside} aria-label={t("websites.preview.besideChat")} title={t("websites.preview.besideChat")}>
                <MessageSquare size={15} />
              </button>
            )}
            <button type="button" className={icon} onClick={onEdit} aria-label={t("websites.card.edit")} title={t("websites.card.edit")}>
              <Pencil size={15} />
            </button>
            <button type="button" className={`${icon} hover:text-danger`} onClick={() => setConfirming(true)} aria-label={t("publishedApps.card.delete", { name: site.title })} title={t("common.delete")}>
              <Trash2 size={15} />
            </button>
          </span>
        </div>
      </div>

      <ConfirmDialog
        open={confirming}
        title={t("websites.delete.title", { name: site.title })}
        body={t("websites.delete.body")}
        confirmLabel={t("common.delete")}
        pending={deleting}
        onCancel={() => { if (!deleting) setConfirming(false); }}
        onConfirm={() => {
          setDeleting(true);
          setDeleteError(false);
          void onDelete()
            .then(() => { setConfirming(false); })
            .catch(() => { setDeleteError(true); setConfirming(false); })
            .finally(() => { setDeleting(false); });
        }}
      />
    </li>
  );
}

/** Everything the person's bots built or put online, organized by category, client, and purpose. */
export function PublishedAppsPage() {
  const { state, dispatch } = useStore();
  const [apps, setApps] = useState<PublishedApp[] | null>(null);
  const [included, setIncluded] = useState<PublishedAppsList["included"]>();
  const [failed, setFailed] = useState(false);

  const [query, setQuery] = useState("");
  const [selectedCategory, setSelectedCategory] = useState<string>("all");
  const [selectedStatus, setSelectedStatus] = useState<WebsiteStatus | "all">("all");
  const [groupMode, setGroupMode] = useState<GroupMode>("category");
  const [sortMode, setSortMode] = useState<SortMode>("order");
  const [editing, setEditing] = useState<{ open: boolean; site: WebsiteEntry | null }>({ open: false, site: null });
  const [previewSite, setPreviewSite] = useState<WebsiteEntry | null>(null);

  const back = useRef<HTMLButtonElement>(null);
  const loading = useRef<AbortController | null>(null);

  const load = useCallback(async () => {
    loading.current?.abort();
    const controller = new AbortController();
    loading.current = controller;
    try {
      const list = await api<PublishedAppsList>("/api/published-apps", { signal: controller.signal });
      if (controller.signal.aborted) return;
      rememberPublishedApps(list.apps);
      setApps(list.apps);
      setIncluded(list.included);
      setFailed(false);
    } catch {
      if (!controller.signal.aborted) setFailed(true);
    }
  }, []);
  useEffect(() => { void load(); return () => loading.current?.abort(); }, [load]);
  useEffect(() => { back.current?.focus({ preventScroll: true }); }, []);
  const { catalog } = useWebsiteCatalog();

  const websites = useMemo(() => catalog?.websites ?? [], [catalog]);
  const categories = useMemo(() => catalog?.categories ?? [], [catalog]);

  useEffect(() => {
    if (selectedCategory !== "all" && !categories.includes(selectedCategory)) {
      setSelectedCategory("all");
    }
  }, [categories, selectedCategory]);

  const categoryCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const site of websites) counts.set(site.category, (counts.get(site.category) ?? 0) + 1);
    return counts;
  }, [websites]);

  const filteredWebsites = useMemo(() => {
    const q = query.trim().toLowerCase();
    const matched = websites.filter((site) => {
      if (selectedCategory !== "all" && site.category !== selectedCategory) return false;
      if (selectedStatus !== "all" && site.status !== selectedStatus) return false;
      if (!q) return true;
      return [site.title, site.category, site.client, site.purpose, site.botName ?? "", site.url ?? "", ...site.tags]
        .some((field) => field.toLowerCase().includes(q));
    });
    const sorted = [...matched];
    if (sortMode === "updated") sorted.sort((a, b) => b.updatedAt - a.updatedAt);
    else if (sortMode === "title") sorted.sort((a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: "base" }));
    else sorted.sort((a, b) => a.order - b.order || b.updatedAt - a.updatedAt);
    return sorted;
  }, [websites, query, selectedCategory, selectedStatus, sortMode]);

  const groupedWebsites = useMemo(() => {
    if (groupMode === "none") return [{ label: "", items: filteredWebsites }];
    const buckets = new Map<string, WebsiteEntry[]>();
    for (const site of filteredWebsites) {
      const key = groupMode === "category"
        ? site.category
        : site.client || t("websites.group.noClient");
      const list = buckets.get(key) ?? [];
      list.push(site);
      buckets.set(key, list);
    }
    return [...buckets.entries()]
      .sort(([a], [b]) => a.localeCompare(b, undefined, { sensitivity: "base" }))
      .map(([label, items]) => ({ label, items }));
  }, [filteredWebsites, groupMode]);

  const open = (url: string) => void openExternalLink(url).catch(() => undefined);
  const openChat = (target: { bot: { id: string }; threadId?: string }): boolean => {
    const action = chatFor(target, state);
    if (action) dispatch(action);
    return action !== null;
  };
  const preview = (app: PublishedApp) => {
    if (!openChat(app)) dispatch({ type: "showChat" });
    showAppBesideChat(dispatch, { url: app.url, title: app.title, ...(app.access === "netlify-team" ? { loginOnly: true } : {}) });
  };
  const openWebsiteBesideChat = (site: WebsiteEntry) => {
    setPreviewSite(null);
    const url = site.previewUrl || site.url;
    const opened = site.botId ? openChat({ bot: { id: site.botId }, threadId: site.threadId }) : false;
    if (!opened) dispatch({ type: "showChat" });
    if (url) showAppBesideChat(dispatch, { url, title: site.title });
  };

  const remove = async (app: PublishedApp): Promise<DeleteProblem | null> => {
    try {
      await api("/api/published-apps/delete", { method: "POST", body: JSON.stringify({ id: app.id }) });
    } catch (error) {
      const body = error instanceof ApiError ? error.body : undefined;
      const code = typeof body?.code === "string" && Object.hasOwn(DELETE_PROBLEMS, body.code) ? body.code as PublishedAppDeleteRefusal : "failed";
      if (code !== "gone") return { text: t(DELETE_PROBLEMS[code]), ...(typeof body?.manageUrl === "string" && body.manageUrl === app.manageUrl ? { manageUrl: app.manageUrl } : {}) };
    }
    setApps((current) => current?.filter((one) => one.id !== app.id) ?? current);
    void load();
    return null;
  };

  const saveWebsite = async (values: WebsiteFormValues) => {
    if (editing.site) {
      await updateWebsite(editing.site.id, {
        title: values.title,
        category: values.category,
        client: values.client,
        purpose: values.purpose,
        status: values.status,
        url: values.url || null,
        localPath: values.localPath || null,
        notes: values.notes,
      });
    } else {
      await createWebsite({
        title: values.title,
        category: values.category,
        client: values.client,
        purpose: values.purpose,
        status: values.status,
        ...(values.url ? { url: values.url } : {}),
        ...(values.localPath ? { localPath: values.localPath } : {}),
        notes: values.notes,
      });
    }
  };

  const hasWebsites = websites.length > 0;
  const hasPublishedApps = Boolean(apps && apps.length > 0);
  const completelyEmpty = apps !== null && !hasPublishedApps && !hasWebsites;

  return (
    <ToolPage label={t("publishedApps.title")}>
      <ToolPageHeader backLabel={t("automations.back")} onBack={() => dispatch({ type: "showChat" })} backRef={back}>
        <h1 className={TOOL_PAGE_TITLE}>{t("publishedApps.title")}</h1>
        <button
          type="button"
          className="ui-button ui-button-md ml-auto"
          onClick={() => setEditing({ open: true, site: null })}
        >
          <Plus size={14} aria-hidden="true" />
          {t("websites.addButton")}
        </button>
      </ToolPageHeader>

      <div className="min-h-0 flex-1 overflow-y-auto" data-published-apps={apps ? apps.length : "loading"}>
        <div className="mx-auto w-full max-w-5xl p-4 sm:p-6">
          {apps && included && <p data-included-apps={`${included.used}/${included.max}`} className="mb-3 text-[13px] text-ink-secondary">{t("publishedApps.included.used", included)}</p>}

          {hasWebsites && (
            <section aria-label={t("websites.sectionTitle")} className="mb-8 space-y-4">
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative min-w-[200px] flex-1">
                  <Search size={15} aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-tertiary" />
                  <input
                    type="search"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder={t("websites.searchPlaceholder")}
                    aria-label={t("websites.searchPlaceholder")}
                    className="h-9 w-full rounded-lg border border-hairline/50 bg-inset pl-9 pr-3 text-[13px] text-ink placeholder:text-ink-tertiary outline-none focus:border-focus"
                  />
                </div>
                <select
                  aria-label={t("websites.filter.status")}
                  value={selectedStatus}
                  onChange={(e) => setSelectedStatus(e.target.value as WebsiteStatus | "all")}
                  className="h-9 rounded-lg border border-hairline/50 bg-inset px-2.5 text-[13px] text-ink outline-none focus:border-focus"
                >
                  <option value="all">{t("websites.filter.allStatuses")}</option>
                  {WEBSITE_STATUSES.map((status) => (
                    <option key={status} value={status}>{t(WEBSITE_STATUS_LABELS[status])}</option>
                  ))}
                </select>
                <select
                  aria-label={t("websites.group.label")}
                  value={groupMode}
                  onChange={(e) => setGroupMode(e.target.value as GroupMode)}
                  className="h-9 rounded-lg border border-hairline/50 bg-inset px-2.5 text-[13px] text-ink outline-none focus:border-focus"
                >
                  <option value="category">{t("websites.group.byCategory")}</option>
                  <option value="client">{t("websites.group.byClient")}</option>
                  <option value="none">{t("websites.group.none")}</option>
                </select>
                <select
                  aria-label={t("websites.sort.label")}
                  value={sortMode}
                  onChange={(e) => setSortMode(e.target.value as SortMode)}
                  className="h-9 rounded-lg border border-hairline/50 bg-inset px-2.5 text-[13px] text-ink outline-none focus:border-focus"
                >
                  <option value="order">{t("websites.sort.custom")}</option>
                  <option value="updated">{t("websites.sort.updated")}</option>
                  <option value="title">{t("websites.sort.title")}</option>
                </select>
              </div>

              {categories.length > 0 && (
                <div className="flex flex-wrap gap-1.5" role="tablist" aria-label={t("websites.form.category")}>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={selectedCategory === "all"}
                    onClick={() => setSelectedCategory("all")}
                    className={`rounded-full px-3 py-1 text-[12px] font-medium tabular-nums transition-colors ${selectedCategory === "all" ? "bg-ink text-app" : "bg-inset text-ink-secondary hover:bg-ink/[0.06] hover:text-ink"}`}
                  >
                    {t("websites.filter.allCategories")} ({websites.length})
                  </button>
                  {categories.map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      role="tab"
                      aria-selected={selectedCategory === cat}
                      onClick={() => setSelectedCategory(cat)}
                      className={`rounded-full px-3 py-1 text-[12px] font-medium tabular-nums transition-colors ${selectedCategory === cat ? "bg-ink text-app" : "bg-inset text-ink-secondary hover:bg-ink/[0.06] hover:text-ink"}`}
                    >
                      {cat} ({categoryCounts.get(cat) ?? 0})
                    </button>
                  ))}
                </div>
              )}

              {filteredWebsites.length === 0 ? (
                <div className="rounded-xl border border-hairline/40 bg-card px-6 py-10 text-center">
                  <p className="text-[14px] text-ink-secondary">{t("websites.emptyFiltered")}</p>
                </div>
              ) : (
                <div className="space-y-6">
                  {groupedWebsites.map((group) => (
                    <div key={group.label || "all"} className="space-y-3">
                      {group.label && (
                        <div className="flex items-center gap-2">
                          <FolderOpen size={15} aria-hidden="true" className="text-ink-tertiary" />
                          <h2 className="text-[14px] font-semibold text-ink">{group.label}</h2>
                          <span className="text-[12px] tabular-nums text-ink-tertiary">{group.items.length}</span>
                        </div>
                      )}
                      <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(320px,100%),1fr))] gap-4">
                        {group.items.map((site) => (
                          <WebsiteCard
                            key={site.id}
                            site={site}
                            onPreview={() => setPreviewSite(site)}
                            onOpenBeside={() => openWebsiteBesideChat(site)}
                            onOpenExternal={open}
                            onEdit={() => setEditing({ open: true, site })}
                            onDelete={async () => { await deleteWebsite(site.id); }}
                            hasBotChat={Boolean(site.botId && chatFor({ bot: { id: site.botId }, threadId: site.threadId }, state))}
                          />
                        ))}
                      </ul>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}

          {failed && !apps && !hasWebsites ? (
            <section role="alert" className="px-6 py-16 text-center">
              <p className="text-[14px] text-ink-secondary">{t("publishedApps.loadFailed")}</p>
              <button type="button" className="ui-button mt-4" onClick={() => void load()}>{t("common.tryAgain")}</button>
            </section>
          ) : completelyEmpty ? (
            <section aria-label={t("publishedApps.empty.title")} className="px-6 py-16 text-center">
              <div className="mx-auto mb-4 flex size-12 items-center justify-center rounded-2xl bg-accent/10 text-accent"><Globe size={22} /></div>
              <h2 className="text-[17px] font-semibold text-ink">{t("publishedApps.empty.title")}</h2>
              <p className="mx-auto mt-2 max-w-sm text-[14px] leading-relaxed text-ink-secondary">{t("publishedApps.empty.body")}</p>
            </section>
          ) : hasPublishedApps && apps ? (
            <section className="space-y-3">
              {hasWebsites && <h2 className="text-[14px] font-semibold text-ink">{t("websites.hostedSection")}</h2>}
              <ul aria-label={t("publishedApps.title")} className="grid grid-cols-[repeat(auto-fill,minmax(min(340px,100%),1fr))] gap-4">
                {apps.map((app) => (
                  <PublishedAppCard key={app.id} app={app} onOpen={open} onPreview={() => preview(app)}
                    onAsk={app.bot.name && chatFor(app, state) ? () => void openChat(app) : undefined} onDelete={() => remove(app)} />
                ))}
              </ul>
            </section>
          ) : null}
        </div>
      </div>

      <WebsiteModal
        open={editing.open}
        initial={editing.site}
        categories={categories}
        onClose={() => setEditing({ open: false, site: null })}
        onSave={saveWebsite}
      />

      <WebsitePreviewModal
        website={previewSite}
        onClose={() => setPreviewSite(null)}
        onOpenBesideChat={openWebsiteBesideChat}
      />
    </ToolPage>
  );
}
