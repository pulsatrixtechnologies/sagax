// The companion sidecar's lifecycle, as seen by the desktop app.
//
// The sidecar is a separate process on purpose — it is the only thing here
// that listens off-machine, and keeping it out of the harness is what lets
// the harness stay loopback-only and unpatched. But "separate process" does
// not have to mean "open a terminal": the app already forks the harness the
// same way, and a toggle in Settings is what anyone actually wants.
//
// The renderer never talks to the sidecar's control port directly. It calls
// through here, which keeps the UI on one origin, avoids CORS, and means the
// narrow list of things the renderer may ask for is written down in one
// place rather than implied by whatever the control server happens to serve.
import { app, utilityProcess } from "electron";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { resolveCompanionEntry } from "./companion-entry.mjs";
import { waitCompanionExit } from "./companion-exit.mjs";
import {
  cleanupCompanionOriginEndpoint,
  companionOriginHealth,
  createCompanionOriginEndpoint,
} from "./companion-origin-gateway.mjs";
import {
  anyRouteOn,
  companionRoutesEnv,
  defaultCompanionSettings,
  directRoutesOn,
  hasTailnetAddress,
  loadCompanionSettings,
  readPairedDevices,
  setRoute,
} from "./companion-settings.mjs";

export { waitCompanionExit };

// Passed to the fork rather than left to the sidecar's own defaults, so the
// port this file fetches the control API on cannot drift from the port the
// sidecar opened. They must stay clear of the harness, which takes 8799 for
// itself and 8800 for its webhook receiver — the sidecar refuses to start on
// either and says which, rather than racing it for the socket.
const CONTROL_PORT = 8811;
const COMPANION_PORT = 8810;

let proc = null;
// New for each sidecar launch and held only by main and the sidecar, so a page served from the control port cannot drive it.
let controlToken = "";
let lastError = null;
let advertisedHostedUrl = null;
let originTarget = null;
let lifecycleListener = () => {};
const expectedStops = new WeakSet();

/** Where the sidecar's entry lives, and the Node flags it needs.
 *
 * Packaged, it is staged into resources alongside the harness. In dev the
 * compiled dist-companion output is preferred when it exists, and the
 * TypeScript source is the fallback — run with type stripping, exactly as
 * the `companion` script runs it — so the toggle works without a build step
 * nobody remembers. Returning null rather than a path that does not exist is
 * what lets the toggle say so instead of failing with a spawn error nobody
 * can read. */
const entryPoint = (resourcesPath) =>
  resolveCompanionEntry({
    isPackaged: app.isPackaged,
    resourcesPath,
    appPath: app.getAppPath(),
    exists: fs.existsSync,
  });

// ── the remembered toggle ────────────────────────────────────────────────
// The Settings toggle used to be the only thing that ever started the
// sidecar, so a paired phone died with every relaunch of the app: port 8810
// stayed closed until the user rediscovered the switch. The position of the
// toggle is state worth keeping, and it lives in the app's own userData —
// like cua-connection.json — because the app owns the toggle. Not in the
// sidecar's ~/.openmausbot-companion, which is the child process's directory,
// and not in the harness's config.json, which is somebody else's data layout.

const settingsFile = () => path.join(app.getPath("userData"), "companion-settings.json");

function companionSettingsRaw() {
  try {
    return JSON.parse(fs.readFileSync(settingsFile(), "utf8"));
  } catch {
    return null;
  }
}

/** What the old single switch cannot say on its own: the phones actually paired with this
 * computer, and whether it has a private-network address. A paired list that could not be read
 * stays null, which means "unknown" rather than "nobody". */
const settingsUpgradeFacts = () => ({
  devices: readPairedDevices(),
  tailnetAddress: hasTailnetAddress(),
});

/** Write the settings file through temp-and-rename, so a crash mid-write cannot leave a
 * truncated file. A failed write costs auto-start on the next launch, never the toggle. */
function writeCompanionSettings(settings) {
  const file = settingsFile();
  const temporary = `${file}.${process.pid}.tmp`;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(temporary, JSON.stringify(settings, null, 2));
    fs.renameSync(temporary, file);
  } catch {
    try {
      fs.unlinkSync(temporary);
    } catch {
      /* never created, or already renamed */
    }
  }
}

/** The settings as the person left them. A file written before the per-route switches is
 * decided here once against those facts and written back in the new shape, which is what keeps
 * a later plain save (keep awake, one switch) from saving the new shape with every route off. */
function companionSettings() {
  return loadCompanionSettings({
    raw: companionSettingsRaw(),
    facts: settingsUpgradeFacts,
    write: writeCompanionSettings,
  });
}

/** Whether the user left a phone-link way in on. Anything unreadable is "off", because the
 * flag opens a network listener and so fails closed. */
export function companionEnabledAtRest() {
  return anyRouteOn(companionSettings());
}

export function companionKeepAwakeAtRest() {
  return companionSettings().keepAwake;
}

/** The direct ways in the person left on, for anything that decides without a sidecar. */
export function companionDirectRoutesAtRest() {
  return directRoutesOn(companionSettings());
}

/** Remember the toggle's position, over the settings as they now read (a legacy file is
 * therefore upgraded by the first save as well). */
function rememberCompanionSettings(patch) {
  writeCompanionSettings({ ...companionSettings(), ...patch });
}

export function rememberCompanionEnabled(enabled) {
  // Legacy single switch: turning it on enables Same Wi-Fi; turning it off clears every route.
  let settings = companionSettings();
  if (enabled) {
    if (!anyRouteOn(settings)) settings = setRoute(settings, "wifi", true);
  } else {
    settings = defaultCompanionSettings();
    settings.keepAwake = companionKeepAwakeAtRest();
  }
  rememberCompanionSettings(settings);
}

export function rememberCompanionKeepAwake(keepAwake) {
  rememberCompanionSettings({ ...companionSettings(), keepAwake });
}

/** Turn one direct way in on or off and persist it. */
export function rememberCompanionRoute(route, on, extras = {}) {
  rememberCompanionSettings(setRoute(companionSettings(), route, on, extras));
}

// The two ways in this computer serves by itself. The settings file also records the hosted
// ways (relay, https), which the phone link does not switch here.
const DIRECT_ROUTES = ["wifi", "tailscale"];

/** The direct ways in the person has on, in the shape the sidecar's control pipe takes. */
const companionRoutesPayload = () => {
  const routes = companionSettings().routes;
  return {
    wifi: routes.wifi.on === true,
    tailscale: routes.tailscale.on === true,
    tailnetName: routes.tailscale.name ?? null,
  };
};

/** The person's own choice of a direct way in: written down, then handed to a running sidecar
 * at once, so the choice holds without a restart and without touching the other way in. */
export async function companionSetRoute(route, on, extras = {}) {
  if (!DIRECT_ROUTES.includes(route)) return companionState();
  rememberCompanionRoute(route, on === true, extras);
  if (proc) {
    try {
      await control("PUT", "/routes", companionRoutesPayload(), { timeoutMs: 6_000 });
    } catch {
      // Coming up or going away: its next start gets the same choice through the environment.
    }
  }
  return companionState();
}

/** Ask the sidecar's own control server, which is the same API the standalone
 * page uses. Short timeout: this is loopback, and a spinner in Settings that
 * never resolves is worse than an error. */
async function control(method, urlPath, body, { timeoutMs = 4_000 } = {}) {
  const options = {
    method,
    signal: AbortSignal.timeout(timeoutMs),
    headers: { "x-openmausbot-control-token": controlToken },
  };
  if (body !== undefined) {
    options.body = JSON.stringify(body);
    options.headers["content-type"] = "application/json";
  }
  const res = await fetch(`http://127.0.0.1:${CONTROL_PORT}${urlPath}`, options);
  if (!res.ok && res.status !== 404) throw new Error(`companion control ${res.status}`);
  return res.json();
}

/** Whether this process owns a running sidecar. */
export function companionRunning() {
  return proc !== null;
}

/** The hosted route the owned sidecar is currently advertising. This is
 * process-local public state only; the connector credential never enters
 * this module. */
export function companionAdvertisedHostedUrl() {
  return proc ? advertisedHostedUrl : null;
}

/** Exact private origin belonging to the currently owned sidecar. This value
 * is main-process-only and must never cross IPC into the renderer. */
export function companionOriginTarget() {
  return proc && originTarget ? { ...originTarget } : null;
}

/** Main installs one synchronous exit observer. It invalidates the guardian
 * before this module cleans up the generation's socket path. */
export function setCompanionLifecycleListener(listener = () => {}) {
  lifecycleListener = listener;
}

// Every lifecycle transition runs to completion before the next one begins.
//
// Without this the guards below look sufficient and are not, because each one
// is a check followed by an await. Three things go wrong, and all of them end
// with the toggle and reality disagreeing: two concurrent starts both pass
// `if (proc)` and fork two sidecars; a failed start overwrites the `proc` a
// successful one just published; and a stop issued mid-startup finds `proc`
// still null, so it kills nothing and the start it raced then publishes a
// sidecar the user has already asked to shut down.
let transition = Promise.resolve();

/** Queue a lifecycle transition behind whatever is already in flight. */
const serialize = (work) => {
  const next = transition.then(work, work);
  // The chain itself must never carry a rejection forward, or one failed
  // transition would poison every transition after it.
  transition = next.then(
    () => {},
    () => {},
  );
  return next;
};

/** Fork the sidecar and wait for it to answer. Resolves with the panel's
 * state either way — a failed start is a message, never a thrown error. */
export function startCompanion(options) {
  return serialize(() => start(options));
}

/** Stop the sidecar and wait for it to actually be gone. */
export function stopCompanion() {
  return serialize(() => stop());
}

/** startCompanion's body, run inside the transition queue. */
async function start({ resourcesPath, harnessPort, mutationToken, hostedUrl = null, secretPublicKey = null, log }) {
  if (proc) return companionState();
  lastError = null;
  const resolved = entryPoint(resourcesPath);
  if (!resolved) {
    // In dev this now means even companion/src is gone — a broken checkout,
    // not a missing build step, so the old "run pnpm build:companion" advice
    // would send someone to a command that cannot help.
    lastError = app.isPackaged
      ? "the companion is missing from this build"
      : "the companion sources are missing from this checkout";
    return companionState();
  }
  log?.(`companion fork ${resolved.entry}`);

  let allocatedOrigin;
  try {
    allocatedOrigin = createCompanionOriginEndpoint();
  } catch {
    lastError = "the private companion origin could not be created";
    return companionState();
  }
  let cleanedOrigin = false;
  const cleanupOrigin = () => {
    if (cleanedOrigin) return;
    cleanedOrigin = true;
    cleanupCompanionOriginEndpoint(allocatedOrigin);
  };

  // Never inherit an endpoint from the launch environment. The main process
  // passes this value only after it has verified the managed connector, and
  // an inherited value would bypass that gate and make Settings claim a dead
  // or attacker-selected route is ready.
  const childEnvironment = { ...process.env };
  delete childEnvironment.SAGAX_COMPANION_HOSTED_URL;
  delete childEnvironment.SAGAX_COMPANION_INTERNAL_ORIGIN;
  delete childEnvironment.SAGAX_PHONE_SECRET_PUBLIC_KEY;
  if (hostedUrl) childEnvironment.SAGAX_COMPANION_HOSTED_URL = hostedUrl;
  childEnvironment.SAGAX_COMPANION_INTERNAL_ORIGIN = allocatedOrigin.socketPath;
  if (/^[A-Za-z0-9_-]{87}$/.test(String(secretPublicKey ?? ""))) {
    childEnvironment.SAGAX_PHONE_SECRET_PUBLIC_KEY = secretPublicKey;
  }

  controlToken = randomBytes(32).toString("base64url");
  let child;
  try {
    // The settings already carry the person's own choice of ways in, upgraded once from the
    // old single switch with this computer's facts. Forcing one route on here is what used to
    // strand a phone that only ever reached this computer over the private network.
    const routeEnv = companionRoutesEnv(companionSettings());
    child = utilityProcess.fork(resolved.entry, [], {
      env: {
        ...childEnvironment,
        ...routeEnv,
        SAGAX_PORT: String(harnessPort),
        SAGAX_COMPANION_PORT: String(COMPANION_PORT),
        SAGAX_CONTROL_PORT: String(CONTROL_PORT),
      },
      // how the TS-source fallback gets --experimental-strip-types; empty for
      // compiled entries
      execArgv: resolved.execArgv,
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch {
    cleanupOrigin();
    lastError = "the companion process could not be started";
    return companionState();
  }
  child.once("spawn", () => {
    // Never expose this capability in argv, environment, logs or the renderer.
    try {
      child.postMessage({ type: "openmausbot:companion-mutation-token", token: mutationToken, controlToken });
    } catch {
      log?.("companion authorization could not be initialized");
      child.kill();
    }
  });
  child.stdout?.on("data", (d) => log?.(`[companion] ${String(d).trimEnd()}`));
  child.stderr?.on("data", (d) => log?.(`[companion err] ${String(d).trimEnd()}`));

  let exited = false;
  child.once("exit", (code) => {
    exited = true;
    // A non-zero exit before we saw it answer is the interesting case: the
    // usual cause is the port already being taken, and the sidecar's own
    // message says which one and why.
    if (proc === child) {
      proc = null;
      advertisedHostedUrl = null;
      originTarget = null;
      lifecycleListener({
        type: "exit",
        expected: expectedStops.has(child),
        pid: child.pid,
      });
    }
    cleanupOrigin();
    log?.(`companion exited code=${code}`);
  });

  // Wait for the control port rather than assuming the fork worked. Without
  // this the toggle would flip to "on" and the panel would then fail every
  // request, which reads as a broken app rather than a failed start.
  for (let i = 0; i < 40; i++) {
    if (exited) {
      lastError = "the companion could not start — check the log";
      return companionState();
    }
    try {
      const state = await control("GET", "/state");
      // An answer on the control port proves something is listening there,
      // not that it is the child we just forked. A sidecar started by hand,
      // or one left behind by a previous run, answers exactly the same and
      // would be adopted as ours — after which the toggle drives a process
      // it does not own and stopping it does nothing visible. Match the pid.
      if (state?.pid !== undefined && child.pid !== undefined && state.pid !== child.pid) {
        try {
          child.kill();
        } catch {
          /* already gone */
        }
        lastError = `port ${CONTROL_PORT} is already serving another companion — stop it and try again`;
        return companionState();
      }
      if (!Number.isSafeInteger(child.pid) || child.pid <= 0) {
        throw new Error("child pid unavailable");
      }
      const target = { pid: child.pid, socketPath: allocatedOrigin.socketPath };
      if (!(await companionOriginHealth(target))) throw new Error("private origin not ready");
      proc = child;
      advertisedHostedUrl = hostedUrl;
      originTarget = Object.freeze(target);
      return companionState();
    } catch {
      await new Promise((r) => setTimeout(r, 150));
    }
  }
  try {
    child.kill();
  } catch {
    /* already gone */
  }
  lastError = "the companion did not come up in time";
  return companionState();
}

/** stopCompanion's body, run inside the transition queue. */
async function stop() {
  const child = proc;
  proc = null;
  advertisedHostedUrl = null;
  originTarget = null;
  lastError = null;
  if (!child) return companionState();
  expectedStops.add(child);
  try {
    child.kill();
  } catch {
    /* already gone */
  }
  // kill() asks. Returning before the process is actually gone means the
  // next start races a sidecar still holding the port, and the user sees the
  // toggle fail for a reason that has already stopped being true.
  await waitCompanionExit(child);
  return companionState();
}

/** Publish or withdraw the hosted route without replacing the sidecar (and
 * therefore without changing the exact private origin the guardian owns).
 * Callers publish only after public health verification succeeds. */
export function setCompanionHostedUrl(endpoint) {
  return serialize(async () => {
    if (!proc) return companionState();
    const state = await control("PUT", "/hosted-endpoint", { url: endpoint || null });
    advertisedHostedUrl = endpoint || null;
    return state;
  });
}

/** Everything the panel renders. Shaped so "off" is a complete answer rather
 * than an absence — the panel should never have to guess. */
export async function companionState() {
  const keepAwake = companionKeepAwakeAtRest();
  // The person's switches, whether or not the sidecar is up: the panel shows the choice they
  // left, not a guess about what a running sidecar happens to be serving.
  const routes = companionRoutesPayload();
  if (!proc) {
    const state = {
      enabled: false,
      keepAwake,
      routes,
      port: COMPANION_PORT,
      devices: [],
      connectedDeviceIds: [],
      pairing: null,
    };
    if (lastError) state.error = lastError;
    return state;
  }
  try {
    const state = await control("GET", "/state");
    return { enabled: true, keepAwake, ...state, routes };
  } catch {
    // running but unreachable: report it rather than claiming health
    return {
      enabled: true,
      keepAwake,
      routes,
      port: COMPANION_PORT,
      devices: [],
      connectedDeviceIds: [],
      pairing: null,
      error: "the companion is not responding",
    };
  }
}

/** Ask Tailscale's CLI (never the macOS app) and tell the sidecar the name.
 * Only called when the person turns Tailscale on or presses Check again. */
export async function companionRefreshTailscale() {
  const { checkTailscale } = await import("./tailscale-check.mjs");
  let checked;
  try {
    checked = await checkTailscale();
  } catch {
    const state = await companionState();
    return { ...state, error: state.error ?? "Tailscale could not be checked." };
  }
  const name = checked.state === "ready" ? checked.name : null;
  rememberCompanionRoute("tailscale", true, { name });
  if (proc) {
    try {
      await control("PUT", "/routes", companionRoutesPayload(), { timeoutMs: 6_000 });
    } catch {
      /* sidecar may still be coming up; env on next start carries the name */
    }
  }
  const state = await companionState();
  return {
    ...state,
    keepAwake: companionKeepAwakeAtRest(),
    tailscaleProblem: checked.state === "ready" ? undefined : checked.state,
  };
}

/** Open or close a pairing window on the running sidecar. A conditional close
 * cannot erase a newer code created after the renderer began cancelling. */
export async function companionPairing(open, expectedToken) {
  if (!proc) return companionState();
  const conditionalClose = !open && expectedToken !== undefined;
  const candidate = String(expectedToken ?? "");
  const token = /^(?:sgx|omb)_pair_[A-Za-z0-9_-]{43}$/.test(candidate)
    ? candidate
    : "invalid-pairing-token";
  const path = conditionalClose
    ? `/pairing?expectedToken=${encodeURIComponent(token)}`
    : "/pairing";
  try {
    const state = await control(open ? "POST" : "DELETE", path);
    return {
      enabled: true,
      keepAwake: companionKeepAwakeAtRest(),
      ...state,
    };
  } catch {
    const state = await companionState();
    return {
      ...state,
      error: state.error ?? "Phone pairing could not be updated.",
    };
  }
}

/** Unpair one device. Ignores an id the renderer should not have sent. */
export async function companionRevoke(deviceId) {
  if (!proc) return companionState();
  // the id came from the renderer, so it does not get to shape a path
  if (!/^[\w-]{1,64}$/.test(String(deviceId ?? ""))) return companionState();
  await control("DELETE", `/devices/${deviceId}`).catch(() => {});
  return companionState();
}

/** Enable or remove interactive cloud-desktop access for one paired phone. */
export async function companionCloudDesktopAccess(deviceId, allowed) {
  if (!proc) return companionState();
  if (!/^[\w-]{1,64}$/.test(String(deviceId ?? ""))) return companionState();
  await control(allowed ? "POST" : "DELETE", `/devices/${deviceId}/cloud-desktop`).catch(() => {});
  return companionState();
}

/** Browser access is its own per-device grant, never inherited from VM access. */
export async function companionBrowserControlAccess(deviceId, allowed) {
  if (!proc) return companionState();
  if (!/^[\w-]{1,64}$/.test(String(deviceId ?? ""))) return companionState();
  await control(allowed ? "POST" : "DELETE", `/devices/${deviceId}/browser-control`);
  return companionState();
}
