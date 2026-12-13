import { describe, expect, it } from "vitest";

import { BLOCKED_DOMAINS, BLOCKED_GITHUB_OWNERS } from "../electron/upstream-hosts.mjs";
import { scanText } from "./check-no-phone-home.mjs";

// The server's own table, as esbuild writes it into dist-server/index.js.
const SERVER_TABLE = `var APNS_HOSTS = Object.freeze({
  production: "api.push.apple.com",
  sandbox: "api.sandbox.push.apple.com"
});`;

// The same table as tsc writes it into dist-server/server/push/config.js.
const SERVER_TABLE_TSC = `export const APNS_HOSTS = Object.freeze({
    production: "api.push.apple.com",
    sandbox: "api.sandbox.push.apple.com",
});`;

// The same table and the block list as the bundle writes them since #7613,
// without optional spaces (scripts/bundle-server.mjs minifyWhitespace).
const SERVER_TABLE_COMPACT = `var APNS_HOSTS=Object.freeze({production:"api.push.apple.com",sandbox:"api.sandbox.push.apple.com"}),DEFAULT_TEAM="";`;
const BLOCK_LIST_COMPACT = `var BLOCKED_DOMAINS=Object.freeze(${JSON.stringify(BLOCKED_DOMAINS)}),BLOCKED_GITHUB_OWNERS=Object.freeze(${JSON.stringify(BLOCKED_GITHUB_OWNERS)});`;

describe("check-no-phone-home: APNs", () => {
  it("allows the APNs host table in the server bundle", () => {
    expect(scanText(SERVER_TABLE, "dist-server/index.js")).toEqual([]);
    expect(scanText(SERVER_TABLE_TSC, "dist-server/server/push/config.js")).toEqual([]);
    expect(scanText(SERVER_TABLE_COMPACT, "dist-server/index.js")).toEqual([]);
  });

  it("refuses the same table in the desktop renderer or the Electron shell", () => {
    expect(scanText(SERVER_TABLE, "dist/assets/index.js").map((f) => f.match)).toEqual(["api.push.apple.com", "api.sandbox.push.apple.com"]);
    expect(scanText(SERVER_TABLE_COMPACT, "dist/assets/index.js").map((f) => f.match)).toEqual(["api.push.apple.com", "api.sandbox.push.apple.com"]);
    expect(scanText(SERVER_TABLE, "electron/main.mjs")).toHaveLength(2);
  });

  it("refuses an APNs host anywhere else in the server bundle", () => {
    const stray = `fetch("https://api.push.apple.com/3/device/" + token)`;
    expect(scanText(stray, "dist-server/index.js").map((f) => f.name)).toEqual(["Apple Push Notification service"]);
  });
});

describe("check-no-phone-home: the block list in a bundle written without spaces", () => {
  it("allows the block list itself", () => {
    expect(scanText(BLOCK_LIST_COMPACT, "dist-server/chunk-ABCDEFGH.js")).toEqual([]);
  });

  it("still refuses a blocked host named anywhere else", () => {
    const stray = `var HOME="https://cloud.${BLOCKED_DOMAINS[0]}",OWNER="${BLOCKED_GITHUB_OWNERS[0]}";`;
    expect(scanText(stray, "dist-server/index.js").map((f) => f.name))
      .toEqual(["upstream service host", "upstream author's GitHub"]);
  });
});

// A nearby declaration used to hide unrelated calls in the same context window.
// Exercise each declaration separately so one exception cannot mask another.
for (const compact of [false, true]) {
  const space = compact ? "" : " ";
  const freeze = (name, values) => `var ${name}${space}=${space}Object.freeze(${JSON.stringify(values)});`;
  describe(compact ? "compact declarations" : "spaced declarations", () => {
    for (const [name, declaration, host, count] of [
      ["APNS_HOSTS", compact ? SERVER_TABLE_COMPACT : SERVER_TABLE, "api.push.apple.com", 2],
      ["BLOCKED_DOMAINS", freeze("BLOCKED_DOMAINS", BLOCKED_DOMAINS), BLOCKED_DOMAINS[0], 5],
      ["BLOCKED_GITHUB_OWNERS", freeze("BLOCKED_GITHUB_OWNERS", BLOCKED_GITHUB_OWNERS), BLOCKED_GITHUB_OWNERS[0], 1],
    ]) {
      const scan = (text) => scanText(text, "dist-server/index.js");
      it(`requires the complete ${name} identifier`, () => {
        expect(scan(declaration)).toEqual([]);
        for (const prefix of ["X", "$", "é"]) {
          expect(scan(declaration.replace(name, prefix + name))).toHaveLength(count);
        }
      });

      it(`reports calls on both sides of ${name} at their own lines`, () => {
        const call = `fetch("https://${host}/");`;
        const hits = scan([call, declaration, call].join("\n"));
        expect(hits.map((hit) => [hit.line, hit.match])).toEqual([[1, host], [declaration.split("\n").length + 2, host]]);
      });

      it(`requires the exact literal in ${name}`, () => {
        expect(scan(declaration.replace(host, host + "/path"))).toHaveLength(count);
      });
    }
  });
}
