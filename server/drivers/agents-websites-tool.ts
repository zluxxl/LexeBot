// LexeBot: this file is new, not part of OpenMausBot.
// LexeBot: built-in `website_catalog` tool on the agents MCP server. Lets bots register websites
// they build, assign categories/clients/purposes/statuses, and organize multiple websites at once.
import type { ToolCallContext, ToolCallResult } from "./agents-call.ts";
import type { Json } from "./agents-client.ts";

export const WEBSITE_CATALOG_TOOL = "website_catalog";

export async function callWebsiteCatalogTool(args: Json, context: ToolCallContext): Promise<ToolCallResult> {
  const { ok, body } = await context.client.apiResponse("/api/internal/websites", {
    method: "POST",
    body: JSON.stringify(args),
  });
  return ok
    ? { text: String(body.text ?? "") }
    : { text: String(body.error ?? "Could not update Website Hub."), isError: true };
}

export const WEBSITE_CATALOG_TOOL_DEFINITION = {
  name: WEBSITE_CATALOG_TOOL,
  description:
    "List, register, update, or organize websites in the in-app Website Hub so the user can browse them by category, client (for whom), and purpose (what for), and open them directly inside LexeBot.",
  inputSchema: {
    type: "object",
    additionalProperties: false,
    properties: {
      action: {
        type: "string",
        enum: ["list", "register", "update", "organize", "remove"],
      },
      id: { type: "string", description: "Website id (e.g. web_...) for update or remove." },
      title: { type: "string", description: "Clear website name." },
      category: { type: "string", description: "Category or industry (e.g. Gastronomie, Handwerk, Shop, Portfolio, SaaS)." },
      client: { type: "string", description: "Who the website is for (customer, brand, or project)." },
      purpose: { type: "string", description: "What the website is for (short summary of goal and features)." },
      status: {
        type: "string",
        enum: ["draft", "in_progress", "ready", "live"],
        description: "Workflow status of the website.",
      },
      local_path: {
        type: "string",
        description: "Path to an .html file or a folder containing index.html inside your workspace so LexeBot can preview it in-app.",
      },
      url: { type: "string", description: "Optional live http(s) URL if the website is also hosted online." },
      tags: { type: "array", items: { type: "string" }, description: "Optional short tags." },
      notes: { type: "string", description: "Optional notes." },
      order: { type: "number", description: "Optional sort order (lower appears first)." },
      items: {
        type: "array",
        description: "Batch list for action=organize to categorize, tag, and reorder multiple websites in one call.",
        items: {
          type: "object",
          additionalProperties: false,
          properties: {
            id: { type: "string" },
            title: { type: "string" },
            category: { type: "string" },
            client: { type: "string" },
            purpose: { type: "string" },
            status: { type: "string", enum: ["draft", "in_progress", "ready", "live"] },
            tags: { type: "array", items: { type: "string" } },
            order: { type: "number" },
          },
          required: ["id"],
        },
      },
    },
    required: ["action"],
  },
};
