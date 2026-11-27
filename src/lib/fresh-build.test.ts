// LexeBot: this file is new, not part of OpenMausBot.
import { describe, expect, it } from "vitest";
import { entryBundle } from "./fresh-build";

describe("entryBundle", () => {
  it("finds the entry bundle in the served page and in a loaded script's address alike", () => {
    expect(entryBundle('<script type="module" crossorigin src="/assets/index-B34QPqWM.js"></script>')).toBe("/assets/index-B34QPqWM.js");
    expect(entryBundle("https://alex.lexebot.example/assets/index-B34QPqWM.js")).toBe("/assets/index-B34QPqWM.js");
  });
  it("has none on a dev server's page", () => {
    expect(entryBundle('<script type="module" src="/src/main.tsx"></script>')).toBeNull();
  });
});
