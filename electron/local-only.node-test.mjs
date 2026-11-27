// LexeBot: this file is new, not part of OpenMausBot.
import assert from "node:assert/strict";
import dns from "node:dns";
import { request } from "node:https";
import { test } from "node:test";

import {
  BLOCKED_HOST_PATTERNS, BLOCKED_HOST_SUFFIXES, LOCAL_ONLY, serverRole, upstreamLink, QUIET_ENV, REMOTE_ACCESS_ENV, blockedHost, blockedUrl, chromiumHostRules, installLocalOnlyGuard,
} from "./local-only.mjs";

test("this build is local-only", () => {
  assert.equal(LOCAL_ONLY, true);
});

test("blocks upstream's hosts and their subdomains, and nothing that only resembles them", () => {
  for (const host of ["openmausbot.com", "www.openmausbot.com", "cloud.openmausbot.com", "accounts.openmausbot.com", "relay7.openmausbot.com",
    "MausBot.com.", "a.b.mausbot.cloud", "mausbot.si", "omb-cloud-staging.fly.dev", "omb-u-1a2b3c4d5e6f.fly.dev", "omb-t-acme.fly.dev",
    "openmausbot-composio.milindsoni201.workers.dev", "us.i.posthog.com", "us-assets.i.posthog.com"]) {
    assert.equal(blockedHost(host), true, host);
  }
  for (const host of ["", "localhost", "127.0.0.1", "api.anthropic.com", "api.openai.com", "notopenmausbot.com", "openmausbot.com.example.net", "fly.dev", "other.fly.dev", "omb.fly.dev", "my-omb-x.fly.dev", "other.workers.dev", "github.com"]) {
    assert.equal(blockedHost(host), false, host);
  }
});

test("blocks upstream's own paths on shared hosts and leaves the rest of those hosts alone", () => {
  for (const url of [
    "https://raw.githubusercontent.com/milind-soni/OpenMausBot/main/announcements/announcements.json",
    "https://raw.githubusercontent.com/milind-soni/openmausbot-teams/main/catalog.json",
    "https://api.github.com/repos/milind-soni/OpenMausBot/releases/latest",
    "https://github.com/milind-soni/OpenMausBot/releases/download/v0.1.180/OpenMausBot-setup.exe",
    "wss://relay1.openmausbot.com/v1/phone",
    new URL("https://cloud.openmausbot.com/api/bug-reports"),
  ]) assert.equal(blockedUrl(url), true, String(url));
  for (const url of ["https://api.github.com/repos/openai/codex/releases/latest", "https://raw.githubusercontent.com/openai/codex/main/README.md",
    "https://github.com/anthropics/claude-code", "http://127.0.0.1:8799/api/bots", "not a url", undefined]) {
    assert.equal(blockedUrl(url), false, String(url));
  }
});

test("gives Chromium one rule for each blocked host and one for its subdomains", () => {
  const rules = chromiumHostRules().split(", ");
  assert.equal(rules.length, BLOCKED_HOST_SUFFIXES.length * 2 + BLOCKED_HOST_PATTERNS.length);
  assert.ok(rules.includes("MAP omb-*.fly.dev ~NOTFOUND"));
  assert.ok(rules.includes("MAP openmausbot.com ~NOTFOUND"));
  assert.ok(rules.includes("MAP *.posthog.com ~NOTFOUND"));
});

test("removes every switch that opens this computer to others and sets upstream's quiet switches", () => {
  const env = Object.fromEntries(REMOTE_ACCESS_ENV.map((name) => [name, "1"]));
  env.OMB_PORT = "8799";
  installLocalOnlyGuard(env);
  for (const name of REMOTE_ACCESS_ENV) assert.equal(name in env, false, name);
  assert.equal(env.OMB_PORT, "8799");
  for (const [name, value] of Object.entries(QUIET_ENV)) assert.equal(env[name], value);
});

test("takes the pinned browser engine from upstream's releases and nothing else from there", () => {
  assert.equal(blockedUrl("https://github.com/milind-soni/OpenMausBot/releases/download/browser-engine-v0.36.0-omb.1/agent-browser-win32-x64-0.36.0-omb.1.exe"), false);
  for (const url of [
    "https://github.com/milind-soni/OpenMausBot/releases/download/v0.1.180/OpenMausBot-setup.exe",
    "https://github.com/milind-soni/OpenMausBot/releases/download/browser-engine-v0.36.0-omb.1/../../v0.1.180/OpenMausBot-setup.exe",
    "https://github.com/milind-soni/OpenMausBot/releases/latest",
    "http://github.com/milind-soni/OpenMausBot/releases/download/browser-engine-v0.36.0-omb.1/agent-browser-win32-x64-0.36.0-omb.1.exe",
  ]) assert.equal(blockedUrl(url), true, url);
});

test("a clicked link to upstream's sites opens nothing, its license and other sites do", () => {
  for (const url of ["https://www.openmausbot.com/pricing", "https://cloud.openmausbot.com/cloud?src=app_menu", "https://github.com/milind-soni/OpenMausBot/releases",
    "https://github.com/milind-soni/OpenMausBot/tree/main/docs", "https://discord.gg/9Wb8MEpXRs", "https://docs.openmausbot.com/docs/x"]) assert.equal(upstreamLink(url), true, url);
  for (const url of ["https://github.com/milind-soni/OpenMausBot/blob/main/LICENSE", "https://github.com/milind-soni/OpenMausBot/blob/main/NOTICE",
    "https://claude.ai/", "https://github.com/openai/codex", "https://discord.gg/other", "mailto:someone@example.test", "not a url"]) assert.equal(upstreamLink(url), false, url);
});

test("a server role keeps its proxy listener and public address, and still loses every other way in", () => {
  const env = { ...Object.fromEntries(REMOTE_ACCESS_ENV.map((name) => [name, "1"])), LEXEBOT_ROLE: "server", OMB_PUBLIC_URL: "https://bots.example.test" };
  assert.equal(serverRole(env), true);
  installLocalOnlyGuard(env);
  assert.equal(env.OMB_LAN, "1");
  assert.equal(env.OMB_PUBLIC_URL, "https://bots.example.test");
  for (const name of REMOTE_ACCESS_ENV) if (name !== "OMB_LAN" && name !== "OMB_PUBLIC_URL") assert.equal(name in env, false, name);
  assert.equal(serverRole({}), false);
  assert.equal(serverRole({ LEXEBOT_ROLE: "desktop" }), false);
});

test("refuses a blocked host before any name is looked up, by fetch, by https and by dns", async () => {
  await assert.rejects(fetch("https://cloud.openmausbot.com/"), /blocked \(local-only\)/);
  await assert.rejects(fetch(new Request("https://api.github.com/repos/milind-soni/OpenMausBot/releases/latest")), /blocked \(local-only\)/);
  await assert.rejects(dns.promises.lookup("us.i.posthog.com"), { code: "ENOTFOUND" });
  const error = await new Promise((resolve) => {
    const req = request("https://relay1.openmausbot.com/v1/phone", () => resolve(null));
    req.once("error", resolve);
    req.end();
  });
  assert.equal(error?.code, "ENOTFOUND");
  assert.match(error.message, /local-only/);
});
