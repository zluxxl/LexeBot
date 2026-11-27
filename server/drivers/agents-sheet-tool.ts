// LexeBot: this file is new, not part of OpenMausBot.
//
// The built-in `bot_sheet` tool on the agents MCP server: lets every bot read and maintain its
// personal Notion-style sheet (open/important items + free Markdown notes) visible beside the chat.
import type { ToolCallContext, ToolCallResult } from "./agents-call.ts";
import type { Json } from "./agents-client.ts";

export const BOT_SHEET_TOOL = "bot_sheet";

export async function callBotSheetTool(args: Json, context: ToolCallContext): Promise<ToolCallResult> {
  const { ok, body } = await context.client.apiResponse("/api/internal/bot-sheet", {
    method: "POST",
    body: JSON.stringify(args),
  });
  return ok
    ? { text: String(body.text ?? "") }
    : { text: String(body.error ?? "Could not update the sheet."), isError: true };
}

export const BOT_SHEET_TOOL_DEFINITION = {
  name: BOT_SHEET_TOOL,
  description:
    "Read or update your personal Notion-style focus sheet shown beside the chat. Keep open important items, decisions waiting on the user, and concise notes up to date whenever something important comes up or is resolved.",
  inputSchema: {
    type: "object",
    additionalProperties: false,
    properties: {
      action: {
        type: "string",
        enum: ["read", "add_item", "update_item", "complete_item", "reopen_item", "remove_item", "clear_done", "set_notes", "set_title"],
      },
      id: { type: "string", description: "Item id for update_item, complete_item, reopen_item, or remove_item." },
      title: { type: "string", description: "Short item title (for add_item / update_item) or page title (for set_title)." },
      note: { type: "string", description: "Optional brief context or detail on an item." },
      priority: {
        type: "string",
        enum: ["needs_user", "important", "normal"],
        description: "needs_user when waiting on a decision/action from the user, important for high-priority open items, normal otherwise.",
      },
      done: { type: "boolean", description: "Optional completion state for update_item." },
      notes: { type: "string", description: "Markdown notes text for set_notes." },
      mode: { type: "string", enum: ["replace", "append"], description: "Whether set_notes replaces or appends to existing notes." },
    },
    required: ["action"],
  },
};
