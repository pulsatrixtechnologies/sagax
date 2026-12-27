// Who this computer says it is when the desktop bridge registers it with the
// server (electron/desktop-bridge.mjs): the name it registers under, the other
// names it had, and the newest registration the server accepts. The server
// side is server/desktop/desktop-bridge.ts `register`.
import os from "node:os";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
// oxlint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/g;
export const cleanName = value => String(value ?? "").replace(CONTROL, "").trim().slice(0, 120);

/** The name this computer registers under, and the other names it had
 * (2026-12-06). macOS names a computer on the network after the network it is
 * on ("name.localdomain" from a router, "name.local" with none), and
 * os.hostname() follows it: each network made the same Mac a new computer for
 * the server, back at Always allow, and the person's "mon Mac" could point at
 * the copy asleep. A Mac registers under the name the person gave it
 * (System Settings > General > About, `scutil --get ComputerName`) and says
 * its network names, so the server folds their rows into this one
 * (server/desktop/desktop-bridge.ts `register`). Windows and Linux keep their
 * host name, which does not change with the network. */
export async function computerIdentity({ platform = process.platform, hostname = os.hostname(), run = execFileAsync } = {}) {
  const host = cleanName(hostname);
  if (platform !== "darwin") return { name: host || "Computer", aliases: [] };
  const scutil = async (key) => {
    try { return cleanName((await run("/usr/sbin/scutil", ["--get", key], { timeout: 3000 })).stdout); } catch { return ""; }
  };
  const [computerName, localHost] = await Promise.all([scutil("ComputerName"), scutil("LocalHostName")]);
  const name = computerName || host || "Computer";
  const aliases = [...new Set([host, localHost ? `${localHost}.local` : ""].filter(Boolean))]
    .filter(alias => alias.toLowerCase() !== name.toLowerCase()).slice(0, 4);
  return { name, aliases };
}

/** Registers this computer: `send(body)` posts one registration. `hostname`: a
 * fixed name (tests); else the name is read at each registration (`identity`,
 * computerIdentity), so a renamed Mac is seen on reconnect. `offers`: the
 * capabilities, newest first; a server that predates a capability rejects it
 * (400), so step back. The other names go first: a server that predates them
 * refuses the field (400), and the next offer goes without it. */
export async function registerComputer({ hostname, identity, registration, offers, send }) {
  const names = hostname === undefined ? await identity() : { name: cleanName(hostname) || "Computer", aliases: [] };
  const { id, ...rest } = registration;
  const named = { id, name: names.name, ...rest };
  // #8850: a server from before the create-only write still takes the other
  // names with the newest offer it knows, as it did before that capability.
  const before = offers.find(offer => !offer.exclusiveWrite);
  const create = offers.find(offer => offer.exclusiveWrite && !offer.returnChunks);
  const withNames = [offers[0], ...(create && create !== offers[0] ? [create] : []), ...(before && before !== offers[0] ? [before] : [])];
  const bodies = [
    ...(names.aliases.length ? withNames.map(capabilities => ({ ...named, capabilities, aliases: names.aliases })) : []),
    ...offers.map(capabilities => ({ ...named, capabilities })),
  ];
  for (let index = 0; ; index += 1) {
    try {
      return await send(bodies[index]);
    } catch (error) {
      if (error?.status !== 400 || index === bodies.length - 1) throw error;
    }
  }
}

// Try the newest capabilities first, falling back for older servers.
export function capabilityOffers(registration, mac, agentSessions) {
  const known = { ...registration.capabilities, localModels: true, ...(mac ? { macApps: true } : {}) };
  return [
    ...(agentSessions ? [{ ...known, localMedia: true, localChatStream: true, agentSessions: true, exclusiveWrite: true, returnChunks: true }] : []),
    { ...known, localMedia: true, localChatStream: true, exclusiveWrite: true, returnChunks: true },
    // #8850: write_file can create a file without ever replacing one.
    ...(agentSessions ? [{ ...known, localMedia: true, localChatStream: true, agentSessions: true, exclusiveWrite: true }] : []),
    { ...known, localMedia: true, localChatStream: true, exclusiveWrite: true },
    ...(agentSessions ? [{ ...known, localMedia: true, localChatStream: true, agentSessions: true }] : []),
    // The large local chat streamed back (#5922), then the media of the person's local servers
    { ...known, localMedia: true, localChatStream: true },
    { ...known, localMedia: true },
    ...(mac ? [known] : []),
    { ...registration.capabilities, localModels: true },
    registration.capabilities,
  ];
}
