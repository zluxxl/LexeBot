import { describe, expect, it } from "vitest";

import { defaultSentinelOut, isInside } from "./paths.ts";

describe("sentinel paths", () => {
  it("keeps Sentinel's files in the platform's state folder, outside the data dir", () => {
    expect(defaultSentinelOut("/Users/lexe/.lexebot", "darwin", "/Users/lexe", {})).toBe("/Users/lexe/Library/Application Support/lexebot-sentinel");
    expect(defaultSentinelOut("/home/lexe/.lexebot", "linux", "/home/lexe", {})).toBe("/home/lexe/.local/state/lexebot-sentinel");
    expect(defaultSentinelOut("/home/lexe/.lexebot", "linux", "/home/lexe", { XDG_STATE_HOME: "/var/state/lexe" })).toBe("/var/state/lexe/lexebot-sentinel");
    // a relative XDG_STATE_HOME is invalid by the spec and ignored
    expect(defaultSentinelOut("/home/lexe/.lexebot", "linux", "/home/lexe", { XDG_STATE_HOME: "state" })).toBe("/home/lexe/.local/state/lexebot-sentinel");
    expect(defaultSentinelOut("C:\\Users\\lexe\\.lexebot", "win32", "C:\\Users\\lexe", { LOCALAPPDATA: "D:\\Local" })).toBe("D:\\Local\\lexebot-sentinel");
  });

  it("gives any other data dir its own subfolder, the same one every time", () => {
    const other = defaultSentinelOut("/srv/omb-data", "linux", "/home/lexe", {});
    expect(other).toMatch(/^\/home\/lexe\/\.local\/state\/lexebot-sentinel\/data-[0-9a-f]{12}$/);
    expect(defaultSentinelOut("/srv/omb-data", "linux", "/home/lexe", {})).toBe(other);
    expect(defaultSentinelOut("/srv/omb-data-2", "linux", "/home/lexe", {})).not.toBe(other);
  });

  it("knows when a folder is inside another", () => {
    expect(isInside("/d/omb/sentinel", "/d/omb", "linux")).toBe(true);
    expect(isInside("/d/omb", "/d/omb", "linux")).toBe(true);
    expect(isInside("/d/omb-sentinel", "/d/omb", "linux")).toBe(false);
    expect(isInside("/d", "/d/omb", "linux")).toBe(false);
    expect(isInside("C:\\d\\omb\\x", "C:\\d\\omb", "win32")).toBe(true);
  });
});
