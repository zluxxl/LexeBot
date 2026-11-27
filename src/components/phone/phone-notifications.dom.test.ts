// @vitest-environment happy-dom
// LexeBot: this file is new, not part of OpenMausBot.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLocale } from "@/lib/i18n";
import { showNotification, requestNotificationPermission } from "@/lib/notify";
import { emitPhoneBanner } from "@/lib/phone-banner";
import { setFinishedNotifications, setNotificationSounds } from "@/lib/notification-preferences";
import { DeviceNotificationsRow } from "../NotificationSettingsRows";
import { PhoneDoneToast } from "./PhoneDoneToast";
import type { NotificationLogEntry } from "../../../shared/notification";

const storeMock = vi.hoisted(() => ({
  dispatch: vi.fn(),
  api: vi.fn(async (..._args: unknown[]) => ({ ok: true })),
  openThread: vi.fn((..._args: unknown[]) => {}),
  state: {
    bots: [
      {
        id: "bot-business",
        name: "Business",
        title: "Dropshipping",
        color: "amber",
        threadId: "thread-business",
        mainThreadId: "thread-business",
        messages: [],
        notifications: true,
      },
    ],
    groups: [],
    appSettingsOpen: false,
    notifications: [],
  },
}));

vi.mock("@/state/store", () => ({
  api: (...args: unknown[]) => storeMock.api(...args),
  useStore: () => ({ state: storeMock.state, dispatch: storeMock.dispatch }),
  openThread: (...args: unknown[]) => storeMock.openThread(...args),
}));

vi.mock("@/lib/thread-preferences", () => ({
  useShowThreads: () => false,
}));

function installAndroidBridge(initialPermission: NotificationPermission = "granted") {
  let perm = initialPermission;
  const shown: Array<Record<string, unknown>> = [];
  const openSettings = vi.fn();
  const syncPrefs = vi.fn();
  const requestPerm = vi.fn(() => {
    perm = "granted";
    window.dispatchEvent(new CustomEvent("lexebot-android-notifications", { detail: { permission: "granted" } }));
  });
  const bridge = {
    state: () => JSON.stringify({ username: "alex", stayLocal: false }),
    signOut: vi.fn(),
    notificationPermission: () => perm,
    requestNotificationPermission: requestPerm,
    openNotificationSettings: openSettings,
    showNotification: vi.fn((raw: string) => {
      shown.push(JSON.parse(raw) as Record<string, unknown>);
      return true;
    }),
    syncNotificationPrefs: syncPrefs,
    setVisibleThread: vi.fn(),
    takePendingNotification: () => "",
  };
  (window as unknown as { LexeBotAndroid?: typeof bridge }).LexeBotAndroid = bridge;
  return {
    bridge,
    shown,
    openSettings,
    syncPrefs,
    requestPerm,
    setPerm: (next: NotificationPermission) => { perm = next; },
  };
}

let container: HTMLDivElement;
let root: Root | undefined;

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  setFinishedNotifications(true);
  setNotificationSounds(true);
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
  delete (window as unknown as { LexeBotAndroid?: unknown }).LexeBotAndroid;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Android notification bridge", () => {
  it("delivers native notifications even when Web Notification API is absent in WebView", async () => {
    vi.stubGlobal("Notification", undefined);
    const android = installAndroidBridge("default");
    expect(await requestNotificationPermission()).toBe("granted");
    expect(android.requestPerm).toHaveBeenCalledOnce();

    showNotification(
      {
        id: "notif-1",
        kind: "done",
        botId: "bot-business",
        botName: "Business",
        threadId: "thread-business",
        title: "Business ist fertig",
        body: "5 Produktideen sind fertig. Soll ich zuerst Research oder den Shopify-Store starten?",
      },
      vi.fn(),
      null,
      "other-thread",
    );

    expect(android.shown).toHaveLength(1);
    expect(android.shown[0]).toMatchObject({
      id: "notif-1",
      kind: "done",
      title: "Business ist fertig",
      body: "5 Produktideen sind fertig. Soll ich zuerst Research oder den Shopify-Store starten?",
      botId: "bot-business",
      threadId: "thread-business",
      silent: false,
    });
  });

  it("shows Android settings switch, test button, and open-settings fallback when blocked", async () => {
    vi.stubGlobal("Notification", undefined);
    const android = installAndroidBridge("granted");

    await act(async () => {
      root!.render(createElement(DeviceNotificationsRow, { simple: true }));
    });
    expect(container.textContent).toContain("kurzen Zusammenfassung");
    const testBtn = Array.from(container.querySelectorAll("button")).find((btn) => btn.textContent?.includes("Testen"));
    expect(testBtn).toBeTruthy();

    await act(async () => { testBtn!.click(); });
    expect(android.shown).toHaveLength(1);
    expect(android.shown[0]?.title).toBe("LexeBot ist fertig");

    android.setPerm("denied");
    await act(async () => {
      window.dispatchEvent(new CustomEvent("lexebot-android-notifications", { detail: { permission: "denied" } }));
    });
    const settingsBtn = Array.from(container.querySelectorAll("button")).find((btn) => btn.textContent?.includes("Einstellungen"));
    expect(settingsBtn).toBeTruthy();
    await act(async () => { settingsBtn!.click(); });
    expect(android.openSettings).toHaveBeenCalledOnce();
  });
});

describe("PhoneDoneToast", () => {
  const entry: NotificationLogEntry = {
    id: "done-42",
    at: Date.now(),
    read: false,
    kind: "done",
    botId: "bot-business",
    botName: "Business",
    threadId: "thread-business",
    title: "Business ist fertig",
    body: "Die 5 Produktideen sind bereit. Soll ich mit dem Shopify-Store weitermachen?",
  };

  it("shows the short summary banner on phone when on Bots list or another chat, and opens the thread on tap", async () => {
    const onOpenThread = vi.fn();
    await act(async () => {
      root!.render(createElement(PhoneDoneToast, { drawerOpen: true, onOpenThread }));
    });

    await act(async () => {
      emitPhoneBanner(entry, "thread-business");
    });

    const toast = container.querySelector('[data-phone-done-toast="done"]');
    expect(toast).toBeTruthy();
    expect(toast!.textContent).toContain("Business ist fertig");
    expect(toast!.textContent).toContain("Die 5 Produktideen sind bereit");

    const openBtn = toast!.querySelector("button")!;
    await act(async () => { openBtn.click(); });

    expect(storeMock.openThread).toHaveBeenCalledWith(
      storeMock.dispatch,
      { botId: "bot-business", threadId: "thread-business" },
      storeMock.state,
      false,
    );
    expect(onOpenThread).toHaveBeenCalledOnce();
    expect(container.querySelector('[data-phone-done-toast]')).toBeNull();
  });

  it("stays quiet when the user is already viewing the exact open thread", async () => {
    await act(async () => {
      root!.render(createElement(PhoneDoneToast, { drawerOpen: false, onOpenThread: vi.fn() }));
    });

    await act(async () => {
      emitPhoneBanner(entry, "thread-business");
    });

    expect(container.querySelector('[data-phone-done-toast]')).toBeNull();
  });
});
