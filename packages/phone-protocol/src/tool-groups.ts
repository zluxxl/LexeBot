// LexeBot: changed from the original.
/** Groups of built-in tools a person can turn off for one bot (`Bot.toolsOff`), so its model is not sent their
 * definitions on every request. A trim, not a permission: a bot with a group on is held to the same rules as before. */
// LexeBot: sheet (the bot's focus sheet), feedback (the Bugs & changes board) and websites (the Website hub) are groups too.
export const TOOL_GROUPS = ["meetings", "data", "pages", "images", "email", "sheet", "feedback", "websites"] as const;
export type ToolGroup = (typeof TOOL_GROUPS)[number];

/** How a group is named where the server writes to the bot or the person in English. */
export const TOOL_GROUP_LABELS: Readonly<Record<ToolGroup, string>> = {
  meetings: "Meetings", data: "Data", pages: "Pages and apps", images: "Images", email: "Email",
  sheet: "Focus sheet", feedback: "Bugs and changes", websites: "Website hub",
};

/** About how many tokens each group's tool definitions add to every request where the workspace has the group. */
export const TOOL_GROUP_TOKENS: Readonly<Record<ToolGroup, number>> = {
  meetings: 900, data: 1600, pages: 1500, images: 480, email: 1300,
  sheet: 330, feedback: 350, websites: 500,
};

/** The agents server's environment variable that carries `toolsOff`: group ids joined with commas. */
export const TOOLS_OFF_ENV = "OMB_TOOLS_OFF";

/** LexeBot: the groups an engine that limits all its tools together starts without, so the tools every bot needs keep
 * their words. A person keeps one for a bot with its switch (`Bot.toolsOn`). */
export const LIMITED_ENGINE_OFF: readonly ToolGroup[] = ["sheet", "feedback", "websites"];

/** Whether an engine hands its model all its tools only up to a size: Gemini through Antigravity (tool-schema-profile.ts). */
export const limitsToolList = (driverKind: string | null | undefined): boolean => driverKind === "antigravityAgent";

/** The groups a bot's turn goes without: the ones turned off for it, and under an engine that limits its tool list the
 * ones such an engine starts without, unless they were turned on for this bot. */
export function effectiveToolsOff(bot: { toolsOff?: readonly string[]; toolsOn?: readonly string[] } | null | undefined, limitedEngine: boolean): ToolGroup[] {
  return TOOL_GROUPS.filter((group) => bot?.toolsOff?.includes(group) || (limitedEngine && LIMITED_ENGINE_OFF.includes(group) && !bot?.toolsOn?.includes(group)));
}

/** The agents server's environment variable that carries `toolsOn`: group ids joined with commas. */
export const TOOLS_ON_ENV = "OMB_TOOLS_ON";

export function isToolGroup(value: unknown): value is ToolGroup {
  return typeof value === "string" && (TOOL_GROUPS as readonly string[]).includes(value);
}

/** A saved or sent `toolsOff`: known groups only, each once, in TOOL_GROUPS order; null when it is not a list of them. */
export function parseToolsOff(value: unknown): ToolGroup[] | null {
  if (!Array.isArray(value) || !value.every(isToolGroup)) return null;
  return TOOL_GROUPS.filter((group) => value.includes(group));
}

/** The groups OMB_TOOLS_OFF names; an unknown name is ignored, so an older proxy never fails a turn. */
export function toolsOffFromEnv(value: string | undefined): ToolGroup[] {
  const named = (value ?? "").split(",");
  return TOOL_GROUPS.filter((group) => named.includes(group));
}
