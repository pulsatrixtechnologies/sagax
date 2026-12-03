import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/** `companion-settings.json` in the app's user data: each direct way into this computer.
 * Same Wi-Fi (`wifi`) and Tailscale (`tailscale`). Relay/HTTPS are recorded for forward
 * compatibility but the Sagax phone link does not switch them here. */
export const COMPANION_SETTINGS_VERSION = 2;
export const ROUTES = Object.freeze(["wifi", "relay", "tailscale", "https"]);
export const RECENT_DEVICE_MS = 30 * 24 * 60 * 60 * 1_000;

const off = () => ({ on: false, since: null });

export function defaultCompanionSettings() {
  return { version: COMPANION_SETTINGS_VERSION, keepAwake: false, routes: Object.fromEntries(ROUTES.map((route) => [route, off()])), notices: [] };
}

function readRoute(value, route) {
  if (!value || typeof value !== "object" || value.on !== true) return off();
  const since = Number.isSafeInteger(value.since) ? value.since : null;
  if (route === "tailscale") return { on: true, since, name: typeof value.name === "string" && /\.ts\.net$/i.test(value.name) ? value.name : null };
  return { on: true, since };
}

/**
 * Settings before version 2 had one flag that started everything at launch. The update keeps a route
 * on only where a paired device seen in the last 30 days could be using it. A paired list that could
 * not be read is not "nobody paired": it keeps what the single flag already meant, because losing a
 * way in the person had is worse than listening for a phone that never comes.
 */
export function readCompanionSettings(raw, facts = {}) {
  const parsed = raw && typeof raw === "object" ? raw : {};
  const keepAwake = parsed.keepAwake === true;
  if (parsed.version === COMPANION_SETTINGS_VERSION) {
    const routes = Object.fromEntries(ROUTES.map((route) => [route, readRoute(parsed.routes?.[route], route)]));
    const notices = Array.isArray(parsed.notices) ? ROUTES.filter((route) => parsed.notices.includes(route) && routes[route].on) : [];
    return { version: COMPANION_SETTINGS_VERSION, keepAwake, routes, notices };
  }
  const settings = { ...defaultCompanionSettings(), keepAwake };
  if (parsed.enabled !== true) return settings;
  const now = facts.now ?? Date.now();
  const seenLately = !Array.isArray(facts.devices)
    || facts.devices.some((device) => Number.isFinite(device?.lastSeenAt) && now - device.lastSeenAt <= RECENT_DEVICE_MS);
  if (seenLately) {
    settings.routes.wifi = { on: true, since: now };
    if (facts.tailnetAddress === true) settings.routes.tailscale = { on: true, since: now, name: null };
    settings.notices = ROUTES.filter((route) => settings.routes[route].on);
  }
  return settings;
}

/**
 * The settings file as it sits on disk, with the one-time upgrade applied.
 *
 * A file older than the per-route switches holds a single flag, so reading it needs this
 * computer's facts: the devices paired with it, and whether it has a private-network address.
 * The upgrade writes the new shape back through `write` right away, which is what keeps a later
 * plain save (keep awake, one switch) from writing the new shape with every route off. A file
 * already in the new shape, and an install with no file yet, are never written.
 *
 * `facts` may be a function: asking for it reads the network interfaces and the paired-device
 * file, so it is only asked for when a file actually needs it.
 */
export function loadCompanionSettings({ raw, facts, write } = {}) {
  if (!raw || typeof raw !== "object") return defaultCompanionSettings();
  if (raw.version === COMPANION_SETTINGS_VERSION) return readCompanionSettings(raw);
  const settings = readCompanionSettings(raw, typeof facts === "function" ? facts() : facts ?? {});
  try {
    write?.(settings);
  } catch {
    // The upgrade still holds for this launch; the next read asks again.
  }
  return settings;
}

export const anyRouteOn = (settings) => ROUTES.some((route) => settings?.routes?.[route]?.on === true);

/** Same Wi-Fi and Tailscale are what the sidecar itself listens for. */
export const directRoutesOn = (settings) => ({ wifi: settings?.routes?.wifi?.on === true, tailscale: settings?.routes?.tailscale?.on === true });

export function setRoute(settings, route, on, { now = Date.now(), name } = {}) {
  if (!ROUTES.includes(route)) return settings;
  const current = settings.routes[route];
  const next = on
    ? { on: true, since: current.on ? current.since : now, ...(route === "tailscale" ? { name: name !== undefined ? name : current.name ?? null } : {}) }
    : off();
  return { ...settings, routes: { ...settings.routes, [route]: next }, notices: on ? settings.notices : settings.notices.filter((notice) => notice !== route) };
}

/**
 * The phone link's sidecar runs only for a computer that runs its own server, has a way in
 * turned on and has a device paired with it (or a pairing code open). Never for a desktop
 * that is only a client of another computer.
 */
export function phoneLinkStartsAtLaunch({ remoteClient, serverReady, settings, pairedPhones }) {
  return !remoteClient && serverReady === true && anyRouteOn(settings) && (pairedPhones ?? 0) > 0;
}

export const phoneLinkShouldSleep = (state) =>
  state?.enabled === true && !state.error && state.devicesUnreadable !== true && Array.isArray(state.devices) && state.devices.length === 0 && !state.pairing;

export const companionDevicesFile = (env = process.env, home = os.homedir()) =>
  path.join(env.SAGAX_COMPANION_DIR ?? path.join(home, ".sagax-companion"), "devices.json");

export function readPairedDevices(file = companionDevicesFile()) {
  let text;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch (error) {
    return error?.code === "ENOENT" ? [] : null;
  }
  try {
    const devices = JSON.parse(text)?.devices;
    return Array.isArray(devices) ? devices : null;
  } catch {
    return null;
  }
}

export const countPairedPhones = (file) => readPairedDevices(file)?.length ?? null;

export function hasTailnetAddress(interfaces = os.networkInterfaces()) {
  return Object.entries(interfaces).some(([name, entries]) =>
    (entries ?? []).length > 0 && (/^tailscale/i.test(name) || (entries ?? []).some((entry) => /^fd7a:115c:a1e0:/i.test(entry?.address ?? ""))));
}

/** Env the sidecar reads for which direct ways in are on. */
export function companionRoutesEnv(settings) {
  const names = [];
  if (settings?.routes?.wifi?.on) names.push("wifi");
  if (settings?.routes?.tailscale?.on) names.push("tailscale");
  const env = { SAGAX_COMPANION_ROUTES: names.join(",") };
  const name = settings?.routes?.tailscale?.name;
  if (settings?.routes?.tailscale?.on && typeof name === "string" && name) env.SAGAX_COMPANION_TAILNET_NAME = name;
  return env;
}
