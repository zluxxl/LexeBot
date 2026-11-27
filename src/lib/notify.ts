// LexeBot: changed from the original.
import type { Notification } from "../../shared/notification";
import { plainPreviewText } from "../../shared/plain-preview";
import {
  androidNotificationPermission,
  androidNotifications,
  requestAndroidNotificationPermission,
  showAndroidNotification,
} from "./android-notifications";
import { finishedNotificationsEnabled, notificationSoundsEnabled } from "./notification-preferences";

export type NotifyFrame = Notification & { id?: string };

export type NotificationTarget = Pick<NotifyFrame, "botId" | "threadId">;

/** On a team's page in the desktop app, its name: notifications then say which place they come from ("Acme · Scout"). */
let placeName: string | null = null;
export function setNotificationPlace(name: string | null) {
  placeName = name;
}

export function notificationsSupported(): boolean {
  return Boolean(androidNotifications()) || typeof Notification !== "undefined";
}

export function notificationPermissionState(): NotificationPermission {
  return androidNotificationPermission() ?? (typeof Notification !== "undefined" ? Notification.permission : "default");
}

/** Call from the click: browsers may reject a permission request made later from an SSE frame. Resolves to the permission now in force. */
export async function requestNotificationPermission(): Promise<NotificationPermission | null> {
  if (androidNotifications()) return requestAndroidNotificationPermission();
  if (typeof Notification === "undefined") return null;
  try {
    return Notification.permission === "default" ? await Notification.requestPermission() : Notification.permission;
  } catch {
    return Notification.permission;
  }
}

export interface NotificationBotIdentity {
  id: string;
  avatarUrl?: string | null;
}

export function buildNotificationOptions(bot: NotificationBotIdentity): NotificationOptions {
  return { tag: `lexebot:${bot.id}`, icon: bot.avatarUrl ?? undefined };
}

export function showNotification(
  frame: NotifyFrame,
  onOpen: (target: NotificationTarget) => void,
  avatarUrl?: string | null,
  visibleThreadId?: string | null,
) {
  const android = androidNotifications();
  if (!android && typeof Notification === "undefined") return;
  if (frame.kind === "done" && !finishedNotificationsEnabled()) return;
  const spend = frame.kind === "spend";
  if (!spend && document.hasFocus() && visibleThreadId === frame.threadId) return;

  const title = placeName ? `${placeName} · ${frame.title}` : frame.title;
  // Entries saved before the harness spoke plain text still carry Markdown.
  const body = plainPreviewText(frame.body);
  const options: NotificationOptions = {
    body,
    ...buildNotificationOptions({ id: frame.botId, avatarUrl }),
    ...(spend ? { tag: "lexebot:spend", icon: undefined } : {}),
    ...(notificationSoundsEnabled() ? {} : { silent: true }),
  };

  if (android) {
    if (androidNotificationPermission() !== "granted") return;
    showAndroidNotification({
      id: frame.id,
      kind: frame.kind,
      title,
      body,
      botId: frame.botId,
      botName: frame.botName,
      threadId: frame.threadId,
      tag: options.tag,
      silent: options.silent === true,
    });
    return;
  }

  if (Notification.permission !== "granted") return;

  const shownByPage = () => {
    new Notification(title, options).onclick = () => {
      window.focus();
      onOpen({ botId: frame.botId, threadId: frame.threadId });
    };
  };
  const desktop = window.ogb?.desktopNotifications;
  if (!desktop) return shownByPage();
  void desktop.show({
    title, body, tag: options.tag, silent: options.silent === true, picture: options.icon, botId: frame.botId, threadId: frame.threadId,
  }).then((shown) => { if (!shown) shownByPage(); }, shownByPage);
}
