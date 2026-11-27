// LexeBot: this file is new, not part of OpenMausBot.
// The extra look settings of Settings → Darstellung: accent colour, background, text size, corners, density, message
// style, figures in the chat, motion and the figures' gaze. Kept per device in localStorage, like the skin and the font,
// and worn as data attributes on <html> (styles.css, "LexeBot looks").
import { useSyncExternalStore } from "react";
import { readSkin, subscribeSkin, type SkinId } from "./skins";

export const ACCENT_CHOICES = ["theme", "gold", "blue", "green", "pink", "orange", "violet", "red", "custom"] as const;
export const BACKDROPS = ["theme", "plain", "gradient", "glass", "pattern", "image"] as const;
export const CORNERS = ["sharp", "normal", "round"] as const;
export const DENSITIES = ["compact", "normal", "airy"] as const;
export const MESSAGE_STYLES = ["bubbles", "flat", "outline"] as const;
export const MOTIONS = ["full", "reduced", "off"] as const;
export const TEXT_SCALES = [0.85, 0.9, 1, 1.1, 1.2, 1.3, 1.4] as const;

export type AccentChoice = (typeof ACCENT_CHOICES)[number];
export type Backdrop = (typeof BACKDROPS)[number];
export type Corners = (typeof CORNERS)[number];
export type Density = (typeof DENSITIES)[number];
export type MessageStyle = (typeof MESSAGE_STYLES)[number];
export type Motion = (typeof MOTIONS)[number];

export interface LexeLook {
  accent: AccentChoice;
  /** #rrggbb, worn when `accent` is "custom". */
  customAccent: string;
  backdrop: Backdrop;
  textScale: number;
  corners: Corners;
  density: Density;
  messageStyle: MessageStyle;
  chatFigures: boolean;
  motion: Motion;
  followPointer: boolean;
}

export const DEFAULT_LOOK: LexeLook = {
  accent: "theme", customAccent: "#e6b422", backdrop: "theme", textScale: 1, corners: "normal", density: "normal",
  messageStyle: "bubbles", chatFigures: true, motion: "full", followPointer: true,
};

export const ACCENT_COLORS: Record<Exclude<AccentChoice, "theme" | "custom">, string> = {
  gold: "#e6b422", blue: "#1084fe", green: "#2fbf71", pink: "#ec3fb4", orange: "#ff7a45", violet: "#8b7bff", red: "#ef4452",
};

/** Skins whose page is light: their accent text goes darker instead of lighter. */
const LIGHT_SKINS: ReadonlySet<SkinId> = new Set(["atelier", "lagoon", "linen", "daylight", "meadow", "pop", "sakura", "arctic"]);
/** Skins that bring their own background (styles.css `--skin-backdrop`). */
const SKINS_WITH_BACKDROP: ReadonlySet<SkinId> = new Set(["gold", "neon", "deepsea", "sunset", "glass", "terminal", "sakura", "arctic", "aurora"]);

const KEY = "lexe-look";
const IMAGE_KEY = "lexe-look-image";

function store(): Storage | undefined {
  try { return typeof localStorage === "undefined" ? undefined : localStorage; } catch { return undefined; }
}

const oneOf = <T extends string>(list: readonly T[], value: unknown, fallback: T): T => (list.includes(value as T) ? value as T : fallback);

/** A stored look, with every unknown or missing field at its default. */
export function parseLook(raw: unknown): LexeLook {
  const value = raw && typeof raw === "object" ? raw as Record<string, unknown> : {};
  const scale = typeof value.textScale === "number" && value.textScale >= 0.8 && value.textScale <= 1.5 ? value.textScale : 1;
  const custom = typeof value.customAccent === "string" && /^#[0-9a-f]{6}$/i.test(value.customAccent) ? value.customAccent : DEFAULT_LOOK.customAccent;
  return {
    accent: oneOf(ACCENT_CHOICES, value.accent, "theme"), customAccent: custom, backdrop: oneOf(BACKDROPS, value.backdrop, "theme"),
    textScale: scale, corners: oneOf(CORNERS, value.corners, "normal"), density: oneOf(DENSITIES, value.density, "normal"),
    messageStyle: oneOf(MESSAGE_STYLES, value.messageStyle, "bubbles"), chatFigures: value.chatFigures !== false,
    motion: oneOf(MOTIONS, value.motion, "full"), followPointer: value.followPointer !== false,
  };
}

let current: LexeLook = readStored();
const listeners = new Set<() => void>();

function readStored(): LexeLook {
  try { return parseLook(JSON.parse(store()?.getItem(KEY) ?? "null")); } catch { return { ...DEFAULT_LOOK }; }
}

export function readLook(): LexeLook { return current; }

export function subscribeLook(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function useLook(): LexeLook {
  return useSyncExternalStore(subscribeLook, readLook, readLook);
}

export function setLook(patch: Partial<LexeLook>): void {
  current = parseLook({ ...current, ...patch });
  try { store()?.setItem(KEY, JSON.stringify(current)); } catch { /* storage blocked: the look still applies here */ }
  applyLook();
  for (const listener of listeners) listener();
}

export function resetLexeLook(): void {
  try { store()?.removeItem(IMAGE_KEY); } catch { /* nothing kept */ }
  setLook({ ...DEFAULT_LOOK });
}

const SAFE_BACKDROP_DATA_URL = /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;

/** The person's own background picture, as a data URL, or null. */
export function readBackdropImage(): string | null {
  try {
    const stored = store()?.getItem(IMAGE_KEY) ?? null;
    return stored && SAFE_BACKDROP_DATA_URL.test(stored) ? stored : null;
  } catch {
    return null;
  }
}

/** Keeps a picture as the background: scaled to at most 1920 px and stored as JPEG so it fits the page's storage. */
export async function saveBackdropImage(file: File): Promise<void> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 1920 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const url = canvas.toDataURL("image/jpeg", 0.82);
  store()?.setItem(IMAGE_KEY, url);
  setLook({ backdrop: "image" });
}

function hexRgb(hex: string): [number, number, number] {
  return [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16)) as [number, number, number];
}

/** Black or white, whichever reads better on `hex`. */
export function inkOn(hex: string): string {
  const [r, g, b] = hexRgb(hex).map((channel) => {
    const c = channel / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  const light = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return light > 0.36 ? "#111111" : "#ffffff";
}

export function accentHex(look: LexeLook): string | null {
  if (look.accent === "theme") return null;
  return look.accent === "custom" ? look.customAccent : ACCENT_COLORS[look.accent];
}

function accentCss(hex: string, light: boolean): string {
  const toward = light ? "black" : "white";
  return `:root:root[data-accent] {
  --color-accent: ${hex};
  --color-accent-border: color-mix(in srgb, ${hex} 78%, ${toward});
  --color-accent-text: color-mix(in srgb, ${hex} ${light ? 72 : 68}%, ${toward});
  --color-focus: color-mix(in srgb, ${hex} 85%, ${toward});
  --color-accent-ink: ${inkOn(hex)};
}`;
}

let accentStyle: HTMLStyleElement | null = null;
let skinWatch: (() => void) | null = null;

/** Wears the stored look on this page. Safe to call again at any time; it also follows later skin changes. */
export function applyLook(look: LexeLook = current): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  const skin = readSkin();
  const set = (name: string, value: string | null) => { if (value === null) delete root.dataset[name]; else root.dataset[name] = value; };

  const accent = accentHex(look);
  set("accent", accent ? "" : null);
  if (accent) {
    accentStyle ??= Object.assign(document.createElement("style"), { id: "lexe-accent" });
    if (!accentStyle.isConnected) document.head.append(accentStyle);
    accentStyle.textContent = accentCss(accent, LIGHT_SKINS.has(skin));
  } else accentStyle?.remove();

  const image = look.backdrop === "image" ? readBackdropImage() : null;
  const backdrop = look.backdrop === "image" && !image ? "theme" : look.backdrop;
  set("backdrop", backdrop === "theme" ? null : backdrop);
  if (image) root.style.setProperty("--lx-user-image", `url("${image}")`);
  else root.style.removeProperty("--lx-user-image");
  const on = backdrop === "theme" ? SKINS_WITH_BACKDROP.has(skin) && skin !== "aurora" : backdrop !== "plain";
  set("backdropOn", on ? "" : null);

  set("corners", look.corners === "normal" ? null : look.corners);
  set("density", look.density === "normal" ? null : look.density);
  set("messageStyle", look.messageStyle === "bubbles" ? null : look.messageStyle);
  set("chatFigures", look.chatFigures ? null : "off");
  set("motion", look.motion === "full" ? null : look.motion);
  // The app's own switch for still menus and panels (side-panel.ts, MenuMotion) follows "Weniger" and "Aus" too.
  set("reducedMotion", look.motion === "full" ? null : "true");

  try { void window.ogb?.setTextZoom?.(look.textScale); } catch { /* not in the desktop app */ }

  skinWatch ??= subscribeSkin(() => applyLook());
}

/** Whether a figure may move at all, and whether it may look after the pointer. */
export function useFigureMotion(): { animate: boolean; followPointer: boolean } {
  const look = useLook();
  return { animate: look.motion !== "off", followPointer: look.followPointer && look.motion === "full" };
}
