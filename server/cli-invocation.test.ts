import { describe, expect, it } from "vitest";

import { cliCommand, cliPrefix } from "./cli-invocation.ts";

describe("cliPrefix", () => {
  it("prints commands the way the CLI was started", () => {
    expect(cliPrefix({}, "/home/me/.npm/_npx/1a2b/node_modules/lexebot/dist-server/lexebot.js")).toBe("lexebot");
    expect(cliPrefix({ npm_command: "exec" }, "/repo/node_modules/vitest/vitest.mjs"), "another tool run by npx").toBe("lexebot");
    expect(cliPrefix({ npm_lifecycle_event: "omb" }, "/repo/server/lexebot.ts")).toBe("pnpm omb");
    expect(cliPrefix({ OMB_CLI_PREFIX: "docker compose exec omb lexebot" }, "/app/dist-server/lexebot.js")).toBe("docker compose exec omb lexebot");
    expect(cliPrefix({}, "/usr/lib/node_modules/lexebot/dist-server/lexebot.js")).toBe("lexebot");
    expect(cliCommand("pair", {}, "C:\\Users\\me\\AppData\\Local\\npm-cache\\_npx\\9\\node_modules\\lexebot\\x.js")).toBe("lexebot pair");
  });
});
