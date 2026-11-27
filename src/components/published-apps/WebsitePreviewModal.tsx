// LexeBot: this file is new, not part of OpenMausBot.
// LexeBot: full in-app live preview modal for browsing a website directly inside the Website Hub
// with Desktop / Mobile viewport switching and one-click handoff to the bot chat.
import { useEffect, useRef, useState } from "react";
import { ExternalLink, MessageSquare, Monitor, RotateCw, Smartphone, X } from "lucide-react";

import type { WebsiteEntry } from "../../../shared/websites";
import { openExternalLink } from "@/lib/app-links";
import { t } from "@/lib/i18n";
import { SiteFrame } from "./SiteFrame";

function resolveExternalUrl(raw: string): string {
  try { return new URL(raw, window.location.origin).href; }
  catch { return ""; }
}

export function WebsitePreviewModal({
  website,
  onClose,
  onOpenBesideChat,
}: {
  website: WebsiteEntry | null;
  onClose: () => void;
  onOpenBesideChat?: (website: WebsiteEntry) => void;
}) {
  const [viewport, setViewport] = useState<"desktop" | "mobile">("desktop");
  const [attempt, setAttempt] = useState(0);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const websiteId = website?.id ?? null;

  useEffect(() => {
    if (!websiteId) return;
    setViewport("desktop");
    setAttempt(0);
  }, [websiteId]);

  useEffect(() => {
    if (!websiteId) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onCloseRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [websiteId]);

  if (!website) return null;
  const previewUrl = website.previewUrl || website.url || "";
  const externalUrl = website.url || (previewUrl ? resolveExternalUrl(previewUrl) : "");
  const subtitle = [website.category, website.client].filter(Boolean).join(" · ");

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col bg-black/60 p-2 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={website.title}
      onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}
    >
      <div className="ui-modal flex h-full w-full flex-col overflow-hidden bg-panel text-ink">
        <header className="flex items-center gap-2 border-b border-hairline/40 px-4 py-2.5">
          <div className="min-w-0 flex-1">
            <h2 dir="auto" className="truncate text-[15px] font-semibold text-ink">{website.title}</h2>
            {subtitle && <p dir="auto" className="truncate text-[12px] text-ink-secondary">{subtitle}</p>}
          </div>

          <div className="hidden items-center gap-0.5 rounded-full bg-inset p-0.5 sm:flex">
            <button
              type="button"
              onClick={() => setViewport("desktop")}
              aria-pressed={viewport === "desktop"}
              title={t("websites.preview.desktop")}
              aria-label={t("websites.preview.desktop")}
              className={`flex h-7 items-center gap-1 rounded-full px-2.5 text-[12px] transition-colors ${viewport === "desktop" ? "bg-raised text-ink" : "text-ink-secondary hover:text-ink"}`}
            >
              <Monitor size={14} />
            </button>
            <button
              type="button"
              onClick={() => setViewport("mobile")}
              aria-pressed={viewport === "mobile"}
              title={t("websites.preview.mobile")}
              aria-label={t("websites.preview.mobile")}
              className={`flex h-7 items-center gap-1 rounded-full px-2.5 text-[12px] transition-colors ${viewport === "mobile" ? "bg-raised text-ink" : "text-ink-secondary hover:text-ink"}`}
            >
              <Smartphone size={14} />
            </button>
          </div>

          {onOpenBesideChat && (
            <button type="button" className="ui-button ui-button-md" onClick={() => onOpenBesideChat(website)}>
              <MessageSquare size={14} aria-hidden="true" />
              {t("websites.preview.besideChat")}
            </button>
          )}
          <button type="button" className="ui-icon-button shrink-0" aria-label={t("webPanels.page.reload")} title={t("webPanels.page.reload")} onClick={() => setAttempt((n) => n + 1)}>
            <RotateCw size={16} />
          </button>
          {externalUrl && (
            <button type="button" className="ui-icon-button shrink-0" aria-label={t("webPanels.page.openInBrowser")} title={t("webPanels.page.openInBrowser")} onClick={() => void openExternalLink(externalUrl).catch(() => undefined)}>
              <ExternalLink size={16} />
            </button>
          )}
          <button type="button" className="ui-icon-button shrink-0" aria-label={t("common.close")} title={t("common.close")} onClick={onClose}>
            <X size={18} />
          </button>
        </header>

        <div className="flex min-h-0 flex-1 items-stretch justify-center overflow-auto bg-inset p-0 sm:p-3">
          <div className={`flex min-h-0 flex-col overflow-hidden bg-app ${viewport === "mobile" ? "h-full w-full max-w-[390px] rounded-xl border border-hairline/50" : "h-full w-full rounded-lg border border-hairline/40"}`}>
            {previewUrl ? (
              <SiteFrame url={previewUrl} title={website.title} attempt={attempt} />
            ) : (
              <div className="flex flex-1 items-center justify-center p-6 text-[13px] text-ink-secondary">
                {t("websites.preview.noSource")}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
