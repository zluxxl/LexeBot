// LexeBot: changed from the original.
import { useEffect, useState } from "react";
import { openChatLink } from "@/components/ThreadRefs";
import { onAndroidNotificationOpen, setAndroidVisibleThread, syncAndroidNotificationPrefs } from "@/lib/android-notifications";
import { finishedNotificationsEnabled, notificationSoundsEnabled } from "@/lib/notification-preferences";
import { useShowThreads } from "@/lib/thread-preferences";
import { takeThreadLinkFromLocation } from "@/lib/thread-refs";
import { openThread, visibleNotificationThread, type Action, type AppState, type ThreadTarget } from "@/state/store";

export function useExternalChatLinks(state: AppState, dispatch: (action: Action) => void): void {
  const [link, setLink] = useState<string | null>(null);
  const showThreads = useShowThreads();
  useEffect(() => {
    const fromAddress = takeThreadLinkFromLocation();
    if (fromAddress) setLink(fromAddress);
    return window.ogb?.onChatLink?.(setLink);
  }, []);
  useEffect(() => {
    if (!link || !state.hydrated) return;
    setLink(null);
    if (state.appSettingsOpen) dispatch({ type: "toggleAppSettings", open: false });
    if (state.shortcutsOpen) dispatch({ type: "toggleShortcuts", open: false });
    openChatLink(dispatch, link, state, showThreads);
  }, [link, state, showThreads, dispatch]);
}

/** A click on a desktop or Android notification brought this page up, maybe a page just loaded for it. */
export function useDesktopNotificationOpens(
  state: AppState,
  dispatch: (action: Action) => void,
  onOpen?: () => void,
): void {
  const [target, setTarget] = useState<ThreadTarget | null>(null);
  const showThreads = useShowThreads();
  const visibleThread = visibleNotificationThread(state);
  useEffect(() => {
    syncAndroidNotificationPrefs(finishedNotificationsEnabled(), notificationSoundsEnabled());
    const stopDesktop = window.ogb?.desktopNotifications?.onOpen(setTarget);
    const stopAndroid = onAndroidNotificationOpen(setTarget);
    return () => {
      stopDesktop?.();
      stopAndroid();
    };
  }, []);
  useEffect(() => {
    setAndroidVisibleThread(visibleThread);
  }, [visibleThread]);
  useEffect(() => {
    if (!target || !state.hydrated) return;
    setTarget(null);
    if (state.appSettingsOpen) dispatch({ type: "toggleAppSettings", open: false });
    openThread(dispatch, target, state, showThreads);
    onOpen?.();
  }, [target, state, showThreads, dispatch, onOpen]);
}
