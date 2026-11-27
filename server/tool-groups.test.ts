// LexeBot: changed from the original.
import { describe, expect, it } from "vitest";

import { availableToolGroups, toolsOffPart } from "./tool-groups.ts";

describe("tool groups a bot has off", () => {
  it("tells the bot which groups are off and where they come back, and says nothing when none is", () => {
    const part = toolsOffPart({ toolsOff: ["pages", "meetings"] });
    expect(part.id).toBe("tools-off");
    expect(part.text).toContain("Meetings, Pages and apps.");
    expect(part.text).toContain("Settings (Access, Tools)");
    expect(toolsOffPart({ toolsOff: [] }).text).toBe("");
    expect(toolsOffPart({ toolsOff: ["browser"] }).text).toBe("");
    expect(toolsOffPart(undefined).text).toBe("");
  });

  // LexeBot: an engine that limits its tool list starts without three groups, and the bot is told so like any group off.
  it("counts the groups such an engine starts without as off, unless they are kept for the bot", () => {
    expect(toolsOffPart({}, true).text).toContain("Focus sheet, Bugs and changes, Website hub.");
    expect(toolsOffPart({ toolsOn: ["sheet", "feedback", "websites"] }, true).text).toBe("");
    expect(toolsOffPart({ toolsOn: ["sheet"] }, true).text).toContain("Bugs and changes, Website hub.");
    expect(toolsOffPart({}, false).text).toBe("");
  });

  it("offers the groups this workspace has, Pages and apps always", () => {
    expect(availableToolGroups({ meetings: false, data: false, images: false, email: false })).toEqual(["pages", "sheet", "feedback", "websites"]);
    expect(availableToolGroups({ meetings: true, data: true, images: true, email: true })).toEqual(["meetings", "data", "pages", "images", "email", "sheet", "feedback", "websites"]);
  });
});
