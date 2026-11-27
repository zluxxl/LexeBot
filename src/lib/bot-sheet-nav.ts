// LexeBot: this file is new, not part of OpenMausBot.
//
// Zero-dependency navigation state for both the per-bot side panel and the dedicated
// full-page "Notizblätter" view, safe to import from state/thread-navigation without cycles.
import { useSyncExternalStore } from "react";

export interface BotSheetPanelState {
  botId: string;
  expanded: boolean;
  opener: HTMLElement | null;
}

let panelState: BotSheetPanelState | null = null;
const panelListeners = new Set<() => void>();

function setPanel(next: BotSheetPanelState | null): void {
  if (
    panelState === next ||
    (panelState && next && panelState.botId === next.botId && panelState.expanded === next.expanded && panelState.opener === next.opener)
  ) {
    return;
  }
  panelState = next;
  for (const listener of panelListeners) listener();
}

export function currentBotSheetPanel(): BotSheetPanelState | null {
  return panelState;
}

export function openBotSheet(botId: string, opener: HTMLElement | null = null): void {
  setPanel({ botId, expanded: panelState?.botId === botId ? panelState.expanded : false, opener });
}

export function closeBotSheet(): void {
  setPanel(null);
}

export function setBotSheetExpanded(expanded: boolean): void {
  if (!panelState) return;
  setPanel({ ...panelState, expanded });
}

export function useBotSheetPanel(): BotSheetPanelState | null {
  return useSyncExternalStore(
    (listener) => {
      panelListeners.add(listener);
      return () => { panelListeners.delete(listener); };
    },
    () => panelState,
    () => null,
  );
}

export interface BotSheetsPageState {
  open: boolean;
  /** null shows the clean "All bots" overview; a botId shows that bot's full Notion page. */
  botId: string | null;
}

const CLOSED_PAGE: BotSheetsPageState = Object.freeze({ open: false, botId: null });
let pageState: BotSheetsPageState = CLOSED_PAGE;
const pageListeners = new Set<() => void>();

function setPage(next: BotSheetsPageState): void {
  if (pageState.open === next.open && pageState.botId === next.botId) return;
  pageState = next;
  for (const listener of pageListeners) listener();
}

export function openBotSheetsPage(botId: string | null = null): void {
  closeBotSheet();
  setPage({ open: true, botId });
}

export function selectBotSheetsPageBot(botId: string | null): void {
  if (!pageState.open) {
    openBotSheetsPage(botId);
    return;
  }
  setPage({ open: true, botId });
}

export function closeBotSheetsPage(): void {
  setPage(CLOSED_PAGE);
}

export function toggleBotSheetsPage(botId: string | null = null): void {
  if (pageState.open && pageState.botId === botId) {
    closeBotSheetsPage();
    return;
  }
  openBotSheetsPage(botId);
}

export function useBotSheetsPage(): BotSheetsPageState {
  return useSyncExternalStore(
    (listener) => {
      pageListeners.add(listener);
      return () => { pageListeners.delete(listener); };
    },
    () => pageState,
    () => CLOSED_PAGE,
  );
}
