// LexeBot: this file is new, not part of OpenMausBot.
// The extra rows of Settings → Darstellung: accent colour, background, text size, corners, density, message style,
// figures in the chat and motion (src/lib/lexe-look.ts).
import { useRef, useState } from "react";
import { ImagePlus, Minus, Plus } from "lucide-react";
import { t } from "@/lib/i18n";
import { cn } from "@/lib/cn";
import {
  ACCENT_COLORS, TEXT_SCALES, readBackdropImage, saveBackdropImage, setLook, useLook,
  type Backdrop, type Corners, type Density, type MessageStyle, type Motion,
} from "@/lib/lexe-look";
import { Segmented, SettingRow, Switch } from "./SettingsPrimitives";

export function AccentRow() {
  const look = useLook();
  const custom = useRef<HTMLInputElement>(null);
  const swatch = "size-6 shrink-0 rounded-full transition-transform hover:scale-110";
  const ring = "ring-2 ring-ink ring-offset-2 ring-offset-(--color-card)";
  return (
    <SettingRow title={t("lexeLook.accent.title")} subtitle={t("lexeLook.accent.line")}>
      <div className="flex flex-wrap items-center justify-end gap-2" role="radiogroup" aria-label={t("lexeLook.accent.title")}>
        <button type="button" role="radio" aria-checked={look.accent === "theme"} onClick={() => setLook({ accent: "theme" })}
          className={cn("h-7 rounded-full px-2.5 text-[12.5px]", look.accent === "theme" ? "bg-ink/[0.12] text-ink" : "bg-ink/[0.05] text-ink-secondary hover:text-ink")}>
          {t("lexeLook.fromTheme")}
        </button>
        {(Object.keys(ACCENT_COLORS) as Array<keyof typeof ACCENT_COLORS>).map((id) => (
          <button key={id} type="button" role="radio" aria-checked={look.accent === id} aria-label={t(`lexeLook.accent.${id}`)} title={t(`lexeLook.accent.${id}`)}
            onClick={() => setLook({ accent: id })} className={cn(swatch, look.accent === id && ring)} style={{ background: ACCENT_COLORS[id] }} />
        ))}
        <button type="button" role="radio" aria-checked={look.accent === "custom"} aria-label={t("lexeLook.accent.custom")} title={t("lexeLook.accent.custom")}
          onClick={() => custom.current?.click()} className={cn(swatch, look.accent === "custom" && ring)}
          style={{ background: look.accent === "custom" ? look.customAccent : "conic-gradient(#ff4d4d, #ffd84d, #4dff88, #4dd8ff, #6b4dff, #ff4dd2, #ff4d4d)" }} />
        <input ref={custom} type="color" className="sr-only" tabIndex={-1} aria-hidden="true" value={look.customAccent}
          onChange={(event) => setLook({ accent: "custom", customAccent: event.target.value })} />
      </div>
    </SettingRow>
  );
}

export function BackdropRow() {
  const look = useLook();
  const file = useRef<HTMLInputElement>(null);
  const [error, setError] = useState("");
  const options: Array<{ value: Backdrop; label: string }> = (["theme", "plain", "gradient", "glass", "pattern", "image"] as const)
    .map((value) => ({ value, label: t(`lexeLook.backdrop.${value}`) }));
  const choose = (value: Backdrop) => {
    if (value === "image") { file.current?.click(); return; }
    setLook({ backdrop: value });
  };
  return (
    <SettingRow title={t("lexeLook.backdrop.title")} subtitle={error || t("lexeLook.backdrop.line")}>
      <div className="flex flex-wrap items-center justify-end gap-2">
        <Segmented value={look.backdrop === "image" && !readBackdropImage() ? "theme" : look.backdrop} options={options} onChange={choose} label={t("lexeLook.backdrop.title")} />
        {look.backdrop === "image" && (
          <button type="button" className="ui-button flex items-center gap-1.5" onClick={() => file.current?.click()}>
            <ImagePlus size={14} aria-hidden="true" />{t("lexeLook.backdrop.otherImage")}
          </button>
        )}
        <input ref={file} type="file" accept="image/png,image/jpeg,image/webp,image/gif" className="sr-only" tabIndex={-1} aria-hidden="true"
          onChange={(event) => {
            const picked = event.target.files?.[0];
            event.target.value = "";
            if (!picked) return;
            setError("");
            saveBackdropImage(picked).catch(() => setError(t("lexeLook.backdrop.imageFailed")));
          }} />
      </div>
    </SettingRow>
  );
}

export function TextSizeRow() {
  const look = useLook();
  const at = Math.max(0, TEXT_SCALES.findIndex((scale) => Math.abs(scale - look.textScale) < 0.001));
  const step = (by: number) => setLook({ textScale: TEXT_SCALES[Math.min(TEXT_SCALES.length - 1, Math.max(0, at + by))]! });
  const desktop = typeof window !== "undefined" && Boolean(window.ogb?.setTextZoom);
  return (
    <SettingRow title={t("lexeLook.textSize.title")} subtitle={desktop ? t("lexeLook.textSize.line") : t("lexeLook.textSize.browser")}>
      <div className="flex items-center gap-2" data-lexe-text-size="">
        <button type="button" className="ui-icon-button flex size-7 items-center justify-center rounded-full bg-ink/[0.05] disabled:opacity-40" disabled={!desktop || at === 0}
          aria-label={t("lexeLook.textSize.smaller")} onClick={() => step(-1)}><Minus size={14} /></button>
        <input type="range" min={0} max={TEXT_SCALES.length - 1} step={1} value={at} disabled={!desktop} aria-label={t("lexeLook.textSize.title")}
          onChange={(event) => setLook({ textScale: TEXT_SCALES[Number(event.target.value)]! })} className="w-28 accent-(--color-accent)" />
        <button type="button" className="ui-icon-button flex size-7 items-center justify-center rounded-full bg-ink/[0.05] disabled:opacity-40" disabled={!desktop || at === TEXT_SCALES.length - 1}
          aria-label={t("lexeLook.textSize.bigger")} onClick={() => step(1)}><Plus size={14} /></button>
        <span className="w-11 text-right text-[12.5px] tabular-nums text-ink-secondary">{Math.round(look.textScale * 100)} %</span>
      </div>
    </SettingRow>
  );
}

function SegmentRow<T extends string>({ title, subtitle, value, values, keyPrefix, onChange }: {
  title: string; subtitle?: string; value: T; values: readonly T[]; keyPrefix: string; onChange: (value: T) => void;
}) {
  return (
    <SettingRow title={title} subtitle={subtitle}>
      <Segmented value={value} label={title} onChange={onChange}
        options={values.map((option) => ({ value: option, label: t(`${keyPrefix}.${option}` as never) }))} />
    </SettingRow>
  );
}

export function CornersRow() {
  const look = useLook();
  return <SegmentRow<Corners> title={t("lexeLook.corners.title")} subtitle={t("lexeLook.corners.line")} value={look.corners}
    values={["sharp", "normal", "round"]} keyPrefix="lexeLook.corners" onChange={(corners) => setLook({ corners })} />;
}

export function DensityRow() {
  const look = useLook();
  return <SegmentRow<Density> title={t("lexeLook.density.title")} subtitle={t("lexeLook.density.line")} value={look.density}
    values={["compact", "normal", "airy"]} keyPrefix="lexeLook.density" onChange={(density) => setLook({ density })} />;
}

export function MessageStyleRow() {
  const look = useLook();
  return <SegmentRow<MessageStyle> title={t("lexeLook.messageStyle.title")} subtitle={t("lexeLook.messageStyle.line")} value={look.messageStyle}
    values={["bubbles", "flat", "outline"]} keyPrefix="lexeLook.messageStyle" onChange={(messageStyle) => setLook({ messageStyle })} />;
}

export function MotionRow() {
  const look = useLook();
  return <SegmentRow<Motion> title={t("lexeLook.motion.title")} subtitle={t("lexeLook.motion.line")} value={look.motion}
    values={["full", "reduced", "off"]} keyPrefix="lexeLook.motion" onChange={(motion) => setLook({ motion })} />;
}

function SwitchRow({ title, subtitle, checked, disabled, onChange }: { title: string; subtitle?: string; checked: boolean; disabled?: boolean; onChange: (on: boolean) => void }) {
  return (
    <SettingRow title={title} subtitle={subtitle}>
      <Switch checked={checked} disabled={disabled} aria-label={title} onClick={() => onChange(!checked)} />
    </SettingRow>
  );
}

export function ChatFiguresRow() {
  const look = useLook();
  return <SwitchRow title={t("lexeLook.chatFigures.title")} subtitle={t("lexeLook.chatFigures.line")} checked={look.chatFigures}
    onChange={(chatFigures) => setLook({ chatFigures })} />;
}

export function FollowPointerRow() {
  const look = useLook();
  return <SwitchRow title={t("lexeLook.followPointer.title")} subtitle={look.motion === "full" ? t("lexeLook.followPointer.line") : t("lexeLook.followPointer.needsMotion")}
    checked={look.followPointer && look.motion === "full"} disabled={look.motion !== "full"} onChange={(followPointer) => setLook({ followPointer })} />;
}
