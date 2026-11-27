import type { Bot, InstanceInfo } from "@/state/store";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { engineDisplayName } from "@/lib/engine-name";
import { InstanceProviderMark } from "./ProviderIcons";

type BotModelTarget = Pick<Bot, "modelSelection"> & Partial<Pick<Bot, "threadId" | "tasks">>;

// LexeBot: changed from the original — prefer the active thread's model over the bot's fallback default.
export function activeBotModelSelection(bot: BotModelTarget): Bot["modelSelection"] {
  const task = bot.threadId ? bot.tasks?.find((candidate) => candidate.threadId === bot.threadId) : undefined;
  return task?.modelSelection ?? bot.modelSelection;
}

export function botModel(bot: BotModelTarget, instances: InstanceInfo[]): { instance: InstanceInfo; label: string } | null {
  const selection = activeBotModelSelection(bot);
  const instance = instances.find((item) => item.instanceId === selection.instanceId);
  if (!instance) return null;
  const id = selection.model || instance.models?.default || "";
  const label = instance.models?.options?.find((option) => option.id === id)?.label ?? id;
  return { instance, label: label || engineDisplayName(instance) };
}

export function botTooltip(bot: Pick<Bot, "name" | "title" | "chiefOfStaff" | "modelSelection"> & Partial<Pick<Bot, "threadId" | "tasks">>, instances: InstanceInfo[]): string {
  const model = botModel(bot, instances);
  return [
    bot.name,
    bot.title.trim(),
    bot.chiefOfStaff ? t("sidebar.bot.chiefOfStaff") : "",
    model ? t("sidebar.bot.modelBadge", { model: model.label, engine: model.instance.displayName }) : "",
  ].filter(Boolean).join(" · ");
}

export function BotModelBadge({ bot, instances, avatarSize, selected = false }: {
  bot: BotModelTarget;
  instances: InstanceInfo[];
  avatarSize: number;
  selected?: boolean;
}) {
  const model = botModel(bot, instances);
  if (!model) return null;
  const size = Math.max(14, Math.round(avatarSize * 0.4));
  const description = t("sidebar.bot.modelBadge", { model: model.label, engine: engineDisplayName(model.instance) });
  return (
    <span data-testid="model-badge" role="img" aria-label={description} title={model.label}
      className={cn(
        "absolute -bottom-0.5 -left-0.5 flex items-center justify-center rounded-full border-2",
        selected ? "border-raised bg-raised" : "border-panel bg-panel",
      )}
      style={{ width: size, height: size }}>
      <InstanceProviderMark instance={model.instance} size={size - 4} subtle />
    </span>
  );
}

/** Simple mode's faded engine mark, which the row shows on hover, keyboard focus and touch screens. It has no title of its own, so hovering it still shows the row's tooltip with the model and engine. */
export function BotEngineMark({ bot, instances, className }: { bot: BotModelTarget; instances: InstanceInfo[]; className?: string }) {
  const model = botModel(bot, instances);
  if (!model) return null;
  return (
    <span data-testid="model-badge" role="img" aria-label={t("sidebar.bot.modelBadge", { model: model.label, engine: model.instance.displayName })}
      className={cn("flex shrink-0", className)}>
      <InstanceProviderMark instance={model.instance} size={14} subtle />
    </span>
  );
}
