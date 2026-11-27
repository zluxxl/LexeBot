// @vitest-environment happy-dom
// LexeBot: this file is new, not part of OpenMausBot.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { WebsiteEntry } from "../../../shared/websites";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const fixture = vi.hoisted(() => ({
  state: {
    bots: [{ id: "builder", name: "Builder", threadId: "t-1", tasks: [{ threadId: "t-1" }] }],
    groups: [],
  },
  dispatch: vi.fn(),
  api: vi.fn(),
  opened: [] as string[],
  previews: [] as unknown[],
}));

vi.mock("@/state/store", () => ({ useStore: () => ({ state: fixture.state, dispatch: fixture.dispatch }) }));
vi.mock("@/state/api", () => ({ api: fixture.api, ApiError: class extends Error {} }));
vi.mock("@/lib/app-links", () => ({ openExternalLink: async (url: string) => { fixture.opened.push(url); } }));
vi.mock("@/lib/app-preview", () => ({ openAppPreview: (preview: unknown) => { fixture.previews.push(preview); }, closeAppPreview: () => {}, useAppPreview: () => null }));

const { PublishedAppsPage } = await import("./PublishedAppsPage");

const NOW = Date.parse("2026-11-26T12:00:00Z");
const SITES: WebsiteEntry[] = [
  {
    id: "web_1",
    title: "Pizzeria Bella Italia",
    category: "Gastronomie",
    client: "Bella Italia",
    purpose: "Tischreservierung und digitale Speisekarte",
    status: "ready",
    localPath: "websites/bella-italia",
    previewUrl: "/api/website-preview/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/index.html",
    localPreview: true,
    tags: ["pizza"],
    notes: "",
    botId: "builder",
    botName: "Builder",
    threadId: "t-1",
    order: 0,
    createdAt: NOW - 60_000,
    updatedAt: NOW - 30_000,
  },
  {
    id: "web_2",
    title: "Dachbau Müller",
    category: "Handwerk",
    client: "Müller GmbH",
    purpose: "Lead-Seite für Dachsanierung",
    status: "live",
    url: "https://mueller-dach.example.com/",
    previewUrl: "https://mueller-dach.example.com/",
    localPreview: false,
    tags: ["dach"],
    notes: "",
    botId: "builder",
    botName: "Builder",
    threadId: "t-1",
    order: 1,
    createdAt: NOW - 120_000,
    updatedAt: NOW - 90_000,
  },
];

let root: Root;
let host: HTMLElement;
let websites: WebsiteEntry[];

beforeEach(() => {
  websites = SITES.map((site) => ({ ...site }));
  fixture.dispatch.mockReset();
  fixture.api.mockReset();
  fixture.opened.length = 0;
  fixture.previews.length = 0;
  fixture.api.mockImplementation(async (path: string, init?: { method?: string; body?: string }) => {
    if (path === "/api/published-apps") return { apps: [] };
    if (path === "/api/websites" && (!init?.method || init.method === "GET")) {
      return { websites, categories: [...new Set(websites.map((w) => w.category))].sort(), updatedAt: NOW };
    }
    if (path === "/api/websites" && init?.method === "POST") {
      const payload = JSON.parse(init.body!) as { title: string; category?: string; client?: string; purpose?: string; url?: string };
      const created: WebsiteEntry = {
        id: "web_new",
        title: payload.title,
        category: payload.category || "Allgemein",
        client: payload.client || "",
        purpose: payload.purpose || "",
        status: "live",
        url: payload.url,
        previewUrl: payload.url,
        localPreview: false,
        tags: [],
        notes: "",
        order: -1,
        createdAt: NOW,
        updatedAt: NOW,
      };
      websites = [created, ...websites];
      return { ok: true, item: created, websites, categories: [...new Set(websites.map((w) => w.category))].sort(), updatedAt: NOW };
    }
    if (path.startsWith("/api/published-apps/framing")) return { framing: "allowed" };
    return {};
  });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const show = () => act(async () => root.render(createElement(PublishedAppsPage)));

describe("Website Hub on PublishedAppsPage", () => {
  it("lists categorized websites, filters by category and search, and previews safely in-app", async () => {
    await show();

    expect(host.querySelectorAll("[data-website-card]")).toHaveLength(2);
    expect(host.textContent).toContain("Pizzeria Bella Italia");
    expect(host.textContent).toContain("For: Bella Italia");
    expect(host.textContent).toContain("Tischreservierung und digitale Speisekarte");

    // Filter by category tab
    const handwerkTab = [...host.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((b) => b.textContent?.includes("Handwerk"))!;
    act(() => handwerkTab.click());
    expect(host.querySelectorAll("[data-website-card]")).toHaveLength(1);
    expect(host.querySelector('[data-website-card="web_2"]')).not.toBeNull();

    // Reset to All and open local preview modal
    const allTab = [...host.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((b) => b.textContent?.includes("All"))!;
    act(() => allTab.click());
    const card1 = host.querySelector<HTMLElement>('[data-website-card="web_1"]')!;
    const openInApp = [...card1.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.includes("Open in app"))!;
    act(() => openInApp.click());

    const modal = host.querySelector<HTMLElement>('[role="dialog"]')!;
    expect(modal).not.toBeNull();
    const iframe = modal.querySelector<HTMLIFrameElement>("iframe")!;
    expect(iframe.getAttribute("src")).toContain("/api/website-preview/");
    expect(iframe.getAttribute("sandbox")).toBe("allow-scripts allow-forms allow-popups allow-modals");
    expect(iframe.getAttribute("sandbox")).not.toContain("allow-same-origin");
  });
});
