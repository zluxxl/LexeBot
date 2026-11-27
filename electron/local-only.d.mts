// LexeBot: this file is new, not part of OpenMausBot.
export const LOCAL_ONLY: true;
export const SERVER_ROLE_ENV: "LEXEBOT_ROLE";
export function serverRole(env?: NodeJS.ProcessEnv): boolean;
export const SERVER_ROLE_ENV_KEPT: readonly string[];
export const ALLOWED_UPSTREAM_URLS: readonly RegExp[];
export const BLOCKED_HOST_SUFFIXES: readonly string[];
export const BLOCKED_HOST_PATTERNS: readonly { host: RegExp; chromium: string }[];
export const BLOCKED_PATHS: readonly { host: string; path: RegExp }[];
export const REMOTE_ACCESS_ENV: readonly string[];
export const QUIET_ENV: Readonly<Record<string, string>>;
export function blockedHost(hostname: unknown): boolean;
export function blockedUrl(input: unknown): boolean;
export function upstreamLink(input: unknown): boolean;
export function chromiumHostRules(): string;
export class LocalOnlyError extends Error {
  constructor(feature: string);
  code: "local_only";
}
export function installLocalOnlyGuard(env?: NodeJS.ProcessEnv): void;
