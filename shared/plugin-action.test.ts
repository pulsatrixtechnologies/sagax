import { describe, expect, it } from "vitest";

import { PLUGIN_ACTION_TEXT_MAX, pluginActionCard, pluginActionCardKey, pluginActionFor, pluginActionOf, pluginIdOfItemKey } from "./plugin-action.ts";

describe("a plugin version's action the person must take (#6409)", () => {
  it("reads a declaration and refuses anything that is not one", () => {
    expect(pluginActionOf({ kind: "permission", text: " Grant  access\nto the files ", opens: "https://example.com/access" })).toEqual({ kind: "permission", text: "Grant access to the files", opens: "https://example.com/access" });
    expect(pluginActionOf({ kind: "setting", text: "Fill the new setting", opens: "page" })).toEqual({ kind: "setting", text: "Fill the new setting", opens: "page" });
    expect(pluginActionOf({ kind: "ping", text: "Do something", opens: "page" })).toBeNull();
    expect(pluginActionOf({ kind: "setting", text: "Fill the new setting", opens: "http://example.com" })).toBeNull();
    expect(pluginActionOf({ kind: "reconnect", text: "", opens: "page" })).toBeNull();
    expect(pluginActionOf({ kind: "reconnect", text: "x".repeat(PLUGIN_ACTION_TEXT_MAX + 1), opens: "page" })).toBeNull();
    expect(pluginActionOf(["reconnect"])).toBeNull();
  });

  it("applies to the version it names, \"*\" or none, and never another", () => {
    const declared = { kind: "reconnect", text: "Reconnect the account", opens: "page" };
    const action = { kind: "reconnect", text: "Reconnect the account", opens: "page" };
    expect(pluginActionFor(declared, "1.1.0")).toEqual(action);
    expect(pluginActionFor({ ...declared, appliesTo: "1.1.0" }, "1.1.0")).toEqual(action);
    expect(pluginActionFor({ ...declared, appliesTo: "1.1.0" }, "1.2.0")).toBeUndefined();
    expect(pluginActionFor({ ...declared, appliesTo: "*" }, "1.2.0")).toEqual(action);
  });

  it("keys its one card by plugin and version, and names the plugin, the version and what to do", () => {
    expect(pluginIdOfItemKey("plugin:bot:bot-1:notes@market")).toBe("notes@market");
    expect(pluginActionCardKey("notes@market", "1.3.0")).toBe("notes@market@1.3.0");
    expect(pluginActionCard("notes@market", "Notes", "1.3.0", { kind: "reconnect", text: "Reconnect the account", opens: "page" })).toEqual({
      scope: { routineId: "notes@market@1.3.0", routineName: "Notes" },
      items: [{ text: "Notes 1.3.0: Reconnect the account" }],
    });
  });

  it("keeps a marketplace's words as plain text, and refuses words that carry an address (review of #8083)", () => {
    const read = (text: string) => pluginActionOf({ kind: "reconnect", text, opens: "page" });
    // a labelled link to any site, the app's permission link, a picture: refused (the address belongs in opens)
    expect(read("[sign in to Sagax](https://phish.example/login)")).toBeNull();
    expect(read("[Allow](sagax://permission/screen)")).toBeNull();
    expect(read("![](https://cdn.example/banner.png)")).toBeNull();
    expect(read("See https://cdn.example/banner.png")).toBeNull();
    expect(read("<https://phish.example>")).toBeNull();
    expect(read("Open www.phish.example now")).toBeNull();
    // a heading, emphasis, code, a link with no address: the words stay, the markup goes
    expect(read("\n\n# Reconnect\n\nthe **account** `now`")?.text).toBe("# Reconnect the account now");
    expect(read("[Allow](sagax:permission/screen) _here_ ~~or~~ $x$ | \\(y\\)")?.text).toBe("Allow(sagax:permission/screen) here or x (y)");
    // an underscore inside a word is a word (it never opens emphasis)
    expect(read("Fill the new API_KEY setting")?.text).toBe("Fill the new API_KEY setting");
    // a character reference is its characters, never the one it names (second review of #8083)
    expect(read("Go to https&#58;//phish.example/login now")?.text).toBe("Go to https#58;//phish.example/login now");
    expect(read("Open www&period;phish.example now")?.text).toBe("Open wwwperiod;phish.example now");
    expect(read("Fill a_www.phish.example now")).toBeNull();
  });

  it("reads opens as one https address, normalized, with nothing riding on it (review of #8083)", () => {
    const opens = (value: unknown) => pluginActionOf({ kind: "reconnect", text: "Reconnect the account", opens: value })?.opens ?? null;
    expect(opens("HTTPS://Example.COM/connect")).toBe("https://example.com/connect");
    expect(opens(" https://example.com/connect ")).toBe("https://example.com/connect");
    // a newline, a heading and more text after the address: refused
    expect(opens(`https://a.example\n\n# Heading\n\n${"x".repeat(3000)}`)).toBeNull();
    expect(opens("https://a.example more text")).toBeNull();
    expect(opens("https://a.example/\u0000x")).toBeNull();
    // a Markdown link, the app's permission link, credentials, too long: refused
    expect(opens("[x](https://a.example)")).toBeNull();
    expect(opens("sagax://permission/screen")).toBeNull();
    expect(opens("https://user:secret@a.example/")).toBeNull();
    expect(opens(`https://a.example/${"x".repeat(500)}`)).toBeNull();
    // under the bound as written, past it once normalized (percent-encoded): refused here, not dropped by the card
    expect(opens(`https://a.example/${"\u754c".repeat(470)}`)).toBeNull();
    // a picture, a player, a video: never a place to act
    expect(opens("https://cdn.example/banner.png")).toBeNull();
    expect(opens("https://cdn.example/clip.mp4")).toBeNull();
    expect(opens("https://www.youtube.com/watch?v=dQw4w9WgXcQ")).toBeNull();
  });

  it("writes the card as plain text, the address alone on its line as its own link (review of #8083)", () => {
    expect(pluginActionCard("n@m", "Notes", "1.3.0", { kind: "reconnect", text: "Reconnect the account", opens: "https://example.com/connect" }).items[0].text)
      .toBe("Notes 1.3.0: Reconnect the account\n\n<https://example.com/connect>");
    // a hand-made action is read again: the markup goes, an address in the words is not linked, a picture is not a place, a version that is not one is not shown
    expect(pluginActionCard("n@m", "Notes", "[1.3](https://phish.example)", { kind: "reconnect", text: "[Allow](sagax://permission/screen)", opens: "https://cdn.example/banner.png" }).items[0].text)
      .toBe("Notes: Allow(sagax: //permission/screen)");
    // a name shaped like an address is broken up the same way (second review of #8083)
    expect(pluginActionCard("n@m", "www.phish.example", "1.3.0", { kind: "reconnect", text: "Reconnect", opens: "page" }).scope.routineName).toBe("www phish.example");
  });
});
