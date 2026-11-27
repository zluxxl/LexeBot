// LexeBot: this file is new, not part of OpenMausBot.
// LexeBot: on a hosted account all of a person's bots share one computer on the own server, so a program one bot starts
// there is the same one another bot is asked about. Elsewhere each bot keeps its own.
import { expect, it } from "vitest";

import { VPS_ONE_COMPUTER_ENV, vpsContainerName, vpsOneComputer } from "./vps-computer.ts";

const MANAGED = /^lexebot-vps-[a-z0-9]{1,12}-[a-f0-9]{12}$/;

it("gives every bot of an account the same computer, named after the account", () => {
  const env = { [VPS_ONE_COMPUTER_ENV]: "1", OMB_SERVER_NAME: "alex" };
  expect(vpsOneComputer(env)).toBe("alex");
  expect(vpsContainerName("bot-one", env)).toBe(vpsContainerName("bot-two", env));
  expect(vpsContainerName("bot-one", env)).toMatch(/^lexebot-vps-alex-[a-f0-9]{12}$/);
});

it("keeps two accounts on the same server apart", () => {
  const name = (account: string) => vpsContainerName("same-bot", { [VPS_ONE_COMPUTER_ENV]: "1", OMB_SERVER_NAME: account });
  expect(name("mira")).not.toBe(name("jonas"));
  expect(name("abcdefghijkl1")).not.toBe(name("abcdefghijkl2"));
  expect(name("Jonas K.")).toMatch(MANAGED);
  expect(name("")).toMatch(/^lexebot-vps-shared-/);
});

it("leaves each bot its own computer where the account does not ask for one", () => {
  expect(vpsOneComputer({ OMB_SERVER_NAME: "alex" })).toBeNull();
  expect(vpsContainerName("bot-one", {})).not.toBe(vpsContainerName("bot-two", {}));
  expect(vpsContainerName("bot-one", {})).toMatch(MANAGED);
});
