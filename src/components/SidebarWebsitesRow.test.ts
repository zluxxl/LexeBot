// @vitest-environment happy-dom
// LexeBot: this file is new, not part of OpenMausBot.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const fixture = vi.hoisted(() => ({
  activeView: "chat",
  connected: true,
  dispatch: vi.fn(),
  api: vi.fn(),
  closedInbox: 0,
  closedSheets: 0,
  closedFeedback: 0,
}));

vi.mock("@/state/store", () => ({
  useStore: () => ({
    state: { activeView: fixture.activeView, connected: fixture.connected },
    dispatch: fixture.dispatch,
  }),
}));
vi.mock("@/state/api", () => ({ api: fixture.api }));
vi.mock("@/state/inbox", () => ({ closeInbox: () => { fixture.closedInbox += 1; } }));
vi.mock("@/lib/bot-sheet-nav", () => ({
  closeBotSheetsPage: () => { fixture.closedSheets += 1; },
  useBotSheetsPage: () => ({ open: false, botId: null }),
}));
vi.mock("@/lib/app-feedback-nav", () => ({
  closeAppFeedbackPage: () => { fixture.closedFeedback += 1; },
  useAppFeedbackPage: () => false,
}));

const { SidebarWebsitesRow } = await import("./SidebarWebsitesRow");

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  fixture.activeView = "chat";
  fixture.connected = true;
  fixture.dispatch.mockReset();
  fixture.api.mockReset();
  fixture.closedInbox = 0;
  fixture.closedSheets = 0;
  fixture.closedFeedback = 0;
  fixture.api.mockResolvedValue({
    websites: [
      { id: "w1", title: "Site 1", category: "Shop", client: "", purpose: "", status: "live", tags: [], notes: "", order: 0, createdAt: 1, updatedAt: 1 },
      { id: "w2", title: "Site 2", category: "Shop", client: "", purpose: "", status: "draft", tags: [], notes: "", order: 1, createdAt: 1, updatedAt: 1 },
    ],
    categories: ["Shop"],
    updatedAt: 1,
  });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe("SidebarWebsitesRow", () => {
  it("renders in the sidebar with count badge and toggles Published apps view", async () => {
    const onOpened = vi.fn();
    await act(async () => {
      root.render(createElement(SidebarWebsitesRow, { icons: false, large: true, onOpened }));
    });
    const button = host.querySelector<HTMLButtonElement>("[data-sidebar-published-apps]")!;
    expect(button).not.toBeNull();
    expect(button.textContent).toContain("Published apps");
    expect(button.textContent).toContain("2");

    act(() => button.click());
    expect(fixture.closedInbox).toBe(1);
    expect(fixture.closedSheets).toBe(1);
    expect(fixture.closedFeedback).toBe(1);
    expect(fixture.dispatch).toHaveBeenCalledWith({ type: "showPublishedApps" });
    expect(onOpened).toHaveBeenCalledOnce();

    fixture.activeView = "published-apps";
    fixture.dispatch.mockReset();
    await act(async () => {
      root.render(createElement(SidebarWebsitesRow, { icons: false, large: true, onOpened }));
    });
    const activeButton = host.querySelector<HTMLButtonElement>("[data-sidebar-published-apps]")!;
    expect(activeButton.getAttribute("aria-current")).toBe("page");
    act(() => activeButton.click());
    expect(fixture.dispatch).toHaveBeenCalledWith({ type: "showChat" });
  });
});
