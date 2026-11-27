// @vitest-environment happy-dom
// LexeBot: this file is new, not part of OpenMausBot.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLocale } from "@/lib/i18n";
import { openAppFeedbackPage, useAppFeedbackPage } from "@/lib/app-feedback-nav";
import { AppFeedbackPage } from "./AppFeedbackPage";
import { toolMenuItems } from "./SidebarProfileMenu";
import type { AppFeedbackItem, AppFeedbackResponse } from "../../shared/app-feedback";

const mockData = vi.hoisted(() => {
  const items: AppFeedbackItem[] = [
    {
      id: "fb-bot-1",
      kind: "bot_issue",
      status: "open",
      severity: "important",
      title: "Browser-Login bricht ab",
      description: "Bot hat beim Öffnen der Seite einen Timeout bekommen.",
      area: "Tools",
      source: "bot",
      author: "Business",
      botId: "bot-business",
      botName: "Business",
      threadId: "thread-business",
      createdAt: 1_700_000_000_000,
      updatedAt: 1_700_000_000_000,
      notes: [],
    },
  ];
  return {
    items,
    dispatch: vi.fn(),
    openThread: vi.fn((..._args: unknown[]) => true),
    api: vi.fn(async (path: string, init?: { method?: string; body?: string }): Promise<unknown> => {
      const method = init?.method ?? "GET";
      const snapshot = (): AppFeedbackResponse => ({
        items: [...items],
        openCount: items.filter((i) => i.status === "open").length,
        inProgressCount: items.filter((i) => i.status === "in_progress").length,
        doneCount: items.filter((i) => i.status === "done").length,
        bugCount: items.filter((i) => i.status !== "done" && i.kind === "bug").length,
        botIssueCount: items.filter((i) => i.status !== "done" && i.kind === "bot_issue").length,
        changeCount: items.filter((i) => i.status !== "done" && i.kind === "change").length,
        updatedAt: Date.now(),
      });
      if (path === "/api/app-feedback" && method === "GET") return snapshot();
      if (path === "/api/app-feedback" && method === "POST") {
        const body = JSON.parse(init?.body ?? "{}") as { kind?: AppFeedbackItem["kind"]; severity?: AppFeedbackItem["severity"]; title: string; description?: string; area?: string };
        const created: AppFeedbackItem = {
          id: `fb-${items.length + 1}`,
          kind: body.kind ?? "bug",
          status: "open",
          severity: body.severity ?? "normal",
          title: body.title,
          description: body.description ?? "",
          area: body.area,
          source: "user",
          author: "alex",
          createdAt: Date.now(),
          updatedAt: Date.now(),
          notes: [],
        };
        items.unshift(created);
        return { ok: true, item: created, ...snapshot() };
      }
      if (path.startsWith("/api/app-feedback/") && method === "PATCH") {
        const id = path.split("/").pop()!;
        const body = JSON.parse(init?.body ?? "{}") as Partial<AppFeedbackItem>;
        const target = items.find((i) => i.id === id);
        if (target && body.status) target.status = body.status;
        return { ok: true, item: target, ...snapshot() };
      }
      return snapshot();
    }),
    state: {
      connected: true,
      bots: [
        {
          id: "bot-business",
          name: "Business",
          title: "Dropshipping",
          color: "amber",
          threadId: "thread-business",
          mainThreadId: "thread-business",
          messages: [],
        },
      ],
      groups: [],
    },
  };
});

vi.mock("@/state/store", () => ({
  api: (path: string, init?: { method?: string; body?: string }) => mockData.api(path, init),
  useStore: () => ({ state: mockData.state, dispatch: mockData.dispatch }),
  openThread: (...args: unknown[]) => mockData.openThread(...args),
}));

vi.mock("@/lib/live-events", () => ({
  listenLiveFrames: () => () => {},
}));

vi.mock("@/lib/thread-preferences", () => ({
  useShowThreads: () => false,
}));

let container: HTMLDivElement;
let root: Root | undefined;

beforeEach(() => {
  vi.clearAllMocks();
  setLocale("de");
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  root = undefined;
  container.remove();
  vi.unstubAllGlobals();
});

function setInputValue(input: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto = input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

describe("AppFeedbackPage & profile menu entry", () => {
  it("lists bot-reported issues, lets users submit new entries, and opens the bot's chat thread", async () => {
    openAppFeedbackPage();
    function Harness() {
      const open = useAppFeedbackPage();
      return open ? createElement(AppFeedbackPage) : createElement("div", { "data-closed": "" });
    }

    await act(async () => {
      root!.render(createElement(Harness));
    });
    await act(async () => {
      await Promise.resolve();
    });

    expect(container.textContent).toContain("Bugs & Änderungen");
    expect(container.textContent).toContain("Browser-Login bricht ab");
    expect(container.textContent).toContain("Business");

    // Open composer and submit a user bug.
    const newBtn = container.querySelector<HTMLButtonElement>("[data-feedback-new]")!;
    await act(async () => { newBtn.click(); });

    const titleInput = container.querySelector<HTMLInputElement>("[data-feedback-title]")!;
    const descInput = container.querySelector<HTMLTextAreaElement>("[data-feedback-description]")!;
    await act(async () => {
      setInputValue(titleInput, "Handy-Button reagiert verzögert");
      setInputValue(descInput, "Beim Tippen auf das Menü im Chat");
    });
    const form = container.querySelector<HTMLFormElement>("[data-feedback-form]")!;
    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    await act(async () => {
      await Promise.resolve();
    });

    expect(container.textContent).toContain("Handy-Button reagiert verzögert");

    // Click "Zum Chat" on the bot-reported bug -> navigates to the bot's thread and closes the board.
    const openChatBtn = Array.from(container.querySelectorAll("button")).find((b) => b.textContent?.includes("Zum Chat"))!;
    expect(openChatBtn).toBeTruthy();
    await act(async () => { openChatBtn.click(); });

    expect(mockData.openThread).toHaveBeenCalledWith(
      mockData.dispatch,
      { botId: "bot-business", threadId: "thread-business" },
      mockData.state,
      false,
    );
    expect(container.querySelector("[data-closed]")).toBeTruthy();
  });

  it("includes Bugs & Änderungen with open count badge in the sidebar profile tools menu", () => {
    const onSelect = vi.fn();
    const items = toolMenuItems({
      activeView: "chat",
      automationsNeedYou: false,
      onAutomations: vi.fn(),
      onTeamMap: vi.fn(),
      onAppFeedback: { openCount: 4, active: false, onSelect },
    });
    const entry = items.find((item) => item.key === "app-feedback");
    expect(entry).toBeTruthy();
    expect(entry?.label).toBe("Bugs & Änderungen");
    expect(entry?.value).toBe("4");
    entry?.onSelect();
    expect(onSelect).toHaveBeenCalledOnce();
  });
});
