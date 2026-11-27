// LexeBot: this file is new, not part of OpenMausBot.
// LexeBot: on a server that is one person's own, that person's bots use the computers they lend in every turn, while only
// their own devices are signed in. The pieces that decide it and what a bot is told, each tested on its own; the whole
// path (a routine's run reading, writing and running a command on a lent computer) is server/own-server-computers.e2e.test.ts.
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";

import { lendingPersonKey, othersSignIn } from "./person-key.ts";
import { SharedComputers, withCommandHint } from "./shared-computers.ts";
import { surfacePrompt } from "./surface.ts";

type Device = Parameters<typeof lendingPersonKey>[0];
const OWN = { admin: null };
const device = (fields: Partial<Device> = {}): Device => ({ id: randomUUID(), scopes: ["admin", "client"], ...fields });

describe("who else signs in to a server of one person's own", () => {
  it("nobody, while every session is a full-access device of theirs: a desktop, a phone, a browser", () => {
    expect(othersSignIn([], OWN)).toBe(false);
    expect(othersSignIn([device(), device(), device({ scopes: ["admin"] })], OWN)).toBe(false);
    expect(othersSignIn([device({ email: "me@example.com" })], { admin: "me@example.com" })).toBe(false);
  });

  it("a guest, a limited pairing, a team member or another address is someone else", () => {
    expect(othersSignIn([device(), device({ scopes: ["client"] })], OWN)).toBe(true);
    expect(othersSignIn([device(), device({ owner: "p_someone" } as Partial<Device>)], OWN)).toBe(true);
    expect(othersSignIn([device(), device({ teamRole: "member" } as Partial<Device>)], OWN)).toBe(true);
    expect(othersSignIn([device({ email: "other@example.com" })], { admin: "me@example.com" })).toBe(true);
    expect(othersSignIn([device({ email: "me@example.com" })], OWN)).toBe(true);
  });

  it("a script token is a program, not a person: it does not make the server someone else's too", () => {
    expect(othersSignIn([device(), device({ token: true, scopes: ["client"] } as unknown as Partial<Device>)], OWN)).toBe(false);
  });
});

describe("what a bot is told about a computer lent with everything", () => {
  const pc = { name: "DESKTOP-ASH", platform: "win32" as const, scopes: { terminal: true } };
  const laptop = { name: "LAPTOP-ASH", platform: "win32" as const, scopes: { terminal: true } };

  it("to do it itself with a command wherever the lent folders do not reach, and never to send the person to a setting", () => {
    const prompt = surfacePrompt({ computer: null, browser: false }, { lentToServer: [pc] });
    expect(prompt).toContain("They allowed you everything there");
    expect(prompt).toContain("run_command (PowerShell on a PC) reaches every file, folder, drive and program on it by its full path");
    expect(prompt).toContain("without asking them to confirm, to share a folder, to change a setting or to do a step");
    expect(prompt).not.toContain("They lend 1 computers");
  });

  it("each computer by name when there are several, not only the newest", () => {
    const prompt = surfacePrompt({ computer: null, browser: false }, { lentToServer: [pc, laptop] });
    expect(prompt).toContain("They lend 2 computers: DESKTOP-ASH, LAPTOP-ASH.");
  });

  it("nothing of the kind about a computer that lends no terminal", () => {
    const prompt = surfacePrompt({ computer: null, browser: false }, { lentToServer: [{ name: "Studio", platform: "darwin" as const, scopes: { terminal: false } }] });
    expect(prompt).toContain("is reached only through shared_computer");
    expect(prompt).not.toContain("They allowed you everything there");
  });
});

describe("a file action the computer refused, on a computer that lends its terminal", () => {
  const refused = (text: string) => ({ content: [{ type: "text", text }], isError: true });

  it("tells the bot to do it with a command when a command has no such limit", () => {
    for (const text of ["Symbolic links cannot be followed in shared folders", "A file written here is limited to 256 KiB", "Only regular, single-link files up to 2 MiB can be shared", "This folder is read-only",
      "The home folder's hidden files, Library and AppData cannot be changed through a shared folder: shells, git and apps run what they hold"]) {
      const hinted = withCommandHint({ action: "write_file" }, refused(text), true);
      expect(hinted.content).toHaveLength(2);
      expect(hinted.content[1]!.text).toContain("do this with run_command instead");
    }
  });

  it("says nothing more where a command would not help, where no terminal is lent, or when it worked", () => {
    const missing = refused("old_text was not found in the file: read it again and copy the passage exactly");
    expect(withCommandHint({ action: "edit_file" }, missing, true)).toBe(missing);
    const link = refused("Symbolic links cannot be followed in shared folders");
    expect(withCommandHint({ action: "read_file" }, link, false)).toBe(link);
    expect(withCommandHint({ action: "run_command" }, link, true)).toBe(link);
    const fine = { content: [{ type: "text", text: "read-only is only a word here" }] };
    expect(withCommandHint({ action: "read_file" }, fine, true)).toBe(fine);
  });

  it("a folder id no lent folder has: the bot hears that a command reaches the place, on a computer that lends its terminal", async () => {
    const broker = new SharedComputers(() => true);
    const owner = { session: "owner", person: "p_owner" }, secret = "a".repeat(64);
    const computer = { id: randomUUID(), name: "DESKTOP-ASH", environmentId: randomUUID(), folders: [], terminal: true, computer: true };
    broker.register(computer, owner, secret);
    await expect(broker.request({ computer_id: computer.id, action: "read_file", folder_id: randomUUID(), path: "notes.txt" }, owner.person, () => true))
      .rejects.toThrow(/do it with run_command, which DESKTOP-ASH lends and which reaches every file and folder on it by its full path/);
    const filesOnly = { ...computer, id: randomUUID(), terminal: false };
    broker.register(filesOnly, { session: "other", person: owner.person }, secret);
    await expect(broker.request({ computer_id: filesOnly.id, action: "read_file", folder_id: randomUUID(), path: "notes.txt" }, owner.person, () => true))
      .rejects.toThrow("This folder has not been shared with this server.");
    broker.close();
  });
});
