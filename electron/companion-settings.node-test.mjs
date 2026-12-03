import assert from "node:assert/strict";
import test from "node:test";

import {
  COMPANION_SETTINGS_VERSION, RECENT_DEVICE_MS, anyRouteOn, companionRoutesEnv, defaultCompanionSettings, directRoutesOn,
  hasTailnetAddress, loadCompanionSettings, phoneLinkShouldSleep, phoneLinkStartsAtLaunch, readCompanionSettings, setRoute,
} from "./companion-settings.mjs";

const NOW = 1_800_000_000_000;
const on = (routes) => routes.reduce((settings, route) => setRoute(settings, route, true, { now: NOW }), defaultCompanionSettings());
const here = { remoteClient: false, serverReady: true, settings: on(["wifi"]), pairedPhones: 1 };

test("every way in is off on a new install", () => {
  const settings = readCompanionSettings(null);
  assert.equal(anyRouteOn(settings), false);
  assert.deepEqual(settings.notices, []);
});

test("the phone link starts at launch only for this computer's own server, with a way in on and a device paired", () => {
  assert.equal(phoneLinkStartsAtLaunch(here), true);
  assert.equal(phoneLinkStartsAtLaunch({ ...here, remoteClient: true }), false, "a desktop that is only a client of another computer");
  assert.equal(phoneLinkStartsAtLaunch({ ...here, serverReady: false }), false, "no server of its own running");
  assert.equal(phoneLinkStartsAtLaunch({ ...here, settings: defaultCompanionSettings() }), false, "every way in off");
  assert.equal(phoneLinkStartsAtLaunch({ ...here, pairedPhones: 0 }), false, "on, but nothing paired: it sleeps");
  assert.equal(phoneLinkStartsAtLaunch({ ...here, pairedPhones: null }), false, "the paired list could not be read");
});

test("an empty sidecar sleeps; one with a device or an open code stays", () => {
  assert.equal(phoneLinkShouldSleep({ enabled: true, devices: [], pairing: null }), true);
  assert.equal(phoneLinkShouldSleep({ enabled: true, devices: [{ id: "a" }], pairing: null }), false);
  assert.equal(phoneLinkShouldSleep({ enabled: true, devices: [], pairing: { code: "1" } }), false);
  assert.equal(phoneLinkShouldSleep({ enabled: true, devices: [], pairing: null, devicesUnreadable: true }), false);
  assert.equal(phoneLinkShouldSleep({ enabled: false, devices: [], pairing: null }), false);
});

test("each route is its own switch; turning one off drops its notice", () => {
  let settings = setRoute(defaultCompanionSettings(), "tailscale", true, { now: NOW, name: "mac.tail1.ts.net" });
  assert.deepEqual(directRoutesOn(settings), { wifi: false, tailscale: true });
  assert.deepEqual(settings.routes.tailscale, { on: true, since: NOW, name: "mac.tail1.ts.net" });
  settings = { ...settings, notices: ["tailscale"] };
  settings = setRoute(settings, "tailscale", false);
  assert.deepEqual(settings.routes.tailscale, { on: false, since: null });
  assert.deepEqual(settings.notices, []);
});

const device = (overrides = {}) => ({ id: "d", lastSeenAt: NOW - 60_000, routes: "any", ...overrides });
const migrate = (facts, raw = { enabled: true, keepAwake: true }) => readCompanionSettings(raw, { now: NOW, ...facts });
const kept = (settings) => Object.entries(settings.routes).filter(([, route]) => route.on).map(([name]) => name);

test("the update turns everything off when nothing was paired, and keeps nothing on silently", () => {
  assert.deepEqual(kept(migrate({ devices: [] })), []);
  assert.deepEqual(kept(migrate({ devices: [device()] }, { enabled: false })), []);
  const stale = migrate({ devices: [device({ lastSeenAt: NOW - RECENT_DEVICE_MS - 1 })], tailnetAddress: true });
  assert.deepEqual(kept(stale), [], "a device not seen in 30 days keeps nothing on");
});

test("the update keeps Same Wi-Fi for a recent device, and Tailscale when a tailnet address is present", () => {
  const phone = migrate({ devices: [device()] });
  assert.deepEqual(kept(phone), ["wifi"]);
  assert.deepEqual(phone.notices, ["wifi"]);
  assert.equal(phone.keepAwake, true);
  assert.equal(phone.version, COMPANION_SETTINGS_VERSION);

  const tailnet = migrate({ devices: [device()], tailnetAddress: true });
  assert.deepEqual(kept(tailnet), ["wifi", "tailscale"]);
  assert.equal(tailnet.routes.tailscale.name, null, "the name is asked for only on Check again");
});

test("the upgrade writes the new shape back once, so a later plain save cannot lose a way in", () => {
  const written = [];
  const upgraded = loadCompanionSettings({
    raw: { enabled: true, keepAwake: true },
    facts: { devices: [device()], tailnetAddress: true, now: NOW },
    write: (settings) => written.push(settings),
  });
  assert.deepEqual(kept(upgraded), ["wifi", "tailscale"]);
  assert.equal(written.length, 1, "one write, and after it the file is in the new shape");
  assert.equal(written[0].version, COMPANION_SETTINGS_VERSION);
  assert.deepEqual(written[0].notices, ["wifi", "tailscale"]);

  // What the write is for: the saved file needs no facts to read, so any later save (keep
  // awake, one switch) carries the ways in instead of writing the new shape with none on.
  const asSaved = JSON.parse(JSON.stringify(written[0]));
  assert.deepEqual(kept(readCompanionSettings(asSaved)), ["wifi", "tailscale"]);
  assert.equal(companionRoutesEnv(readCompanionSettings(asSaved)).SAGAX_COMPANION_ROUTES, "wifi,tailscale");
  const savedKeepAwake = readCompanionSettings({ ...asSaved, keepAwake: false });
  assert.deepEqual(kept(savedKeepAwake), ["wifi", "tailscale"], "the keep-awake save keeps both ways in");
  assert.equal(savedKeepAwake.keepAwake, false);
});

test("the upgrade runs once: a file in the new shape, and no file at all, are never written", () => {
  let writes = 0;
  let factsAsked = 0;
  const write = () => { writes += 1; };
  const facts = () => { factsAsked += 1; return { devices: [device()], tailnetAddress: true, now: NOW }; };
  assert.deepEqual(kept(loadCompanionSettings({ raw: on(["tailscale"]), facts, write })), ["tailscale"]);
  assert.deepEqual(kept(loadCompanionSettings({ raw: null, facts, write })), []);
  assert.deepEqual(kept(loadCompanionSettings({ write })), []);
  assert.equal(writes, 0, "nothing to upgrade, nothing written");
  assert.equal(factsAsked, 0, "the facts cost an interface read, so they are asked for only when needed");
});

test("the facts may arrive as a function, which is how the app hands them over", () => {
  const written = [];
  const upgraded = loadCompanionSettings({
    raw: { enabled: true },
    facts: () => ({ devices: [device()], tailnetAddress: true, now: NOW }),
    write: (settings) => written.push(settings),
  });
  assert.deepEqual(kept(upgraded), ["wifi", "tailscale"]);
  assert.equal(written.length, 1, "the same single write");
});

test("the upgrade keeps the old switch's way in when the paired list could not be read", () => {
  const unreadable = loadCompanionSettings({ raw: { enabled: true }, facts: { devices: null, now: NOW }, write: () => {} });
  assert.deepEqual(kept(unreadable), ["wifi"], "an unreadable paired list is not the same as nobody paired");
  assert.equal(unreadable.routes.tailscale.on, false, "no private-network address means no second way in");
});

test("settings already in the new shape are read as written", () => {
  const written = { ...on(["wifi"]), notices: ["wifi", "tailscale"] };
  const read = readCompanionSettings(JSON.parse(JSON.stringify(written)));
  assert.deepEqual(kept(read), ["wifi"]);
  assert.deepEqual(read.notices, ["wifi"], "a notice for a route that is off is dropped");
  assert.equal(readCompanionSettings({ version: COMPANION_SETTINGS_VERSION, routes: { wifi: { on: "yes" } } }).routes.wifi.on, false);
});

test("companionRoutesEnv lists only the direct ways that are on", () => {
  assert.deepEqual(companionRoutesEnv(defaultCompanionSettings()), { SAGAX_COMPANION_ROUTES: "" });
  assert.deepEqual(companionRoutesEnv(on(["wifi", "tailscale"])), { SAGAX_COMPANION_ROUTES: "wifi,tailscale" });
  const named = setRoute(on(["tailscale"]), "tailscale", true, { name: "mac.tail1.ts.net" });
  assert.deepEqual(companionRoutesEnv(named), {
    SAGAX_COMPANION_ROUTES: "tailscale",
    SAGAX_COMPANION_TAILNET_NAME: "mac.tail1.ts.net",
  });
});

test("hasTailnetAddress looks at Tailscale's own interface, never a 100.64 alone", () => {
  assert.equal(hasTailnetAddress({ en0: [{ address: "100.80.0.9" }] }), false);
  assert.equal(hasTailnetAddress({ tailscale0: [{ address: "100.70.0.1" }] }), true);
  assert.equal(hasTailnetAddress({ utun4: [{ address: "fd7a:115c:a1e0::5" }] }), true);
});
