// LexeBot: this file is new, not part of OpenMausBot.
// A chat's head on a phone: the bot (tap for its profile), what it is doing now or its active model, and the ⋯ menu.
// The back arrow to the bot list sits left of it (App.tsx); calls start from the composer's button.
import { useMemo, type ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { stateForBot } from "@/lib/mascot";
import { useStore, type Bot, type Message } from "@/state/store";
import { BotAvatar } from "../Avatar";
import { sidebarBotStatus } from "../SidebarBotActivity";

export function PhoneChatHead({ bot, messages, menu, onProfile }: { bot: Bot; messages: Message[]; menu: ReactNode; onProfile: () => void }) {
  const { state } = useStore();
  const { waiting, working, failed } = sidebarBotStatus(bot, state.pendingQueued, messages);
  const avatarState = useMemo(() => stateForBot({ ...bot, messages }), [bot, messages]);
  const modelLabel = useMemo(() => {
    const selection = bot.modelSelection;
    if (!selection) return "";
    const instance = state.instances.find((candidate) => candidate.instanceId === selection.instanceId);
    return instance?.models.options.find((option) => option.id === selection.model)?.label ?? selection.model ?? "";
  }, [bot.modelSelection, state.instances]);
  const line = waiting ? t("sidebar.preview.waiting") : working ? t("lexePhone.working") : failed ? t("sidebar.preview.failed")
    : bot.chiefOfStaff ? t("sidebar.bot.chiefOfStaff") : bot.title || modelLabel;
  return (
    <div data-phone-chathead="" className="flex h-12 items-center gap-1.5">
      <button type="button" data-chathead-pill onClick={onProfile} aria-label={t("chat.openProfileAria", { name: bot.name })}
        className="flex min-w-0 flex-1 items-center gap-2.5 rounded-2xl py-1 pe-2 ps-0.5 text-left transition-colors active:bg-ink/[0.07]">
        <span className="relative shrink-0">
          <BotAvatar bot={bot} state={avatarState} size={36} />
          {working && <span aria-hidden="true" className="absolute -bottom-0.5 -right-0.5 size-2.5 animate-pulse rounded-full bg-accent ring-2 ring-app" />}
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-0.5">
            <span dir="auto" className="min-w-0 truncate text-[16px] font-semibold leading-5 tracking-[-0.01em] text-ink">{bot.name}</span>
            <ChevronRight size={14} aria-hidden="true" className="shrink-0 text-ink-tertiary/80" />
          </span>
          {line && <span role="status" className={cn("mt-0.5 flex items-center gap-1.5 truncate text-[12px] leading-4",
            working ? "font-medium text-accent-text" : waiting ? "font-medium text-warning" : failed ? "font-medium text-danger" : "text-ink-secondary")}>
            <span className="truncate">{line}</span>
          </span>}
        </span>
      </button>
      <div data-chathead-controls="" className="flex shrink-0 items-center">{menu}</div>
    </div>
  );
}
