// LexeBot: this file is new, not part of OpenMausBot.
// LexeBot: typed bridge to the native Android notification & background listener layer (android/…/MainActivity.java).
export interface AndroidNotificationPayload {
  id?: string;
  kind: string;
  title: string;
  body: string;
  botId: string;
  botName?: string;
  threadId: string;
  tag?: string;
  silent?: boolean;
}

export interface AndroidNotificationBridge {
  notificationPermission(): string;
  requestNotificationPermission(): void;
  openNotificationSettings(): void;
  showNotification(payloadJson: string): boolean;
  syncNotificationPrefs(finishedEnabled: boolean, soundsEnabled: boolean, backgroundEnabled: boolean): void;
  setVisibleThread(threadId: string): void;
  takePendingNotification(): string;
}

export interface AndroidNotificationTarget {
  botId: string;
  threadId: string;
}

function normalizePermission(raw: unknown): NotificationPermission {
  if (raw === "granted" || raw === "denied" || raw === "default") return raw;
  return "default";
}

/** Present inside the updated LexeBot Android app; absent on desktop, browsers, and older APKs. */
export function androidNotifications(): AndroidNotificationBridge | null {
  if (typeof window === "undefined") return null;
  const candidate = (window as { LexeBotAndroid?: Partial<AndroidNotificationBridge> }).LexeBotAndroid;
  if (!candidate || typeof candidate.notificationPermission !== "function" || typeof candidate.showNotification !== "function") {
    return null;
  }
  return candidate as AndroidNotificationBridge;
}

export function isAndroidAppShell(): boolean {
  if (typeof window === "undefined") return false;
  return Boolean((window as { LexeBotAndroid?: unknown }).LexeBotAndroid);
}

export function androidNotificationPermission(): NotificationPermission | null {
  const bridge = androidNotifications();
  if (!bridge) return null;
  try {
    return normalizePermission(bridge.notificationPermission());
  } catch {
    return "default";
  }
}

export function requestAndroidNotificationPermission(): Promise<NotificationPermission | null> {
  const bridge = androidNotifications();
  if (!bridge) return Promise.resolve(null);
  const current = androidNotificationPermission();
  if (current === "granted") return Promise.resolve("granted");
  return new Promise((resolve) => {
    let settled = false;
    const finish = (perm: NotificationPermission) => {
      if (settled) return;
      settled = true;
      window.removeEventListener("lexebot-android-notifications", onResult);
      window.removeEventListener("focus", onReturn);
      clearTimeout(timer);
      resolve(perm);
    };
    const onResult = (event: Event) => {
      const detail = (event as CustomEvent<{ permission?: unknown }>).detail;
      finish(normalizePermission(detail?.permission ?? androidNotificationPermission()));
    };
    const onReturn = () => {
      // Returning from Android system notification settings.
      finish(androidNotificationPermission() ?? "default");
    };
    const timer = setTimeout(() => finish(androidNotificationPermission() ?? "default"), 30_000);
    window.addEventListener("lexebot-android-notifications", onResult);
    window.addEventListener("focus", onReturn);
    try {
      bridge.requestNotificationPermission();
    } catch {
      finish(androidNotificationPermission() ?? "default");
    }
  });
}

export function openAndroidNotificationSettings(): boolean {
  const bridge = androidNotifications();
  if (!bridge || typeof bridge.openNotificationSettings !== "function") return false;
  try {
    bridge.openNotificationSettings();
    return true;
  } catch {
    return false;
  }
}

export function showAndroidNotification(payload: AndroidNotificationPayload): boolean {
  const bridge = androidNotifications();
  if (!bridge) return false;
  try {
    return bridge.showNotification(JSON.stringify(payload)) === true;
  } catch {
    return false;
  }
}

export function syncAndroidNotificationPrefs(finishedEnabled: boolean, soundsEnabled: boolean, backgroundEnabled = true): void {
  const bridge = androidNotifications();
  if (!bridge || typeof bridge.syncNotificationPrefs !== "function") return;
  try {
    bridge.syncNotificationPrefs(finishedEnabled, soundsEnabled, backgroundEnabled);
  } catch {
  }
}

export function setAndroidVisibleThread(threadId: string | null): void {
  const bridge = androidNotifications();
  if (!bridge || typeof bridge.setVisibleThread !== "function") return;
  try {
    bridge.setVisibleThread(threadId ?? "");
  } catch {
  }
}

function parseTarget(raw: unknown): AndroidNotificationTarget | null {
  if (!raw) return null;
  let value = raw;
  if (typeof raw === "string") {
    if (!raw.trim()) return null;
    try {
      value = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!value || typeof value !== "object") return null;
  const { botId, threadId } = value as { botId?: unknown; threadId?: unknown };
  if (typeof botId !== "string" || !botId || typeof threadId !== "string" || !threadId) return null;
  return { botId, threadId };
}

export function onAndroidNotificationOpen(handler: (target: AndroidNotificationTarget) => void): () => void {
  if (typeof window === "undefined") return () => {};
  const bridge = androidNotifications();
  if (bridge && typeof bridge.takePendingNotification === "function") {
    try {
      const pending = parseTarget(bridge.takePendingNotification());
      if (pending) handler(pending);
    } catch {
    }
  }
  const onEvent = (event: Event) => {
    const target = parseTarget((event as CustomEvent).detail);
    if (target) handler(target);
  };
  window.addEventListener("lexebot-android-open-notification", onEvent);
  return () => window.removeEventListener("lexebot-android-open-notification", onEvent);
}
