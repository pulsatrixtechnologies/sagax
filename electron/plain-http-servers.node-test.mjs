// Chromium hides the microphone from a page whose address is plain http, even a
// server the person runs on their own network, so a Live call there never
// starts. The desktop vouches for those saved origins on the Chromium command
// line, which it can only do before Electron is ready.
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { plainHttpServerOrigins, vouchForPlainHttpServers } from "./plain-http-servers.mjs";

// Neutral names only: this repository is public (#2830).
const saved = [
  { id: "lan", kind: "remote", name: "Acme LAN", origin: "http://192.168.1.20:8799" },
  // A MagicDNS name is WireGuard underneath, so plain http there is still private.
  { id: "tail", kind: "remote", name: "Acme tailnet", origin: "http://box.tail0abc.ts.net:8799" },
  { id: "cgnat", kind: "remote", name: "Acme relay", origin: "http://100.64.5.6:8799" },
  { id: "link", kind: "remote", name: "Acme link", origin: "http://169.254.7.8:8799" },
  { id: "home", kind: "remote", name: "Home", origin: "http://nas.home.arpa:8799" },
  // A bare name the local resolver fills in stays on this network.
  { id: "bare", kind: "remote", name: "Nas", origin: "http://nas:8799" },
  { id: "six", kind: "remote", name: "Acme v6", origin: "http://[fd00::12]:8799" },
  // https never needs a vouch, and loopback is already secure to Chromium.
  { id: "tls", kind: "remote", name: "Acme cloud", origin: "https://bot.acme.test" },
  { id: "loop", kind: "remote", name: "This computer", origin: "http://127.0.0.1:8799" },
  { id: "named", kind: "remote", name: "Local test", origin: "http://localhost:3000" },
  // Plain http on the open internet carries the session in clear: never vouched for.
  { id: "clear", kind: "remote", name: "Acme site", origin: "http://bot.acme.test" },
  { id: "vps", kind: "remote", name: "Acme VPS", origin: "http://203.0.113.9:8799" },
  // A trailing dot makes a one-label name absolute: public DNS answers it.
  { id: "absolute", kind: "remote", name: "Acme absolute", origin: "http://nas.:8799" },
  { id: "local-dir", kind: "local", name: "Acme folder", dataDir: "/tmp/acme" },
  // The same server saved twice is vouched for once.
  { id: "twice", kind: "remote", name: "Acme LAN again", origin: "http://192.168.1.20:8799" },
  // Chromium splits the switch on commas, so this host would vouch for a second, public origin too.
  { id: "comma", kind: "remote", name: "Acme odd", origin: "http://nas,.local" },
];

test("only a saved server at a private-network http address is vouched for, so a Live call there gets the microphone", () => {
  assert.deepEqual(plainHttpServerOrigins(saved), [
    "http://192.168.1.20:8799",
    "http://box.tail0abc.ts.net:8799",
    "http://100.64.5.6:8799",
    "http://169.254.7.8:8799",
    "http://nas.home.arpa:8799",
    "http://nas:8799",
    "http://[fd00::12]:8799",
  ]);
  assert.deepEqual(plainHttpServerOrigins([]), []);
  assert.deepEqual(plainHttpServerOrigins(undefined), []);
  assert.deepEqual(plainHttpServerOrigins([{ id: "broken", kind: "remote", origin: 42 }]), []);
  assert.deepEqual(plainHttpServerOrigins([{ id: "broken", kind: "remote", origin: "not a server address" }]), []);
});

test("the vouch keeps an origin already on the command line and adds nothing when no saved server needs it", () => {
  const SWITCH = "unsafely-treat-insecure-origin-as-secure";
  const commandLine = (given) => {
    const switches = new Map(given ? [[SWITCH, given]] : []);
    return { switches, getSwitchValue: (name) => switches.get(name) ?? "", appendSwitch: (name, value) => switches.set(name, value) };
  };
  const fresh = commandLine();
  vouchForPlainHttpServers(fresh, [{ id: "lan", kind: "remote", origin: "http://192.168.1.20:8799" }]);
  assert.equal(fresh.switches.get(SWITCH), "http://192.168.1.20:8799");
  const given = commandLine("http://lab.acme.test:3000");
  vouchForPlainHttpServers(given, [{ id: "lan", kind: "remote", origin: "http://192.168.1.20:8799" }]);
  assert.equal(given.switches.get(SWITCH), "http://lab.acme.test:3000,http://192.168.1.20:8799");
  const none = commandLine();
  vouchForPlainHttpServers(none, [{ id: "tls", kind: "remote", origin: "https://bot.acme.test" }]);
  assert.equal(none.switches.size, 0);
});

// The switch only counts while Chromium reads the command line, which it does
// as its processes start: a vouch made from app.whenReady() is already too
// late, and only the packaged app would show it. This pins the call at module
// scope, the way electron/local-only-hoist.node-test.mjs pins its order.
const main = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "main.mjs"), "utf8").split("\n");
const code = (line) => !/^\s*(?:\/\/|\/?\*)/.test(line);
const vouch = main.findIndex((line) => code(line) && line.startsWith("vouchForPlainHttpServers(app.commandLine,"));
const ready = main.findIndex((line) => code(line) && /app\.whenReady\(\)/.test(line));

test("main.mjs vouches while it still runs, before Electron is ready", () => {
  assert.ok(vouch >= 0, "main.mjs never vouches for the saved plain http servers, so the microphone stays hidden from a Live call there");
  assert.ok(ready >= 0, "no app.whenReady() found in main.mjs");
  assert.ok(
    vouch < ready,
    `the vouch sits on line ${vouch + 1}, at or below app.whenReady() on line ${ready + 1}: Chromium has read its command line already`,
  );
});
