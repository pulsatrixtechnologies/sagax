// Review of #10014: the capture script and its readme named different pictures.
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const script = readFileSync(new URL("./conversation-menu-history.mjs", import.meta.url), "utf8");
const readmeUrl = new URL("../../docs/screenshots/conversation-menu-history/README.md", import.meta.url);
const readme = readFileSync(readmeUrl, "utf8");

describe("the conversation menu capture (#10014)", () => {
  it("writes the pictures its readme names", () => {
    const named = [...readme.matchAll(/`([^`]+\.png)`/g)].map((match) => match[1]);
    expect(named).toEqual(["menu-light.png", "menu-dark.png"]);
    const themes = [...script.matchAll(/\["(light|dark)",/g)].map((match) => match[1]);
    expect(themes.map((theme) => `menu-${theme}.png`)).toEqual(named);
    expect(script).toContain("`menu-${theme}.png`");
    expect(script).not.toMatch(/`(conversation-menu-[^`]*|before|after)\.png`/);
    expect(readme).not.toMatch(/`(conversation-menu-[^`]*|before|after)\.png`/);
    for (const name of named) expect(existsSync(new URL(name, readmeUrl))).toBe(true);
  });
});
