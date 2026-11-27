// LexeBot: changed from the original.
import { useEffect, useState } from "react";
import { t } from "@/lib/i18n";
import {
  androidNotifications,
  openAndroidNotificationSettings,
  showAndroidNotification,
} from "@/lib/android-notifications";
import {
  notificationSoundsEnabled,
  setFinishedNotifications,
  setNotificationFeed,
  setNotificationSounds,
  useFinishedNotifications,
  useNotificationFeed,
  useNotificationSounds,
} from "@/lib/notification-preferences";
import {
  notificationPermissionState,
  notificationsSupported,
  requestNotificationPermission,
} from "@/lib/notify";
import { SettingRow, Switch } from "./SettingsPrimitives";

export function NotificationRows({ simple = false }: { simple?: boolean }) {
  return (
    <>
      <DeviceNotificationsRow simple={simple} />
      <NotificationSoundsRow simple={simple} />
      <NotificationFeedRow simple={simple} />
    </>
  );
}

/** A browser or Android app shows nothing until it is asked from a click; the person may also change the permission elsewhere. */
export function DeviceNotificationsRow({ simple = false }: { simple?: boolean }) {
  const [permission, setPermission] = useState(notificationPermissionState);
  const [testSent, setTestSent] = useState(false);
  const enabled = useFinishedNotifications();
  const isAndroid = Boolean(androidNotifications());
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === "visible") setPermission(notificationPermissionState());
    };
    const onAndroidChange = () => setPermission(notificationPermissionState());
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("lexebot-android-notifications", onAndroidChange);
    return () => {
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("lexebot-android-notifications", onAndroidChange);
    };
  }, []);
  if (!notificationsSupported()) return null;

  const blocked = permission === "denied";
  const toggle = async () => {
    if (permission === "granted") return setFinishedNotifications(!enabled);
    const next = await requestNotificationPermission();
    if (!next) return;
    setPermission(next);
    if (next === "granted") setFinishedNotifications(true);
  };

  const sendTest = () => {
    const ok = showAndroidNotification({
      id: `test-${Date.now()}`,
      kind: "done",
      title: t("settings.deviceNotifications.testTitle"),
      body: t("settings.deviceNotifications.testBody"),
      botId: "lexebot-test",
      botName: "LexeBot",
      threadId: "",
      tag: "lexebot:test",
      silent: !notificationSoundsEnabled(),
    });
    if (ok) {
      setTestSent(true);
      setTimeout(() => setTestSent(false), 3_000);
    }
  };

  const subtitleKey = blocked
    ? (isAndroid ? "settings.deviceNotifications.androidBlocked" : "settings.deviceNotifications.blocked")
    : isAndroid
      ? "settings.deviceNotifications.androidSubtitle"
      : simple
        ? "settings.simple.deviceNotifications"
        : "settings.deviceNotifications.subtitle";

  return (
    <>
      <SettingRow
        title={t("settings.deviceNotifications.title")}
        subtitle={t(subtitleKey)}
      >
        {isAndroid && blocked ? (
          <button
            type="button"
            className="ui-button ui-button-sm"
            onClick={() => openAndroidNotificationSettings()}
          >
            {t("settings.deviceNotifications.openAndroidSettings")}
          </button>
        ) : (
          <Switch
            checked={permission === "granted" && enabled}
            disabled={blocked}
            aria-label={t("settings.deviceNotifications.show")}
            onClick={() => void toggle()}
          />
        )}
      </SettingRow>
      {isAndroid && permission === "granted" && enabled && (
        <SettingRow title={t("settings.deviceNotifications.test")}>
          <button
            type="button"
            className="ui-button ui-button-sm"
            onClick={sendTest}
          >
            {t(testSent ? "settings.deviceNotifications.testSent" : "settings.deviceNotifications.testButton")}
          </button>
        </SettingRow>
      )}
    </>
  );
}

export function NotificationSoundsRow({ simple = false }: { simple?: boolean }) {
  const enabled = useNotificationSounds();
  return (
    <SettingRow title={t("settings.notificationSounds.title")} subtitle={t(simple ? "settings.simple.notificationSounds" : "settings.notificationSounds.subtitle")}>
      <Switch
        checked={enabled}
        aria-label={t("settings.notificationSounds.play")}
        onClick={() => setNotificationSounds(!enabled)}
      />
    </SettingRow>
  );
}

export function NotificationFeedRow({ simple = false }: { simple?: boolean }) {
  const enabled = useNotificationFeed();
  return (
    <SettingRow title={t("settings.notificationFeed.title")} subtitle={t(simple ? "settings.simple.notificationFeed" : "settings.notificationFeed.subtitle")}>
      <Switch
        checked={enabled}
        aria-label={t("settings.notificationFeed.show")}
        onClick={() => setNotificationFeed(!enabled)}
      />
    </SettingRow>
  );
}
