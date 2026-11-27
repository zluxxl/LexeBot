// @vitest-environment happy-dom
// LexeBot: this file is new, not part of OpenMausBot.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Bot, InstanceInfo } from "@/state/store";
import { setLocale } from "@/lib/i18n";
import { rememberLimits } from "@/lib/limit-resets";

const fixture = vi.hoisted(() => ({
  advanced: true,
  dispatch: vi.fn(),
  contextRun: vi.fn(),
}));

const ENGINE = "codex-test";

vi.mock("@/state/store", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/state/store")>();
  return {
    ...original,
    useStore: () => ({
      state: {
        ...original.initialState,
        bots: [bot],
        instances: [{
          instanceId: ENGINE,
          driverKind: "codex",
          displayName: "Codex",
          snapshot: { state: "available", authenticated: true },
          models: { default: "gpt-6", options: [{ id: "gpt-6", label: "GPT-6" }] },
        } as unknown as InstanceInfo],
      },
      dispatch: fixture.dispatch,
    }),
  };
});
vi.mock("@/lib/interface-mode", () => ({ useAdvancedMode: () => fixture.advanced, setAdvancedMode: vi.fn() }));
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }));
vi.mock("@/lib/cloud-guest", () => ({ useCanWriteIn: () => true, useReactor: () => "user" }));
vi.mock("../ContextWarning", () => ({
  ThreadContextWarning: () => null,
  useContextAction: () => ({ pending: false, run: fixture.contextRun }),
}));
vi.mock("../Composer", () => ({ Composer: () => createElement("div", { "data-test-composer": true }) }));
vi.mock("../CitationUI", async (importOriginal) => ({
  ...await importOriginal<typeof import("../CitationUI")>(),
  CitationSelectionToolbar: () => null,
}));
vi.mock("../CallView", () => ({ CallOverlay: () => null, CallButton: () => null }));
vi.mock("../LiveCallBar", () => ({ LiveCallBar: () => null }));
vi.mock("../LiveCallPill", () => ({ LiveCallChip: () => null }));

import { ChatView } from "../ChatView";

const bot: Bot = {
  id: "business",
  threadId: "t-1",
  mainThreadId: "t-1",
  name: "Business",
  title: "",
  description: "",
  color: "orange",
  notifications: true,
  unread: false,
  busy: false,
  modelSelection: { instanceId: ENGINE, model: "gpt-6" },
  tasks: [{ threadId: "t-1", title: "Main", createdAt: 1, busy: false, activity: "idle", usage: { input: 1000, output: 500, costUsd: null, turns: 1, context: { tokens: 12000, window: 100000 } } }],
  messages: [
    { id: "m-user", role: "user", kind: "text", at: 1700000000000, text: "Hilf mir beim Launch" },
    { id: "m-bot", role: "bot", kind: "text", at: 1700000005000, text: "**Tag 5-7: Ads starten**\n\n- Kleines Budget testen\n- Daten auswerten" },
  ],
};

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  setLocale("en");
  fixture.advanced = true;
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: query.includes("max-width: 767.98px"), addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  vi.stubGlobal("IntersectionObserver", class { observe() {} disconnect() {} unobserve() {} });
  vi.spyOn(HTMLElement.prototype, "scrollIntoView").mockImplementation(() => {});
  rememberLimits({
    checkedAt: 1,
    engines: [{ engine: ENGINE, name: "Codex", driver: "codex", window: "5-hour", usedPercent: 85, resetsAt: null, blocked: false }],
  });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  document.body.innerHTML = "";
  vi.clearAllMocks();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function renderChat() {
  await act(async () => {
    root.render(createElement(ChatView, { bot }));
  });
}

describe("phone chat layout and ⋯ menu", () => {
  it("uses a frosted phone header bar without data-chathead-float so the profile and ⋯ menu are always interactive", async () => {
    await renderChat();
    const topBar = container.querySelector<HTMLElement>('[data-glass-bar="top"]')!;
    expect(topBar.hasAttribute("data-phone-bar")).toBe(true);
    expect(topBar.hasAttribute("data-chathead-float")).toBe(false);
    const scroller = container.querySelector<HTMLElement>(".glass-scroller")!;
    expect(scroller.hasAttribute("data-top-fade")).toBe(false);

    // Clicking the profile pill opens bot settings.
    const pill = container.querySelector<HTMLButtonElement>("[data-chathead-pill]")!;
    expect(pill.textContent).toContain("Business");
    expect(pill.textContent).toContain("GPT-6");
    await act(async () => pill.click());
    expect(fixture.dispatch).toHaveBeenCalledWith({ type: "toggleSettings", open: true });

    // Clicking the ⋯ button opens the PhoneMenuSheet with items, trailing usage bars, and compact context.
    const moreTrigger = container.querySelector<HTMLElement>('[data-testid="chat-more"]')!.closest("button")!;
    await act(async () => moreTrigger.click());
    const sheet = document.body.querySelector<HTMLElement>("[data-phone-menu-sheet]");
    expect(sheet).not.toBeNull();
    const keys = [...sheet!.querySelectorAll("[data-menu-key]")].map((node) => node.getAttribute("data-menu-key"));
    expect(keys).toEqual(expect.arrayContaining(["profile", "find", "model", "computer", "compact", "start-fresh", "copy"]));
    expect(sheet!.querySelector('[data-menu-key="model"] [data-usage-bars]')).not.toBeNull();
    expect(sheet!.querySelector('[data-menu-key="compact"]')?.textContent).toContain("12%");

    // Selecting Compact invokes the action and closes the sheet.
    await act(async () => sheet!.querySelector<HTMLButtonElement>('[data-menu-key="compact"]')!.click());
    expect(fixture.contextRun).toHaveBeenCalledWith("/api/bots/business/compact", { threadId: "t-1" });
    expect(document.body.querySelector("[data-phone-menu-sheet]")).toBeNull();
  });

  it("gives formatted bot replies full width on phones with message actions placed below on tap", async () => {
    await renderChat();
    const botRow = container.querySelector<HTMLElement>('[data-look="message-bot"]')!;
    const botBubble = botRow.querySelector<HTMLElement>('[data-look="bot-bubble"]')!;
    expect(botBubble.className.split(" ")).toEqual(expect.arrayContaining(["w-full", "max-w-full"]));

    // Bubble's horizontal flex row contains ONLY the bubble (no side hover buttons or hover timestamp).
    const horizontalRow = botBubble.parentElement!;
    expect(horizontalRow.children).toHaveLength(1);

    // MessageActions sits below the horizontal row, hidden until tapped.
    const actions = botRow.querySelector<HTMLElement>('[data-testid="message-actions"]')!;
    expect(actions.parentElement).toBe(botRow);
    expect(actions.className.split(" ")).toContain("hidden");

    // Tapping the message reveals actions + timestamp, and its ⋯ opens a PhoneMenuSheet.
    await act(async () => {
      botBubble.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "touch" }));
      botBubble.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerType: "touch" }));
    });
    expect(actions.dataset.shown).toBe("true");
    expect(actions.className.split(" ")).not.toContain("hidden");
    const msgMore = actions.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]')!;
    await act(async () => msgMore.click());
    expect(document.body.querySelector("[data-phone-menu-sheet]")).not.toBeNull();
  });
});
