// LexeBot: this file is new, not part of OpenMausBot.
//
// Quick per-bot Notion-style focus sheet rendered beside the chat, with a 1-click jump
// to the full dedicated "Notizblätter" page (`openBotSheetsPage(bot.id)`).
import { useEffect, useRef, useState } from "react";
import { Maximize2, X } from "lucide-react";

import { useCaptionChrome } from "@/components/DesktopCapabilities";
import { useAppPreview } from "@/lib/app-preview";
import {
  closeBotSheet,
  openBotSheet,
  openBotSheetsPage,
  useBotSheetPanel,
} from "@/lib/bot-sheet";
import { cn } from "@/lib/cn";
import { useFilePreview } from "@/lib/file-preview";
import { t } from "@/lib/i18n";
import { useRoomPanel } from "@/lib/room-panel";
import { useStore, type Bot } from "@/state/store";
import { BotAvatar } from "./Avatar";
import { BotSheetDocument, type SheetSaveState } from "./BotSheetDocument";
import { PANEL_MIN_WIDTH, useComputerPanelResize } from "./computer-panel-resize";

/** Shows the bot's Notion-style sheet beside the chat; keeps following when switching bots, and yields to other side panels. */
export function BotSheetPanel({ bot }: { bot: Bot }) {
  const panel = useBotSheetPanel();
  const appPreview = useAppPreview();
  const filePreview = useFilePreview();
  const roomPanel = useRoomPanel();
  const { state } = useStore();

  const otherPanel =
    state.computerOpen ||
    state.settingsOpen ||
    state.inspectorOpen ||
    state.activityOpen ||
    appPreview !== null ||
    filePreview !== null ||
    roomPanel !== null;
  const hadOther = useRef(otherPanel);
  useEffect(() => {
    if (otherPanel && !hadOther.current) closeBotSheet();
    hadOther.current = otherPanel;
  }, [otherPanel]);

  useEffect(() => {
    if (panel && panel.botId !== bot.id && state.activeView === "chat") {
      openBotSheet(bot.id, null);
    }
  }, [bot.id, panel, state.activeView]);

  if (!panel || otherPanel || state.activeView !== "chat") return null;
  return <BotSheetSurface key={bot.id} bot={bot} opener={panel.opener} />;
}

function BotSheetSurface({ bot, opener }: { bot: Bot; opener: HTMLElement | null }) {
  const { dragProps } = useCaptionChrome();
  const { panelWidth, maxWidth, separatorRef, separatorWidth, onSeparatorKeyDown, onResizeStart, onResizeMove, onResizeEnd } = useComputerPanelResize();
  const [saveState, setSaveState] = useState<SheetSaveState>("idle");

  const dismiss = () => {
    closeBotSheet();
    if (opener?.isConnected) opener.focus({ preventScroll: true });
  };

  const saveHint =
    saveState === "saving" ? t("common.saving")
      : saveState === "saved" ? t("common.saved")
        : saveState === "error" ? t("botSheet.saveError") : "";

  return (
    <aside
      aria-label={t("botSheet.panelAria", { name: bot.name })}
      data-bot-sheet={bot.id}
      style={{ width: panelWidth }}
      className="animate-panel-in relative flex h-full shrink-0 flex-col border-s border-hairline/40 bg-app text-ink motion-reduce:animate-none max-md:absolute max-md:inset-0 max-md:z-40 max-md:w-full!"
    >
      <div
        ref={separatorRef}
        role="separator"
        aria-orientation="vertical"
        aria-label={t("computer.resizeAria")}
        aria-valuemin={PANEL_MIN_WIDTH}
        aria-valuemax={maxWidth}
        aria-valuenow={separatorWidth ?? undefined}
        tabIndex={0}
        onKeyDown={onSeparatorKeyDown}
        onPointerDown={onResizeStart}
        onPointerMove={onResizeMove}
        onPointerUp={onResizeEnd}
        onPointerCancel={onResizeEnd}
        className="absolute inset-y-0 start-0 z-10 w-1.5 cursor-col-resize hover:bg-accent/40 focus-visible:bg-accent/60 max-md:hidden"
      />

      <header
        {...dragProps}
        className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-hairline/30 px-4"
      >
        <div className="flex min-w-0 items-center gap-2">
          <BotAvatar bot={bot} size={20} />
          <span className="truncate text-[13px] font-medium text-ink-secondary">{t("botSheet.headerLabel")}</span>
          {saveHint && (
            <span
              role="status"
              aria-live="polite"
              className={cn(
                "text-[11.5px] leading-4",
                saveState === "error" ? "text-danger" : "text-ink-tertiary",
              )}
            >
              · {saveHint}
            </span>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            data-bot-sheet-expand=""
            aria-label={t("botSheet.openFullPage")}
            title={t("botSheet.openFullPage")}
            onClick={() => openBotSheetsPage(bot.id)}
            className="ui-icon-button"
          >
            <Maximize2 size={15} aria-hidden="true" />
          </button>
          <button
            type="button"
            data-bot-sheet-close=""
            aria-label={t("botSheet.close")}
            title={t("botSheet.close")}
            onClick={dismiss}
            className="ui-icon-button"
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-y-contain">
        <BotSheetDocument
          bot={bot}
          maxWidthClass="max-w-[640px]"
          onSaveStateChange={setSaveState}
          onEscapeUnhandled={dismiss}
        />
      </div>
    </aside>
  );
}
