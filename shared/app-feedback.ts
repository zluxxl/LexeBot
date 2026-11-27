// LexeBot: this file is new, not part of OpenMausBot.
// LexeBot: shared types, limits, sorting, and Markdown export for the in-app Bugs & Changes board
// where both users and bots log app errors, bot/tool issues, and change requests.

export const APP_FEEDBACK_KINDS = ["bug", "change", "bot_issue"] as const;
export type AppFeedbackKind = (typeof APP_FEEDBACK_KINDS)[number];

export const APP_FEEDBACK_STATUSES = ["open", "in_progress", "done"] as const;
export type AppFeedbackStatus = (typeof APP_FEEDBACK_STATUSES)[number];

export const APP_FEEDBACK_SEVERITIES = ["normal", "important", "critical"] as const;
export type AppFeedbackSeverity = (typeof APP_FEEDBACK_SEVERITIES)[number];

export type AppFeedbackSource = "user" | "bot";

export interface AppFeedbackNote {
  id: string;
  text: string;
  author: string;
  source: AppFeedbackSource;
  botId?: string;
  at: number;
}

export interface AppFeedbackItem {
  id: string;
  kind: AppFeedbackKind;
  status: AppFeedbackStatus;
  severity: AppFeedbackSeverity;
  title: string;
  description: string;
  area?: string;
  source: AppFeedbackSource;
  author: string;
  botId?: string;
  botName?: string;
  threadId?: string;
  platform?: string;
  appVersion?: string;
  createdAt: number;
  updatedAt: number;
  resolvedAt?: number;
  notes: AppFeedbackNote[];
}

export interface AppFeedbackBoard {
  version: 1;
  updatedAt: number;
  items: AppFeedbackItem[];
}

export interface AppFeedbackCounts {
  openCount: number;
  inProgressCount: number;
  doneCount: number;
  bugCount: number;
  botIssueCount: number;
  changeCount: number;
  updatedAt: number;
}

export interface AppFeedbackResponse extends AppFeedbackCounts {
  items: AppFeedbackItem[];
}

export const APP_FEEDBACK_LIMITS = {
  maxItems: 400,
  maxNotesPerItem: 40,
  titleMax: 160,
  descriptionMax: 4_000,
  areaMax: 48,
  authorMax: 80,
  noteMax: 1_500,
  platformMax: 48,
  appVersionMax: 32,
} as const;

export function isAppFeedbackKind(value: unknown): value is AppFeedbackKind {
  return value === "bug" || value === "change" || value === "bot_issue";
}

export function isAppFeedbackStatus(value: unknown): value is AppFeedbackStatus {
  return value === "open" || value === "in_progress" || value === "done";
}

export function isAppFeedbackSeverity(value: unknown): value is AppFeedbackSeverity {
  return value === "normal" || value === "important" || value === "critical";
}

export function emptyAppFeedbackBoard(): AppFeedbackBoard {
  return { version: 1, updatedAt: 0, items: [] };
}

const STATUS_RANK: Record<AppFeedbackStatus, number> = {
  open: 0,
  in_progress: 1,
  done: 2,
};

const SEVERITY_RANK: Record<AppFeedbackSeverity, number> = {
  critical: 0,
  important: 1,
  normal: 2,
};

export function sortAppFeedbackItems(items: readonly AppFeedbackItem[]): AppFeedbackItem[] {
  return [...items].sort(
    (a, b) =>
      STATUS_RANK[a.status] - STATUS_RANK[b.status] ||
      SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] ||
      b.updatedAt - a.updatedAt ||
      b.createdAt - a.createdAt,
  );
}

export function countAppFeedback(items: readonly AppFeedbackItem[], updatedAt = 0): AppFeedbackCounts {
  let openCount = 0;
  let inProgressCount = 0;
  let doneCount = 0;
  let bugCount = 0;
  let botIssueCount = 0;
  let changeCount = 0;
  for (const item of items) {
    if (item.status === "open") openCount += 1;
    else if (item.status === "in_progress") inProgressCount += 1;
    else doneCount += 1;
    if (item.status !== "done") {
      if (item.kind === "bug") bugCount += 1;
      else if (item.kind === "bot_issue") botIssueCount += 1;
      else changeCount += 1;
    }
  }
  return { openCount, inProgressCount, doneCount, bugCount, botIssueCount, changeCount, updatedAt };
}

const KIND_TAG: Record<AppFeedbackKind, string> = {
  bug: "BUG",
  bot_issue: "BOT-PROBLEM",
  change: "ÄNDERUNG",
};

/** Clean Markdown export of open/in-progress items so the owner can paste them straight into a coding session. */
export function formatAppFeedbackMarkdown(items: readonly AppFeedbackItem[]): string {
  const active = sortAppFeedbackItems(items).filter((item) => item.status !== "done");
  if (active.length === 0) return "# Bugs & Änderungen\n\nKeine offenen Einträge.";
  const lines: string[] = ["# Bugs & Änderungen (offen)", ""];
  for (const item of active) {
    const meta = [
      KIND_TAG[item.kind],
      item.severity !== "normal" ? item.severity.toUpperCase() : "",
      item.status === "in_progress" ? "IN ARBEIT" : "",
      item.area ? item.area : "",
      item.source === "bot" ? `Bot: ${item.botName || item.author}` : `Nutzer: ${item.author}`,
      item.platform ? item.platform : "",
      item.appVersion ? `v${item.appVersion}` : "",
    ].filter(Boolean).join(" · ");
    lines.push(`- **[${meta}] ${item.title}** (\`${item.id}\`)`);
    if (item.description) {
      for (const descLine of item.description.split(/\r?\n/)) {
        if (descLine.trim()) lines.push(`  ${descLine.trim()}`);
      }
    }
    for (const note of item.notes) {
      lines.push(`  - _Notiz (${note.author}):_ ${note.text.replace(/\s+/g, " ").trim()}`);
    }
  }
  return lines.join("\n");
}
