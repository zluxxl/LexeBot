// LexeBot: this file is new, not part of OpenMausBot.
// LexeBot: shared types and limits for the Website Hub (workspace + live websites, categories, clients, and bot organization).

export const WEBSITE_STATUSES = ["draft", "in_progress", "ready", "live"] as const;
export type WebsiteStatus = (typeof WEBSITE_STATUSES)[number];

export const WEBSITE_LIMITS = {
  maxEntries: 500,
  titleMax: 120,
  categoryMax: 48,
  clientMax: 100,
  purposeMax: 400,
  urlMax: 500,
  localPathMax: 500,
  notesMax: 1_000,
  maxTags: 8,
  tagMax: 32,
} as const;

export const DEFAULT_WEBSITE_CATEGORY = "Allgemein";

export interface WebsiteEntry {
  id: string;
  title: string;
  /** Category / industry (e.g. Gastronomie, Handwerk, Shop, Portfolio, SaaS). */
  category: string;
  /** Who the website is for (customer, company, or project). */
  client: string;
  /** What the website is for (short description / goal). */
  purpose: string;
  status: WebsiteStatus;
  /** External live URL if deployed online (https://... or http://...). */
  url?: string;
  /** Resolved local/workspace HTML file or folder path on the server. */
  localPath?: string;
  /** Sandboxed in-app preview URL computed by the server (/api/website-preview/<token>/...) or live `url`. */
  previewUrl?: string;
  /** True when `previewUrl` is served from the server's sandboxed `/api/website-preview/` route. */
  localPreview?: boolean;
  tags: string[];
  notes: string;
  botId?: string;
  botName?: string;
  threadId?: string;
  /** Explicit display order (lower comes first when sorting by order). */
  order: number;
  createdAt: number;
  updatedAt: number;
}

export interface WebsiteCatalogResponse {
  websites: WebsiteEntry[];
  categories: string[];
  updatedAt: number;
}

export const WEBSITE_PREVIEW_PREFIX = "/api/website-preview/";

/** True when `value` is a plain http(s) URL without credentials. */
export function isSafeWebsiteUrl(value: string | null | undefined): value is string {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > WEBSITE_LIMITS.urlMax) return false;
  try {
    const parsed = new URL(trimmed);
    return (parsed.protocol === "https:" || parsed.protocol === "http:") && !parsed.username && !parsed.password;
  } catch {
    return false;
  }
}
