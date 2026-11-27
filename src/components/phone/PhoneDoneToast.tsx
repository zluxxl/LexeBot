// LexeBot: this file is new, not part of OpenMausBot.
// LexeBot: sleek mobile top banner showing a bot's short finish summary (or urgent alert) in-app.
import { useEffect, useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, CircleHelp, HandHelping, X } from "lucide-react";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { subscribePhoneBanner } from "@/lib/phone-banner";
import { useShowThreads } from "@/lib/thread-preferences";
import { openThread, useStore } from "@/state/store";
import type { NotificationLogEntry } from "../../../shared/notification";
import { plainPreviewText } from "../../../shared/plain-preview";
import { BotAvatar } from "../Avatar";
import { postNotificationRead } from "../NotificationsPanel";

const AUTO_DISMISS_MS = 9_000;

function statusBadge(kind: NotificationLogEntry["kind"]) {
  if (kind === "done" || kind === "delegation-settled" || kind === "wait") {
    return { Icon: CheckCircle2, cls: "bg-success text-white" };
  }
  if (kind === "turn-failed" || kind === "routine-failed" || kind === "incident") {
    return { Icon: AlertTriangle, cls: "bg-danger text-white" };
  }
  if (kind === "approval") {
    return { Icon: HandHelping, cls: "bg-warning text-white" };
  }
  return { Icon: CircleHelp, cls: "bg-accent text-accent-ink" };
}

export function PhoneDoneToast({ drawerOpen, onOpenThread }: { drawerOpen: boolean; onOpenThread: () => void }) {
  const { state, dispatch } = useStore();
  const showThreads = useShowThreads();
  const [banner, setBanner] = useState<NotificationLogEntry | null>(null);
  const drawerRef = useRef(drawerOpen);
  drawerRef.current = drawerOpen;

  useEffect(() => {
    return subscribePhoneBanner(({ entry, visibleThreadId }) => {
      // Skip only when the person is already staring directly at that exact chat thread.
      if (!drawerRef.current && visibleThreadId === entry.threadId && entry.kind !== "spend") return;
      setBanner(entry);
    });
  }, []);

  useEffect(() => {
    if (!banner) return;
    const timer = setTimeout(() => setBanner((current) => (current?.id === banner.id ? null : current)), AUTO_DISMISS_MS);
    return () => clearTimeout(timer);
  }, [banner]);

  if (!banner) return null;

  const bot = state.bots.find((candidate) => candidate.id === banner.botId) ?? null;
  const summary = plainPreviewText(banner.body);
  const { Icon, cls } = statusBadge(banner.kind);

  const open = () => {
    const entry = banner;
    setBanner(null);
    if (!entry.read) {
      dispatch({ type: "notificationRead", id: entry.id });
      void postNotificationRead(`/api/notifications/${entry.id}/read`, dispatch);
    }
    if (state.appSettingsOpen) dispatch({ type: "toggleAppSettings", open: false });
    openThread(dispatch, { botId: entry.botId, threadId: entry.threadId }, state, showThreads);
    onOpenThread();
  };

  return (
    <div
      role="status"
      aria-live="polite"
      data-phone-done-toast={banner.kind}
      className="pointer-events-none fixed inset-x-3 top-[calc(env(safe-area-inset-top,0px)+10px)] z-50 flex justify-center"
    >
      <div className="pointer-events-auto flex w-full max-w-[420px] items-start gap-3 rounded-2xl border border-hairline/80 bg-panel/95 p-3 shadow-[0_14px_36px_rgba(0,0,0,0.34)] backdrop-blur-xl">
        <button
          type="button"
          onClick={open}
          aria-label={`${banner.title} — ${t("lexePhone.banner.open")}`}
          className="flex min-w-0 flex-1 items-start gap-3 text-left active:opacity-80"
        >
          <span className="relative mt-0.5 shrink-0">
            {bot ? (
              <BotAvatar bot={bot} size={38} animated={false} />
            ) : (
              <span className="flex size-[38px] items-center justify-center rounded-full bg-ink/[0.08] text-[15px] font-semibold text-ink">
                {(banner.botName || "L").slice(0, 1).toUpperCase()}
              </span>
            )}
            <span aria-hidden="true" className={cn("absolute -bottom-0.5 -right-0.5 flex size-4 items-center justify-center rounded-full ring-2 ring-panel", cls)}>
              <Icon size={10} strokeWidth={2.6} />
            </span>
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[14px] font-semibold leading-5 text-ink">{banner.title}</span>
            {summary && (
              <span dir="auto" className="mt-0.5 line-clamp-3 block text-[13px] leading-[1.4] text-ink-secondary">
                {summary}
              </span>
            )}
          </span>
        </button>
        <button
          type="button"
          onClick={() => setBanner(null)}
          aria-label={t("common.close")}
          className="flex size-7 shrink-0 items-center justify-center rounded-full text-ink-tertiary active:bg-ink/[0.08] active:text-ink"
        >
          <X size={16} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
