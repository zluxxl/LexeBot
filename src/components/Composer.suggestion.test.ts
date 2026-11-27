// @vitest-environment happy-dom
// LexeBot: this file is new, not part of OpenMausBot.
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Bot } from "@/state/store";
import { restoreComposerDraft } from "@/lib/drafts";
import { setLocalReplySuggestionForTest } from "@/lib/reply-suggestion";

const fixture = vi.hoisted(() => ({
  dispatch: vi.fn(),
  api: vi.fn(async () => ({ suggestion: null })),
}));
const ENGINE = "claude-3f0c2b1e-9d1a-4c55-8a51-0a3a6f1e2b7c";

vi.mock("@/state/store", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/state/store")>();
  return {
    ...original,
    useStore: () => ({
      state: {
        ...original.initialState,
        bots: [bot],
        instances: [{ instanceId: ENGINE, driverKind: "claudeAgent", displayName: "Claude", capabilities: { agentsMcp: true } }],
      },
      dispatch: fixture.dispatch,
    }),
  };
});
vi.mock("@/state/api", () => ({ api: fixture.api }));
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }));
vi.mock("@/lib/cloud-guest", async (importOriginal) => ({ ...await importOriginal<typeof import("@/lib/cloud-guest")>(), useReactor: () => "user" }));
vi.mock("@/lib/use-owner-or-admin", () => ({ useOwnerOrAdmin: () => true }));
vi.mock("@/lib/interface-mode", () => ({ useAdvancedMode: () => false, setAdvancedMode: vi.fn() }));
vi.mock("./CallView", () => ({ CallButton: () => null }));
vi.mock("./GroupCallView", () => ({ GroupCallButton: () => null }));

import { Composer } from "./Composer";

const bot: Bot = {
  id: "business",
  threadId: "business-thread",
  name: "Business",
  title: "",
  description: "",
  color: "purple",
  notifications: false,
  unread: false,
  busy: false,
  messages: [],
  approvalMode: "ask",
  modelSelection: { instanceId: ENGINE, model: "fake" },
};

let root: Root;
let container: HTMLDivElement;

const render = (props: Parameters<typeof Composer>[0]) => flushSync(() => root.render(createElement(Composer, props)));
const textarea = () => container.querySelector<HTMLTextAreaElement>("textarea")!;
const ghost = () => container.querySelector<HTMLElement>("[data-ghost-suggestion]");

beforeEach(() => {
  fixture.dispatch.mockReset();
  fixture.api.mockReset();
  fixture.api.mockResolvedValue({ suggestion: null });
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  vi.spyOn(HTMLElement.prototype, "scrollIntoView").mockImplementation(() => {});
  restoreComposerDraft(`bot:${bot.id}:${bot.threadId}`, { text: "", attachments: [] });
  setLocalReplySuggestionForTest(null);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  flushSync(() => root.unmount());
  container.remove();
  document.body.innerHTML = "";
  setLocalReplySuggestionForTest(null);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Composer Tab ghost-text reply suggestion", () => {
  it("shows the ghost reply while empty and inserts it into the input on Tab", () => {
    setLocalReplySuggestionForTest({
      threadId: bot.threadId,
      messageId: "msg-1",
      text: "Ja, bau die Website direkt für Gastronomie.",
    });
    render({ bot });

    expect(ghost()?.textContent).toContain("Ja, bau die Website direkt für Gastronomie.");
    expect(ghost()?.textContent).toContain("Tab");
    expect(textarea().getAttribute("placeholder")).toBe("");

    flushSync(() => {
      textarea().dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true }));
    });

    expect(textarea().value).toBe("Ja, bau die Website direkt für Gastronomie.");
    expect(ghost()).toBeNull();
  });

  it("dismisses the ghost reply on Escape and hides it while busy", () => {
    setLocalReplySuggestionForTest({
      threadId: bot.threadId,
      messageId: "msg-2",
      text: "Zeig mir bitte die Vorschau.",
    });
    render({ bot });
    expect(ghost()).not.toBeNull();

    flushSync(() => {
      textarea().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    expect(ghost()).toBeNull();
    expect(textarea().value).toBe("");

    setLocalReplySuggestionForTest({
      threadId: bot.threadId,
      messageId: "msg-3",
      text: "Weiter geht's.",
    });
    render({ bot: { ...bot, busy: true } });
    expect(ghost()).toBeNull();
  });

  it("inserts the ghost reply when clicking the Tab hint button", () => {
    setLocalReplySuggestionForTest({
      threadId: bot.threadId,
      messageId: "msg-4",
      text: "Sortiere alle Websites nach Branche.",
    });
    render({ bot });

    const tabButton = ghost()?.querySelector<HTMLButtonElement>("button");
    expect(tabButton).not.toBeNull();
    flushSync(() => tabButton!.click());

    expect(textarea().value).toBe("Sortiere alle Websites nach Branche.");
    expect(ghost()).toBeNull();
  });
});
