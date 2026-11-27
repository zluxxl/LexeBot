// LexeBot: this file is new, not part of OpenMausBot.
// Settings' first page on a phone: the account on top, then what a phone person changes most (notifications and
// language, look, AI, devices), everything else folded under "More settings", and signing out at the end.
import { useState, type ReactNode } from "react";
import { Bell, Bug, ChevronDown, ChevronRight, Palette, SlidersHorizontal } from "lucide-react";
import { openAppFeedbackPage, useAppFeedbackCounts } from "@/lib/app-feedback";
import { closeBotSheetsPage } from "@/lib/bot-sheet-nav";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { useFinishedNotifications } from "@/lib/notification-preferences";
import { notificationPermissionState, notificationsSupported } from "@/lib/notify";
import type { LocaleKey } from "@/locales";
import { useStore } from "@/state/store";
import type { SettingsPage, SettingsPageId } from "../settings/settings-index";
import { PlaceBadge } from "../settings/SettingsNav";
import type { SettingsPlace } from "../settings/settings-context";

const FIRST: ReadonlyArray<{ id: SettingsPageId; label?: LocaleKey; icon?: ReactNode }> = [
  { id: "app", label: "lexePhone.settings.notifyLanguage", icon: <Bell size={17} /> },
  { id: "appearance", icon: <Palette size={17} /> },
];
const BOTS: readonly SettingsPageId[] = ["ai", "devices", "people"];
const SHOWN_APART: readonly SettingsPageId[] = ["overview", ...FIRST.map((entry) => entry.id), ...BOTS];

function Row({ icon, label, value, onClick, danger = false, page }: { icon: ReactNode; label: string; value?: ReactNode; onClick: () => void; danger?: boolean; page?: string }) {
  return (
    <button type="button" data-settings-page={page} onClick={onClick}
      className={cn("flex min-h-12 w-full items-center gap-3 border-t border-hairline px-3.5 py-2 text-left text-[15px] first:border-t-0 active:bg-ink/[0.05]", danger ? "text-danger" : "text-ink")}>
      <span aria-hidden="true" className={cn("flex size-[30px] shrink-0 items-center justify-center rounded-[9px] bg-ink/[0.07]", danger ? "text-danger" : "text-ink")}>{icon}</span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {value}
      {!danger && <ChevronRight size={16} aria-hidden="true" className="shrink-0 text-ink-tertiary rtl:-scale-x-100" />}
    </button>
  );
}

const Group = ({ label, children }: { label?: string; children: ReactNode }) => (
  <section className="mt-4 first:mt-1">
    {label && <h3 className="px-4 pb-1.5 text-[12px] font-semibold uppercase tracking-[0.05em] text-ink-tertiary">{label}</h3>}
    <div className="mx-3 overflow-hidden rounded-2xl border border-hairline bg-card">{children}</div>
  </section>
);

/** An account's server is named by its address ("alex.lexebot.…"): the phone shows the account, "alex". */
export const accountName = (name: string): string => /^([^.\s]+)\.lexebot\./i.exec(name)?.[1] ?? name;

export function PhoneSettingsHome({ place, placeLine, pages, onOpen }: { place: SettingsPlace; placeLine: string; pages: readonly SettingsPage[]; onOpen: (id: SettingsPageId) => void }) {
  const { state, dispatch } = useStore();
  const [more, setMore] = useState(false);
  const finishedEnabled = useFinishedNotifications();
  const notifyOn = notificationsSupported() && notificationPermissionState() === "granted" && finishedEnabled;
  const feedbackCounts = useAppFeedbackCounts(state.connected);
  const has = (id: SettingsPageId) => pages.some((page) => page.id === id);
  const page = (id: SettingsPageId) => pages.find((entry) => entry.id === id);
  const rest = pages.filter((entry) => !SHOWN_APART.includes(entry.id));
  const icon = (entry: SettingsPage | undefined) => (entry?.icon ? <entry.icon size={17} /> : <SlidersHorizontal size={17} />);
  return (
    <div data-phone-settings-home="" className="w-full min-w-0 pb-4">
      <Group>
        <button type="button" data-settings-page="overview" onClick={() => onOpen("overview")} className="flex w-full items-center gap-3 px-3.5 py-3 text-left active:bg-ink/[0.05]">
          <PlaceBadge place={{ ...place, name: accountName(place.name) }} size={40} />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[16px] font-semibold text-ink">{accountName(place.name)}</span>
            <span className="block truncate text-[12.5px] text-ink-secondary">{placeLine}</span>
          </span>
          <ChevronRight size={16} aria-hidden="true" className="shrink-0 text-ink-tertiary rtl:-scale-x-100" />
        </button>
      </Group>
      <Group label={t("lexePhone.settings.general")}>
        {FIRST.filter((entry) => has(entry.id)).map((entry) => (
          <Row
            key={entry.id}
            page={entry.id}
            icon={entry.icon ?? icon(page(entry.id))}
            label={t(entry.label ?? page(entry.id)!.labelKey)}
            value={entry.id === "app" && notificationsSupported() ? (
              <span className={cn("shrink-0 text-[13px]", notifyOn ? "font-medium text-accent-text" : "text-ink-tertiary")}>
                {t(notifyOn ? "lexePhone.notifyOn" : "lexePhone.notifyOff")}
              </span>
            ) : undefined}
            onClick={() => onOpen(entry.id)}
          />
        ))}
        <Row
          page="app-feedback"
          icon={<Bug size={17} />}
          label={t("appFeedback.title")}
          value={feedbackCounts.openCount > 0 ? (
            <span className="shrink-0 rounded-full bg-accent/15 px-2 py-0.5 text-[12px] font-semibold tabular-nums text-accent-text">
              {feedbackCounts.openCount}
            </span>
          ) : undefined}
          onClick={() => {
            dispatch({ type: "toggleAppSettings", open: false });
            closeBotSheetsPage();
            openAppFeedbackPage();
          }}
        />
      </Group>
      {BOTS.some(has) && <Group label={t("lexePhone.settings.bots")}>
        {BOTS.filter(has).map((id) => <Row key={id} page={id} icon={icon(page(id))} label={t(page(id)!.labelKey)} onClick={() => onOpen(id)} />)}
      </Group>}
      {rest.length > 0 && <Group>
        <button type="button" aria-expanded={more} onClick={() => setMore((open) => !open)} className="flex min-h-12 w-full items-center gap-3 px-3.5 py-2 text-left text-[15px] text-ink active:bg-ink/[0.05]">
          <span aria-hidden="true" className="flex size-[30px] shrink-0 items-center justify-center rounded-[9px] bg-ink/[0.07]"><SlidersHorizontal size={17} /></span>
          <span className="min-w-0 flex-1">{t("lexePhone.settings.more")}</span>
          <ChevronDown size={16} aria-hidden="true" className={cn("shrink-0 text-ink-tertiary transition-transform", more && "rotate-180")} />
        </button>
        {more && rest.map((entry) => <Row key={entry.id} page={entry.id} icon={icon(entry)} label={t(entry.labelKey)} onClick={() => onOpen(entry.id)} />)}
      </Group>}
    </div>
  );
}
