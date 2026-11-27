// LexeBot: this file is new, not part of OpenMausBot.
// LexeBot: built-in `app_feedback` tool on the agents MCP server. Lets every bot read and write to
// the in-app Bugs & Changes board when users ask to note a bug/change or when a bot hits an app issue.
import type { ToolCallContext, ToolCallResult } from "./agents-call.ts";
import type { Json } from "./agents-client.ts";

export const APP_FEEDBACK_TOOL = "app_feedback";

export async function callAppFeedbackTool(args: Json, context: ToolCallContext): Promise<ToolCallResult> {
  const { ok, body } = await context.client.apiResponse("/api/internal/app-feedback", {
    method: "POST",
    body: JSON.stringify(args),
  });
  return ok
    ? { text: String(body.text ?? "") }
    : { text: String(body.error ?? "Could not update Bugs & Changes."), isError: true };
}

export const APP_FEEDBACK_TOOL_DEFINITION = {
  name: APP_FEEDBACK_TOOL,
  description:
    "Read or add entries on the in-app Bugs & Changes board. Use it when the user asks to record an app bug or change idea, or when you hit a real LexeBot app/tool problem yourself. Never include passwords, API keys, or tokens.",
  inputSchema: {
    type: "object",
    additionalProperties: false,
    properties: {
      action: {
        type: "string",
        enum: ["list", "add", "add_note", "set_status"],
      },
      id: { type: "string", description: "Entry id for add_note or set_status." },
      kind: {
        type: "string",
        enum: ["bug", "change", "bot_issue"],
        description: "bug for an app error, bot_issue when a bot or tool ran into a problem, change for an improvement or feature request.",
      },
      severity: {
        type: "string",
        enum: ["normal", "important", "critical"],
        description: "How urgent the issue is (default normal).",
      },
      status: {
        type: "string",
        enum: ["open", "in_progress", "done"],
        description: "New status for set_status.",
      },
      title: { type: "string", description: "Short clear title for add." },
      description: { type: "string", description: "Details, error message, or steps to reproduce for add." },
      area: { type: "string", description: "Optional short area tag such as Handy, Chat, Desktop, Sprache, Browser, or Tools." },
      note: { type: "string", description: "Follow-up note text for add_note." },
      include_done: { type: "boolean", description: "Include completed entries when listing." },
    },
    required: ["action"],
  },
};
