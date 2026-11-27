// LexeBot: this file is new, not part of OpenMausBot.
//
// Security invariant: this build never contacts the servers of the project it was forked from, in any role. On a
// person's own computer it also never listens for anyone but that computer. A server its owner runs for their own
// users says so with LEXEBOT_ROLE=server and may then listen for its reverse proxy and print its public address; every
// request that reaches it that way still has to pair. Import this module first in every process that can open a
// connection; importing it installs the guard.
import dns from "node:dns";
import { appendFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { promisify } from "node:util";

export const LOCAL_ONLY = true;

/** The role this process runs in: "server" behind the owner's own reverse proxy, else a person's own computer. */
export const SERVER_ROLE_ENV = "LEXEBOT_ROLE";
export function serverRole(env = process.env) {
  return env[SERVER_ROLE_ENV] === "server";
}

/** What a server role may keep: its listener for the proxy in front of it, and the address it puts in links. */
export const SERVER_ROLE_ENV_KEPT = Object.freeze(["OMB_LAN", "OMB_PUBLIC_URL"]);

/** A host is blocked when it is one of these or a subdomain of one. */
export const BLOCKED_HOST_SUFFIXES = Object.freeze([
  "openmausbot.com",
  "mausbot.com",
  "mausbot.si",
  "mausbot.cloud",
  "milindsoni201.workers.dev",
  "posthog.com",
]);

/** Upstream's hosted Clouds: every `omb-…` app on fly.dev, its staging Admin included. `chromium` is the same rule in Chromium's pattern syntax. */
export const BLOCKED_HOST_PATTERNS = Object.freeze([
  { host: /^omb-[a-z0-9-]+.fly.dev$/, chromium: "omb-*.fly.dev" },
]);

/**
 * The one upstream download this build takes: the bots' browser engine for Windows, a fixed release file whose size and
 * SHA-256 are pinned in server/browser-engine-release.ts and checked before anything is written.
 */
export const ALLOWED_UPSTREAM_URLS = Object.freeze([
  /^https:\/\/github\.com\/milind-soni\/OpenMausBot\/releases\/download\/browser-engine-v[0-9A-Za-z.-]+\/agent-browser-[0-9A-Za-z._-]+$/,
]);

/** Shared hosts where only the upstream project's own paths are blocked. */
export const BLOCKED_PATHS = Object.freeze([
  { host: "raw.githubusercontent.com", path: /^\/milind-soni\//i },
  { host: "api.github.com", path: /^\/repos\/milind-soni\//i },
  { host: "github.com", path: /^\/milind-soni\//i },
  { host: "codeload.github.com", path: /^\/milind-soni\//i },
  { host: "objects.githubusercontent.com", path: /^\/milind-soni\//i },
]);

/** Environment switches that would open this computer to others; removed before anything reads them. */
export const REMOTE_ACCESS_ENV = Object.freeze([
  "OMB_LAN",
  "OMB_PHONE_RELAY",
  "OMB_PHONE_RELAY_URL",
  "OMB_PUBLIC_URL",
  "OMB_SERVES_TUNNEL",
  "OMB_TAILNET_NAME",
  "OMB_TAILNET_SERVED",
  "OMB_TAILNET_ADDRESSES",
  "OMB_INSTALLATION_CREDENTIAL",
]);

/** Upstream's own switches for its background downloads. */
export const QUIET_ENV = Object.freeze({
  OMB_DISABLE_ANNOUNCEMENTS: "1",
  OMB_DISABLE_MODEL_MANIFEST_FETCH: "1",
  OMB_DISABLE_MODEL_CATALOG_FETCH: "1",
});

const bare = (hostname) => String(hostname ?? "").trim().toLowerCase().replace(/\.$/u, "").replace(/^\[|\]$/gu, "");

export function blockedHost(hostname) {
  const host = bare(hostname);
  if (host === "") return false;
  return BLOCKED_HOST_SUFFIXES.some((suffix) => host === suffix || host.endsWith(`.${suffix}`)) || BLOCKED_HOST_PATTERNS.some((rule) => rule.host.test(host));
}

export function blockedUrl(input) {
  let url;
  try {
    url = input instanceof URL ? input : new URL(String(input));
  } catch {
    return false;
  }
  if (blockedHost(url.hostname)) return true;
  if (ALLOWED_UPSTREAM_URLS.some((pattern) => pattern.test(url.href))) return false;
  const host = bare(url.hostname);
  return BLOCKED_PATHS.some((rule) => rule.host === host && rule.path.test(url.pathname));
}

/**
 * A link a person could click that leads to upstream's own sites: its website, Cloud, repository pages and community.
 * Upstream's license and notice stay reachable, because attribution is owed.
 */
export function upstreamLink(input) {
  let url;
  try {
    url = input instanceof URL ? input : new URL(String(input));
  } catch {
    return false;
  }
  const host = bare(url.hostname);
  if (host === "github.com" && UPSTREAM_ATTRIBUTION.test(url.pathname)) return false;
  if (host === "discord.gg" && url.pathname === "/9Wb8MEpXRs") return true;
  return blockedHost(host) || BLOCKED_PATHS.some((rule) => rule.host === host && rule.path.test(url.pathname));
}
const UPSTREAM_ATTRIBUTION = new RegExp("^/milind-soni/OpenMausBot/blob/main/(LICENSE|NOTICE)$");

/** Chromium's resolver rules: every blocked host and its subdomains resolve to nothing, in every session. */
export function chromiumHostRules() {
  return [
    ...BLOCKED_HOST_SUFFIXES.flatMap((suffix) => [`MAP ${suffix} ~NOTFOUND`, `MAP *.${suffix} ~NOTFOUND`]),
    ...BLOCKED_HOST_PATTERNS.map((rule) => `MAP ${rule.chromium} ~NOTFOUND`),
  ].join(", ");
}

/** Thrown where a feature that reaches outside this computer is asked for. */
export class LocalOnlyError extends Error {
  constructor(feature) {
    super(`${feature} is switched off: this app runs only on this computer.`);
    this.name = "LocalOnlyError";
    this.code = "local_only";
  }
}

const seen = new Map();

/** LEXE_NET_LOG=<file> lists every host this process looks up, one line each: how a run is checked from outside. */
function note(kind, target) {
  const key = `${kind} ${target}`;
  const count = (seen.get(key) ?? 0) + 1;
  seen.set(key, count);
  if (count > 1) return;
  if (kind === "blocked") console.warn(`local-only: blocked a connection to ${target}`);
  const file = process.env.LEXE_NET_LOG;
  if (!file) return;
  try {
    appendFileSync(file, `${new Date().toISOString()} pid=${process.pid} ${kind} ${target}\n`);
  } catch {
  }
}

function notFound(hostname) {
  return Object.assign(new Error(`getaddrinfo ENOTFOUND ${hostname} (local-only)`), { code: "ENOTFOUND", errno: -3008, syscall: "getaddrinfo", hostname });
}

function guardLookup() {
  const original = dns.lookup;
  function lookup(hostname, options, callback) {
    const done = typeof options === "function" ? options : callback;
    if (blockedHost(hostname)) {
      note("blocked", bare(hostname));
      if (typeof done === "function") process.nextTick(done, notFound(hostname));
      return {};
    }
    note("lookup", bare(hostname));
    return original.apply(this, arguments);
  }
  const originalPromise = dns.promises.lookup;
  function lookupPromise(hostname, ...rest) {
    if (blockedHost(hostname)) {
      note("blocked", bare(hostname));
      return Promise.reject(notFound(hostname));
    }
    note("lookup", bare(hostname));
    return originalPromise.call(this, hostname, ...rest);
  }
  Object.defineProperty(lookup, promisify.custom, { value: lookupPromise });
  dns.lookup = lookup;
  dns.promises.lookup = lookupPromise;
  syncBuiltinESMExports();
}

function guardFetch() {
  const original = globalThis.fetch;
  if (typeof original !== "function") return;
  globalThis.fetch = function fetch(input, init) {
    const target = typeof input === "string" || input instanceof URL ? input : input?.url;
    if (blockedUrl(target)) {
      const url = new URL(String(target));
      note("blocked", `${url.host}${url.pathname}`);
      return Promise.reject(new TypeError(`fetch failed: ${url.host}${url.pathname} is blocked (local-only)`));
    }
    return original.call(this, input, init);
  };
}

const INSTALLED = Symbol.for("lexedots.local-only.installed");

export function installLocalOnlyGuard(env = process.env) {
  const kept = serverRole(env) ? SERVER_ROLE_ENV_KEPT : [];
  for (const name of REMOTE_ACCESS_ENV) if (!kept.includes(name)) delete env[name];
  Object.assign(env, QUIET_ENV);
  if (globalThis[INSTALLED]) return;
  globalThis[INSTALLED] = true;
  guardLookup();
  guardFetch();
}

installLocalOnlyGuard();
