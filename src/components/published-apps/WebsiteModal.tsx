// LexeBot: this file is new, not part of OpenMausBot.
// LexeBot: add/edit dialog for a website entry in the Website Hub.
import { useEffect, useState, type FormEvent } from "react";
import { X } from "lucide-react";

import {
  DEFAULT_WEBSITE_CATEGORY,
  WEBSITE_LIMITS,
  WEBSITE_STATUSES,
  type WebsiteEntry,
  type WebsiteStatus,
} from "../../../shared/websites";
import { t } from "@/lib/i18n";
import type { LocaleKey } from "@/locales";

const STATUS_KEYS: Record<WebsiteStatus, LocaleKey> = {
  draft: "websites.status.draft",
  in_progress: "websites.status.inProgress",
  ready: "websites.status.ready",
  live: "websites.status.live",
};

const SUGGESTED_CATEGORIES = ["Gastronomie", "Handwerk", "Shop", "Portfolio", "Coaching", "SaaS", "Landingpage"];

export interface WebsiteFormValues {
  title: string;
  category: string;
  client: string;
  purpose: string;
  status: WebsiteStatus;
  url: string;
  localPath: string;
  notes: string;
}

export function WebsiteModal({
  open,
  initial,
  categories,
  onClose,
  onSave,
}: {
  open: boolean;
  initial: WebsiteEntry | null;
  categories: readonly string[];
  onClose: () => void;
  onSave: (values: WebsiteFormValues) => Promise<void>;
}) {
  const [title, setTitle] = useState("");
  const [category, setCategory] = useState<string>(DEFAULT_WEBSITE_CATEGORY);
  const [client, setClient] = useState("");
  const [purpose, setPurpose] = useState("");
  const [status, setStatus] = useState<WebsiteStatus>("draft");
  const [url, setUrl] = useState("");
  const [localPath, setLocalPath] = useState("");
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    setTitle(initial?.title ?? "");
    setCategory(initial?.category ?? DEFAULT_WEBSITE_CATEGORY);
    setClient(initial?.client ?? "");
    setPurpose(initial?.purpose ?? "");
    setStatus(initial?.status ?? "draft");
    setUrl(initial?.url ?? "");
    setLocalPath(initial?.localPath ?? "");
    setNotes(initial?.notes ?? "");
    setError("");
    setSaving(false);
  }, [open, initial]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !saving) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, saving, onClose]);

  if (!open) return null;

  const quickCategories = [...new Set([...categories, ...SUGGESTED_CATEGORIES])].slice(0, 10);
  const field = "mt-1 w-full rounded-lg border border-hairline/50 bg-inset px-3 py-2 text-[13px] text-ink placeholder:text-ink-tertiary outline-none focus:border-focus";
  const label = "block text-[12px] font-medium text-ink-secondary";

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (saving) return;
    if (!title.trim()) {
      setError(t("websites.form.titleRequired"));
      return;
    }
    if (!url.trim() && !localPath.trim() && !initial) {
      setError(t("websites.form.sourceRequired"));
      return;
    }
    setError("");
    setSaving(true);
    try {
      await onSave({
        title: title.trim(),
        category: category.trim() || DEFAULT_WEBSITE_CATEGORY,
        client: client.trim(),
        purpose: purpose.trim(),
        status,
        url: url.trim(),
        localPath: localPath.trim(),
        notes: notes.trim(),
      });
      onClose();
    } catch (cause: unknown) {
      setError(cause instanceof Error ? cause.message : t("websites.form.saveFailed"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-label={t(initial ? "websites.form.editTitle" : "websites.form.addTitle")}
      onMouseDown={(event) => { if (event.target === event.currentTarget && !saving) onClose(); }}
    >
      <div className="ui-modal flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden bg-panel text-ink">
        <header className="flex items-center justify-between border-b border-hairline/40 px-5 py-3.5">
          <h2 className="text-[17px] font-semibold tracking-[-0.01em] text-ink">
            {t(initial ? "websites.form.editTitle" : "websites.form.addTitle")}
          </h2>
          <button type="button" className="ui-icon-button" aria-label={t("common.close")} onClick={() => { if (!saving) onClose(); }}>
            <X size={16} />
          </button>
        </header>

        <form onSubmit={(event) => void submit(event)} className="flex min-h-0 flex-1 flex-col overflow-y-auto px-5 py-4">
          <div className="space-y-3.5">
            <div>
              <label className={label} htmlFor="website-title">{t("websites.form.title")}</label>
              <input id="website-title" className={field} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={WEBSITE_LIMITS.titleMax} placeholder={t("websites.form.titlePlaceholder")} autoFocus required />
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className={label} htmlFor="website-category">{t("websites.form.category")}</label>
                <input id="website-category" className={field} value={category} onChange={(e) => setCategory(e.target.value)} maxLength={WEBSITE_LIMITS.categoryMax} placeholder={t("websites.form.categoryPlaceholder")} />
              </div>
              <div>
                <label className={label} htmlFor="website-status">{t("websites.form.status")}</label>
                <select id="website-status" className={field} value={status} onChange={(e) => setStatus(e.target.value as WebsiteStatus)}>
                  {WEBSITE_STATUSES.map((value) => (
                    <option key={value} value={value}>{t(STATUS_KEYS[value])}</option>
                  ))}
                </select>
              </div>
            </div>

            {quickCategories.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {quickCategories.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setCategory(cat)}
                    className={`rounded-full px-2.5 py-0.5 text-[12px] transition-colors ${category.toLowerCase() === cat.toLowerCase() ? "bg-accent text-accent-ink" : "bg-inset text-ink-secondary hover:bg-ink/[0.06] hover:text-ink"}`}
                  >
                    {cat}
                  </button>
                ))}
              </div>
            )}

            <div>
              <label className={label} htmlFor="website-client">{t("websites.form.client")}</label>
              <input id="website-client" className={field} value={client} onChange={(e) => setClient(e.target.value)} maxLength={WEBSITE_LIMITS.clientMax} placeholder={t("websites.form.clientPlaceholder")} />
            </div>

            <div>
              <label className={label} htmlFor="website-purpose">{t("websites.form.purpose")}</label>
              <textarea id="website-purpose" rows={2} className={`${field} resize-none`} value={purpose} onChange={(e) => setPurpose(e.target.value)} maxLength={WEBSITE_LIMITS.purposeMax} placeholder={t("websites.form.purposePlaceholder")} />
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className={label} htmlFor="website-url">{t("websites.form.url")}</label>
                <input id="website-url" className={field} value={url} onChange={(e) => setUrl(e.target.value)} maxLength={WEBSITE_LIMITS.urlMax} placeholder="https://..." />
              </div>
              <div>
                <label className={label} htmlFor="website-local-path">{t("websites.form.localPath")}</label>
                <input id="website-local-path" className={field} value={localPath} onChange={(e) => setLocalPath(e.target.value)} maxLength={WEBSITE_LIMITS.localPathMax} placeholder={t("websites.form.localPathPlaceholder")} />
              </div>
            </div>

            <div>
              <label className={label} htmlFor="website-notes">{t("websites.form.notes")}</label>
              <textarea id="website-notes" rows={2} className={`${field} resize-none`} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={WEBSITE_LIMITS.notesMax} placeholder={t("websites.form.notesPlaceholder")} />
            </div>
          </div>

          {error && <p role="alert" className="mt-3 text-[12px] text-danger">{error}</p>}

          <div className="mt-5 flex items-center justify-end gap-2">
            <button type="button" className="ui-button ui-button-md" onClick={onClose} disabled={saving}>{t("common.cancel")}</button>
            <button type="submit" className="ui-button ui-button-primary ui-button-md" disabled={saving}>{t("common.save")}</button>
          </div>
        </form>
      </div>
    </div>
  );
}
