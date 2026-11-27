// LexeBot: this file is new, not part of OpenMausBot.
// LexeBot: renderer-side REST client and SSE live-sync hook for the Website Hub (`/api/websites`).
import { useCallback, useEffect, useState } from "react";

import type {
  WebsiteCatalogResponse,
  WebsiteEntry,
  WebsiteStatus,
} from "../../shared/websites";
import { api } from "@/state/api";
import { listenLiveFrames } from "./live-events";

let catalogCache: WebsiteCatalogResponse | null = null;
let inFlightFetch: Promise<WebsiteCatalogResponse> | null = null;
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) listener();
}

function setCatalog(next: WebsiteCatalogResponse): void {
  catalogCache = next;
  notify();
}

export async function fetchWebsites(): Promise<WebsiteCatalogResponse> {
  if (inFlightFetch) return inFlightFetch;
  const req = api<WebsiteCatalogResponse>("/api/websites")
    .then((res) => {
      setCatalog(res);
      return res;
    })
    .finally(() => {
      if (inFlightFetch === req) inFlightFetch = null;
    });
  inFlightFetch = req;
  return req;
}

export async function createWebsite(input: {
  title: string;
  category?: string;
  client?: string;
  purpose?: string;
  status?: WebsiteStatus;
  url?: string;
  localPath?: string;
  tags?: string[];
  notes?: string;
}): Promise<{ item: WebsiteEntry; catalog: WebsiteCatalogResponse }> {
  const res = await api<WebsiteCatalogResponse & { ok: true; item: WebsiteEntry }>("/api/websites", {
    method: "POST",
    body: JSON.stringify(input),
  });
  setCatalog(res);
  return { item: res.item, catalog: res };
}

export async function updateWebsite(
  id: string,
  patch: {
    title?: string;
    category?: string;
    client?: string;
    purpose?: string;
    status?: WebsiteStatus;
    url?: string | null;
    localPath?: string | null;
    tags?: string[];
    notes?: string;
    order?: number;
  },
): Promise<{ item: WebsiteEntry; catalog: WebsiteCatalogResponse }> {
  const res = await api<WebsiteCatalogResponse & { ok: true; item: WebsiteEntry }>(`/api/websites/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: JSON.stringify(patch),
  });
  setCatalog(res);
  return { item: res.item, catalog: res };
}

export async function deleteWebsite(id: string): Promise<WebsiteCatalogResponse> {
  const res = await api<WebsiteCatalogResponse & { ok: true }>(`/api/websites/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
  setCatalog(res);
  return res;
}

let unsubscribeFrames: (() => void) | null = null;
function ensureSubscription(): void {
  if (unsubscribeFrames) return;
  unsubscribeFrames = listenLiveFrames({
    onFrame: (frame) => {
      if (frame.kind === "websites.changed") {
        void fetchWebsites().catch(() => undefined);
      }
    },
    onMissedFrames: () => {
      if (listeners.size > 0) void fetchWebsites().catch(() => undefined);
    },
  });
}

function maybeUnsubscribe(): void {
  if (listeners.size === 0 && unsubscribeFrames) {
    unsubscribeFrames();
    unsubscribeFrames = null;
  }
}

export function useWebsiteCatalog(enabled = true): {
  catalog: WebsiteCatalogResponse | null;
  loading: boolean;
  error: boolean;
  reload: () => Promise<void>;
} {
  const [catalog, setLocal] = useState<WebsiteCatalogResponse | null>(catalogCache);
  const [loading, setLoading] = useState<boolean>(enabled && catalogCache === null);
  const [error, setError] = useState(false);

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      const next = await fetchWebsites();
      setLocal(next);
      setError(false);
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!enabled) return;
    const onChange = () => setLocal(catalogCache);
    listeners.add(onChange);
    ensureSubscription();
    void reload();
    return () => {
      listeners.delete(onChange);
      maybeUnsubscribe();
    };
  }, [enabled, reload]);

  return { catalog, loading, error, reload };
}
