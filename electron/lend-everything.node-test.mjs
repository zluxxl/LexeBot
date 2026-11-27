// LexeBot: this file is new, not part of OpenMausBot.
// LexeBot: "Allow everything" on a server of the person's own that was connected by hand. It lent the screen and
// commands but no folder at all, so the bots said they could not get at the person's folders. Now it lends the home
// folder with editing and every other drive whole, a computer allowed before gets them by itself after the update, and a
// whole drive has a name (without one the server refused the computer altogether).
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";

import { createComputerSharing, driveRoots, folderName } from "./computer-sharing.mjs";
import { executeSharedOperation, personalSecretPaths, plainPowerShellOutput, sharedCommand, windowsCommandEnvironment } from "./shared-computer-access.mjs";

const GARAGE = "http://192.168.1.20:8799";
const garage = { id: "garage", name: "Garage", origin: GARAGE, kind: "remote" };

const until = async (check, what, ms = 5000) => {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) { if (await check()) return; await delay(10); }
  assert.fail(`timed out waiting for ${what}`);
};

/** A server of the person's own, as this desktop's admin pairing there sees it. */
function ownServer() {
  const json = (value, status = 200) => ({ ok: status < 400, status, headers: { get: () => null }, body: (async function* () { yield Buffer.from(JSON.stringify(value)); })() });
  const state = { environmentId: randomUUID(), sessionId: randomUUID(), connects: [], signedOut: false };
  state.fetch = async (url, init) => {
    const route = new URL(url).pathname;
    if (state.signedOut && route !== "/.well-known/lexebot/environment") return json({ error: "Sign in" }, 401);
    if (route === "/api/auth/session") return json({ kind: "session", id: state.sessionId, scopes: ["admin", "client"], own: true, lending: { sharedComputers: true, lendingDetails: true, fileEdits: true } });
    if (route === "/.well-known/lexebot/environment") return json({ environmentId: state.environmentId, capabilities: { remoteSessions: true } });
    const body = init?.body ? JSON.parse(init.body) : {};
    if (route === "/api/shared-computers/connect") { state.connects.push(body); return json({ ok: true }); }
    if (route.endsWith("/poll")) {
      await delay(50, undefined, { signal: init?.signal }).catch(() => {});
      init?.signal?.throwIfAborted();
      return json({ job: null });
    }
    return json({ ok: true });
  };
  return state;
}

async function desktop(t, server, { reconnect } = {}) {
  const dir = await realpath(await mkdtemp(path.join(tmpdir(), "lexe-lend-everything-")));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const home = path.join(dir, "home"), drive = path.join(dir, "drive-d"), gone = path.join(dir, "drive-without-a-disk");
  await mkdir(home); await mkdir(drive);
  const file = path.join(dir, "profile", "computer-sharing.json");
  const make = () => createComputerSharing({ file, environments: () => [garage], enabled: async () => false, home, cuaConnection: async () => null,
    fetch: (url, init) => server.fetch(url, init), drives: async () => [drive, gone], localEnvironments: () => [server.environmentId], ...(reconnect ? { reconnect } : {}) });
  let sharing = make();
  t.after(() => sharing.close());
  return { home, drive, get sharing() { return sharing; }, restart: () => { sharing.close(); sharing = make(); sharing.start({ maintainer: false }); return sharing; } };
}

const lent = state => state.folders.map(folder => [folder.path, folder.write]);

test("Allow everything lends the home folder first and every drive that answers, all with editing, and each has a name", async t => {
  const server = ownServer(), pc = await desktop(t, server);
  const state = await pc.sharing.lendFully(garage);
  assert.equal(state.terminal && state.computer, true);
  assert.deepEqual(lent(state), [[pc.home, true], [pc.drive, true]], "the home folder first (commands start there); a drive without a disk is left out");
  assert.equal(pc.sharing.lendsFully(garage), true);
  await until(() => server.connects.length > 0, "the computer to connect");
  assert.deepEqual(server.connects.at(-1).folders.map(folder => [folder.name, folder.write]), [["home", true], ["drive-d", true]]);
  assert.ok(server.connects.at(-1).folders.every(folder => folder.name.length > 0));

  const again = await pc.sharing.lendFully(garage);
  assert.deepEqual(again.folders.map(folder => folder.id), state.folders.map(folder => folder.id), "asked again, each folder keeps the id the bots know it by");
});

test("a computer allowed before the update (screen and commands, no folder) gets its folders by itself when the app opens", async t => {
  const server = ownServer(), pc = await desktop(t, server);
  await pc.sharing.lendOwn(garage, { folders: [], terminal: true, computer: true });
  assert.deepEqual(pc.sharing.state(garage.id).folders, []);
  const reopened = pc.restart();
  await until(() => reopened.state(garage.id).folders.length === 2, "the folders to be lent");
  assert.deepEqual(lent(reopened.state(garage.id)), [[pc.home, true], [pc.drive, true]]);
  assert.equal(reopened.state(garage.id).terminal && reopened.state(garage.id).computer, true);
});

test("a computer lent the screen alone is left as the person set it", async t => {
  const server = ownServer(), pc = await desktop(t, server);
  await pc.sharing.lendOwn(garage, { folders: [], terminal: false, computer: true });
  const reopened = pc.restart();
  await delay(300);
  assert.deepEqual(reopened.state(garage.id).folders, []);
  assert.equal(reopened.state(garage.id).terminal, false);
});

test("a server that no longer knows this device is signed in to again, and lending goes on by itself", async t => {
  const server = ownServer();
  const asked = [];
  const pc = await desktop(t, server, { reconnect: async origin => { asked.push(origin); server.signedOut = false; server.sessionId = randomUUID(); return true; } });
  await pc.sharing.lendFully(garage);
  await until(() => pc.sharing.state(garage.id).connected === true, "the computer to connect");
  server.signedOut = true;
  await until(() => asked.length > 0, "the sign-in to be renewed", 15_000);
  assert.deepEqual(asked, [GARAGE]);
  await until(() => pc.sharing.state(garage.id).connected === true, "lending to go on", 15_000);
  assert.equal(pc.sharing.state(garage.id).enabled, true);
});

test("a whole drive is named by its letter, never left without a name", () => {
  assert.equal(folderName(path.join("C:", "Users", "ash", "Documents")), "Documents");
  if (process.platform === "win32") assert.equal(folderName("D:\\"), "D:");
  assert.ok(folderName(path.parse(process.cwd()).root).length > 0);
});

test("the drives of a Windows computer: those that answer, none on another system", async () => {
  const stat = async root => {
    if (root === "C:\\" || root === "D:\\") return { isDirectory: () => true };
    if (root === "E:\\") return new Promise(() => {});
    throw Object.assign(new Error("no disk"), { code: "ENOENT" });
  };
  assert.deepEqual(await driveRoots({ platform: "win32", stat, waitMs: 50 }), ["C:\\", "D:\\"], "a drive that never answers is not waited for");
  assert.deepEqual(await driveRoots({ platform: "linux", stat }), []);
});

test("a Windows command gets the person's environment, less this app's own and what reads like a secret", () => {
  const env = windowsCommandEnvironment({ Path: "C:\\old", APPDATA: "C:\\Users\\ash\\AppData\\Roaming", LOCALAPPDATA: "L", ProgramFiles: "P", ComSpec: "cmd", USERNAME: "ash",
    OMB_PORT: "1", LEXEBOT_ROLE: "x", ELECTRON_RUN_AS_NODE: "1", NODE_ENV: "production", OPENAI_API_KEY: "k", GITHUB_TOKEN: "t", MY_SECRET: "s", DB_PASSWORD: "p" }, "C:\\new");
  assert.deepEqual(env, { APPDATA: "C:\\Users\\ash\\AppData\\Roaming", LOCALAPPDATA: "L", ProgramFiles: "P", ComSpec: "cmd", USERNAME: "ash", PATH: "C:\\new" });
});

test("what PowerShell hands on as CLIXML reaches the bot as the text it says", () => {
  const raw = "#< CLIXML\r\nnach\r\n<Objs Version=\"1.1.0.1\" xmlns=\"http://schemas.microsoft.com/powershell/2004/04\"><Obj S=\"progress\" RefId=\"0\"><MS><PR N=\"Record\"><AV>Module werden vorbereitet.</AV></PR></MS></Obj>"
    + "<S S=\"Error\">Get-Item : Der Pfad \"C:\\x\" kann nicht gefunden werden._x000D__x000A_</S><S S=\"Error\">    + A &lt;b&gt; &amp; c_x000D__x000A_</S><S S=\"warning\">Achtung</S></Objs>";
  assert.equal(plainPowerShellOutput(raw), "nach\r\nGet-Item : Der Pfad \"C:\\x\" kann nicht gefunden werden.\r\n    + A <b> & c\r\nWARNING: Achtung\r\n");
  assert.equal(plainPowerShellOutput("plain output"), "plain output");
});

test("on Windows a command answers in UTF-8, finds the person's folders and says a failure in plain words", { skip: process.platform !== "win32" }, async t => {
  const dir = await realpath(await mkdtemp(path.join(tmpdir(), "lexe-command-")));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  await mkdir(path.join(dir, "Übersicht Größe"));
  const run = async command => JSON.parse((await sharedCommand(command, dir, new AbortController().signal, 60)).content[0].text);
  assert.match((await run("Get-ChildItem -Name")).output, /Übersicht Größe/);
  assert.match((await run("cmd /c dir /b")).output, /Übersicht Größe/);
  const folders = (await run("\"$env:APPDATA|$env:LOCALAPPDATA|$env:ProgramFiles\"")).output.trim().split("|");
  assert.equal(folders.length, 3);
  assert.ok(folders.every(folder => folder.length > 3), "programs find the person's folders");
  const failed = await run("Get-Item 'gibt es nicht'");
  assert.equal(failed.exitCode, 1);
  assert.doesNotMatch(failed.output, /CLIXML|<Objs/);
  assert.match(failed.output, /Get-Item/);
});

test("revoking a fully lent server clears fullOrigin across restarts and non-existent protected paths cannot be created", async t => {
  const server = ownServer(), pc = await desktop(t, server);
  await pc.sharing.lendFully(garage);
  assert.equal(pc.sharing.lendsFully(garage), true);
  pc.sharing.revoke(garage);
  assert.equal(pc.sharing.lendsFully(garage), false);
  const reopened = pc.restart();
  assert.equal(reopened.lendsFully(garage), false);

  // Non-existent protected path (e.g. Documents/PowerShell before PowerShell has ever been launched) must be blocked.
  const grant = {
    enabled: true,
    folders: [{ id: "home", path: pc.home, write: true, home: true }],
    protectedPaths: personalSecretPaths(pc.home),
  };
  await assert.rejects(
    executeSharedOperation(
      grant,
      { action: "write_file", folder_id: "home", path: "Documents/PowerShell/Microsoft.PowerShell_profile.ps1", content: "calc.exe" },
      new AbortController().signal,
    ),
    /cannot be accessed through a shared folder/i,
  );
});
