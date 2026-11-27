// LexeBot: changed from the original.
import { t } from "@/lib/i18n";
import type { LocaleKey } from "@/locales";
import { type Bot } from "@/state/store";
import { effectiveToolsOff, LIMITED_ENGINE_OFF, limitsToolList, TOOL_GROUP_TOKENS, TOOL_GROUPS, type ToolGroup } from "../../../shared/tool-groups";
import { Switch } from "../SettingsPrimitives";
import { sameFields, useStoreSelector } from "@/state/store-select";

const GROUP_WORDS: Record<ToolGroup, [LocaleKey, LocaleKey]> = {
  meetings: ["botAccess.toolGroups.meetings", "botAccess.toolGroups.meetingsHint"],
  data: ["botAccess.toolGroups.data", "botAccess.toolGroups.dataHint"],
  pages: ["botAccess.toolGroups.pages", "botAccess.toolGroups.pagesHint"],
  images: ["botAccess.toolGroups.images", "botAccess.toolGroups.imagesHint"],
  email: ["botAccess.toolGroups.email", "botAccess.toolGroups.emailHint"],
  sheet: ["botAccess.toolGroups.sheet", "botAccess.toolGroups.sheetHint"],
  feedback: ["botAccess.toolGroups.feedback", "botAccess.toolGroups.feedbackHint"],
  websites: ["botAccess.toolGroups.websites", "botAccess.toolGroups.websitesHint"],
};

/** The groups this workspace has, in TOOL_GROUPS order, with the ones this bot has off still listed so they can come back. */
export function shownToolGroups(available: readonly ToolGroup[] | undefined, off: readonly ToolGroup[] | undefined): ToolGroup[] {
  return TOOL_GROUPS.filter((group) => available?.includes(group) || off?.includes(group));
}

export function ToolGroupsCard({ bot, patch }: { bot: Bot; patch: (patch: { toolsOff: ToolGroup[]; toolsOn?: ToolGroup[] }) => void }) {
  const state = useStoreSelector((s) => ({ config: s.config, instances: s.instances }), sameFields);
  // LexeBot: an engine that limits its whole tool list (Gemini) starts without some groups; the switch shows what this
  // bot's own model gets, and turning one on keeps it for this bot (`toolsOn`).
  const limited = limitsToolList(state.instances.find((instance) => instance.instanceId === bot.modelSelection?.instanceId)?.driverKind);
  const off = effectiveToolsOff(bot, limited);
  const groups = shownToolGroups(state.config?.toolGroups, off);
  if (groups.length === 0) return null;
  const toggle = (group: ToolGroup) => {
    const turnOn = off.includes(group);
    const stored = bot.toolsOff ?? [], kept = bot.toolsOn ?? [];
    const keep = (turnOn && limited && LIMITED_ENGINE_OFF.includes(group) ? [...kept.filter((one) => one !== group), group] : kept.filter((one) => one !== group));
    patch({
      toolsOff: turnOn ? stored.filter((one) => one !== group) : [...stored.filter((one) => one !== group), group],
      ...(keep.join() === kept.join() ? {} : { toolsOn: keep }),
    });
  };
  return (
    <div className="rounded-xl bg-card p-4" data-testid="access-tool-groups">
      <div className="text-[15px] font-medium text-ink">{t("botAccess.toolGroups.title")}</div>
      <p className="mt-0.5 text-[13px] text-ink-secondary">{t("botAccess.toolGroups.description")}</p>
      <div className="mt-3 flex flex-col gap-3">
        {groups.map((group) => {
          const [label, hint] = GROUP_WORDS[group];
          return (
            <div key={group} data-tool-group={group} className="flex items-center justify-between gap-4">
              <div className="min-w-0">
                <div className="text-[13px] font-medium text-ink">{t(label)}</div>
                <div className="text-[12px] text-ink-tertiary">
                  {t(hint)} · <span className="tabular-nums">{t("botAccess.toolGroups.size", { tokens: TOOL_GROUP_TOKENS[group].toLocaleString() })}</span>
                </div>
                {limited && LIMITED_ENGINE_OFF.includes(group) && <div data-tool-group-limited="" className="text-[12px] text-ink-tertiary">{t("botAccess.toolGroups.limitedEngine")}</div>}
              </div>
              <Switch checked={!off.includes(group)} aria-label={t(label)} onClick={() => toggle(group)} />
            </div>
          );
        })}
      </div>
      <p className="mt-3 text-[12px] text-ink-tertiary">{t("botAccess.toolGroups.elsewhere")}</p>
    </div>
  );
}
