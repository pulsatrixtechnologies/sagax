// Technician side of a Tailcat remote support session, on the computer this
// Sagax runs on (the desktop PC, or the bot's cloud computer). Every open
// creates its own tailcat client key, kept in that session's folder only and
// deleted when the session is closed or past its end. There is no shared
// technician key. Perspicax receives the public nodekey only and binds it into
// the short session grant it signs for the helper. The model is not asked for
// either.
import { randomBytes } from "node:crypto";
import { spawnChild } from "../process/spawn-helper.ts";
import { readFileSync } from "node:fs";
import { chmod, mkdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { isTailcatAddress, TAILCAT_ADDRESS_MAX } from "../../shared/remote-session.ts";
import { parseUnattendedHostId } from "../../shared/remote-unattended-host.ts";
import {
  liveSupportKey,
  normPrincipal,
  SUPPORT_KEY_FILE,
  SUPPORT_PENDING,
  SUPPORT_PUB_FILE,
  supportFolderOwner,
  sweepSupportKeys,
} from "./remote-session-probe.ts";
import { resolveTailcatBinary } from "../tailcat-bin.ts";

/** Frozen template Perspicax renders (gateway remote_support::template). */
export const REMOTE_SUPPORT_TEMPLATE = "tailcat-0.7.0/2";
export const TECHNICIAN_MAX = 80;
export const CALL_REF_MAX = 80;
export const REMOTE_SUPPORT_SCOPES = ["full-control", "view-only", "shell-only"] as const;
export type RemoteSupportScope = typeof REMOTE_SUPPORT_SCOPES[number];
const NODEKEY = /^nodekey:[0-9a-f]{64}$/;
const SESSION = /^[0-9a-f]{12}$/;
const CODE = /^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{6}$/;
const RFC3339 = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;
const DEFAULT_MS = 2 * 60 * 60 * 1000;
const MAX_MS = 24 * 60 * 60 * 1000;
const MISSING = "tailcat is not installed with this Sagax, so the session key cannot be created. The private key was not sent. Do not download tailcat and do not copy it into a system directory.";
const CREATE_FAILED = "The session key could not be created on this computer. The private key was not sent.";
const KEEP_FAILED = "Perspicax opened the session, but this computer could not keep its session key. Close it (cancelled) with remote_support_close and open a new one.";

export interface TailcatRunResult {
  code: number | null;
  stdout: string;
  stderr: string;
  error?: "missing";
}

/** One tailcat invocation. Tests pass a fake. The default spawns the binary Sagax ships and kills only that child. */
export type TailcatRun = (args: readonly string[], opts: { timeoutMs: number }) => Promise<TailcatRunResult>;

export interface RemoteSupportContext {
  dir: string;
  technicianName?: string;
  orgName?: string;
  now?: () => Date;
  run?: TailcatRun;
  sessionId?: () => string;
}

/** Who opened a session: written into open.json, checked before a tunnel resolves. */
export interface SupportOwner {
  principalId: string;
  botId: string;
}

export interface ToolAnswer {
  text: string;
  isError?: boolean;
}

/** The proxy env (server/index.ts agentsIntegration). Absent when the turn has no local directory. */
export function remoteSupportFromEnv(env: NodeJS.ProcessEnv): RemoteSupportContext | undefined {
  const dir = env.SAGAX_REMOTE_SUPPORT_DIR?.trim();
  if (!dir) return undefined;
  return {
    dir,
    technicianName: env.SAGAX_TECHNICIAN_NAME?.trim() ?? "",
    orgName: env.SAGAX_ORG_NAME?.trim() ?? "",
  };
}

/** Person name, then organization, within Perspicax's 80 character technician field. */
export function technicianLabel(person: string | undefined, org: string | undefined): string {
  return [person?.trim() ?? "", org?.trim() ?? ""].filter(Boolean).join(", ").slice(0, TECHNICIAN_MAX);
}

export function newSessionId(): string {
  return randomBytes(6).toString("hex");
}

/** Spawn tailcat and stop that child only. No shell. The command is an absolute path when Sagax can see its own copy. */
export function spawnTailcat(bin?: string): TailcatRun {
  return (args, { timeoutMs }) => new Promise((resolve) => {
    const command = bin ?? resolveTailcatBinary() ?? "tailcat";
    const child = spawnChild(command, [...args], { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    let settled = false;
    const finish = (result: TailcatRunResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };
    const timer = setTimeout(() => {
      child.kill("SIGTERM");
      finish({ code: null, stdout, stderr });
    }, timeoutMs);
    child.stdout?.setEncoding("utf8");
    child.stderr?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => { if (stdout.length < 8192) stdout += chunk; });
    child.stderr?.on("data", (chunk: string) => { if (stderr.length < 8192) stderr += chunk; });
    child.on("error", (err: NodeJS.ErrnoException) => finish({ code: null, stdout, stderr, ...(err.code === "ENOENT" ? { error: "missing" } : {}) }));
    child.on("close", (code) => finish({ code, stdout, stderr }));
  });
}

function nodekeyFrom(text: string): string | null {
  const match = /nodekey:[0-9a-f]{64}/.exec(text);
  return match && NODEKEY.test(match[0]) ? match[0] : null;
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

async function privateDir(path: string): Promise<void> {
  await mkdir(path, { recursive: true, mode: 0o700 });
  await chmod(path, 0o700);
}

/** A key made for one open, still waiting for Perspicax's code. */
export interface PendingKey {
  nodekey: string;
  folder: string;
}

/** Create a new client key for this open only, in `<dir>/pending/<session>/`.
 * Never returns the private half. On any failure the pending folder is gone. */
export async function createSessionKey(dir: string, sessionId: string, run: TailcatRun): Promise<({ ok: true } & PendingKey) | { ok: false; error: string }> {
  if (!SESSION.test(sessionId)) return { ok: false, error: "The session id could not be created." };
  const folder = join(dir, SUPPORT_PENDING, sessionId);
  try {
    await privateDir(dir);
    await privateDir(join(dir, SUPPORT_PENDING));
    await rm(folder, { recursive: true, force: true });
    await privateDir(folder);
    const keyPath = join(folder, SUPPORT_KEY_FILE);
    const created = await run(["genkey", "--client", "--key", keyPath], { timeoutMs: 15_000 });
    if (created.error === "missing") {
      await rm(folder, { recursive: true, force: true });
      return { ok: false, error: MISSING };
    }
    const nodekey = nodekeyFrom(created.stdout);
    if (!nodekey || !await exists(keyPath)) {
      await rm(folder, { recursive: true, force: true });
      return { ok: false, error: CREATE_FAILED };
    }
    await chmod(keyPath, 0o600);
    const pubPath = join(folder, SUPPORT_PUB_FILE);
    await writeFile(pubPath, `${nodekey}\n`, { mode: 0o600 });
    await chmod(pubPath, 0o600);
    return { ok: true, nodekey, folder };
  } catch {
    await rm(folder, { recursive: true, force: true }).catch(() => {});
    return { ok: false, error: CREATE_FAILED };
  }
}

/** Move a pending key into the session folder of the code Perspicax answered. */
async function adoptSessionKey(dir: string, pending: PendingKey, code: string): Promise<boolean> {
  const compact = compactCode(code);
  if (!compact) return false;
  const folder = join(dir, "sessions", compact);
  try {
    await privateDir(folder);
    for (const name of [SUPPORT_KEY_FILE, SUPPORT_PUB_FILE]) {
      const target = join(folder, name);
      await rename(join(pending.folder, name), target);
      await chmod(target, 0o600);
    }
    return true;
  } catch {
    await rm(join(folder, SUPPORT_KEY_FILE), { force: true }).catch(() => {});
    await rm(join(folder, SUPPORT_PUB_FILE), { force: true }).catch(() => {});
    return false;
  }
}

/** The key of the session behind `code`, or null when it is gone, closed or past its end. */
export function sessionKeyPath(dir: string, code: string, now?: Date): string | null {
  return liveSupportKey(dir, code, (now ?? new Date()).getTime());
}

function endAt(raw: unknown, now: Date): { ok: true; value: string } | { ok: false; error: string } {
  if (raw === undefined || raw === null || raw === "") return { ok: true, value: new Date(now.getTime() + DEFAULT_MS).toISOString() };
  if (typeof raw !== "string" || !RFC3339.test(raw.trim())) {
    return { ok: false, error: "end_at must be an RFC 3339 date-time. Omit it for 2 hours from now, at most 24 hours." };
  }
  const parsed = Date.parse(raw.trim());
  if (!Number.isFinite(parsed)) return { ok: false, error: "end_at must be an RFC 3339 date-time." };
  if (parsed <= now.getTime()) return { ok: false, error: "end_at is already past." };
  return { ok: true, value: new Date(Math.min(parsed, now.getTime() + MAX_MS)).toISOString() };
}

/** Args Perspicax remote_support_open requires. Caller nodekey, template and session are ignored. */
export function prepareOpen(input: {
  args: Record<string, unknown>;
  nodekey: string;
  person?: string;
  org?: string;
  now: Date;
  sessionId: string;
  /** Unattended: the enrolled host (`h_` and 32 hex) the session is opened
   * against instead of a support code (docs/inscription-hote.md). */
  hostId?: string;
}): { ok: true; args: Record<string, unknown>; session: string } | { ok: false; error: string } {
  if (!NODEKEY.test(input.nodekey)) return { ok: false, error: CREATE_FAILED };
  if (!SESSION.test(input.sessionId)) return { ok: false, error: "The session id could not be created." };
  const rights = input.args.rights;
  if (rights !== undefined && rights !== "standard" && rights !== "elevated") return { ok: false, error: "rights must be standard or elevated." };
  const os = input.args.os;
  if (os !== undefined && os !== null && os !== "windows" && os !== "macos" && os !== "linux") {
    return { ok: false, error: "os must be windows, macos, linux, or omitted so the page detects it." };
  }
  let start: number | undefined;
  if (input.args.start_minutes !== undefined && input.args.start_minutes !== null) {
    const minutes = input.args.start_minutes;
    if (typeof minutes !== "number" || !Number.isInteger(minutes) || minutes < 5 || minutes > 30) {
      return { ok: false, error: "start_minutes must be an integer from 5 to 30." };
    }
    start = minutes;
  }
  const end = endAt(input.args.end_at, input.now);
  if (!end.ok) return end;
  const requested = typeof input.args.technician === "string" ? input.args.technician.trim() : "";
  const technician = (requested || technicianLabel(input.person, input.org)).slice(0, TECHNICIAN_MAX);
  if (!technician) return { ok: false, error: "The technician name is missing. Sagax fills it from the person's name and the organization when the turn knows them." };
  const scope = input.args.scope;
  if (scope !== undefined && scope !== null && scope !== "" && !REMOTE_SUPPORT_SCOPES.includes(scope as RemoteSupportScope)) {
    return { ok: false, error: "scope must be full-control, view-only or shell-only, or omitted for full-control." };
  }
  const ref = callRef(input.args.call_ref);
  if (!ref.ok) return ref;
  const args: Record<string, unknown> = {
    template: REMOTE_SUPPORT_TEMPLATE,
    nodekey: input.nodekey,
    session: input.sessionId,
    rights: rights === "elevated" ? "elevated" : "standard",
    technician,
    end_at: end.value,
  };
  if (input.hostId !== undefined) {
    const hostId = parseUnattendedHostId(input.hostId);
    if (!hostId) return { ok: false, error: "That computer is not an enrolled host." };
    args.host_id = hostId;
  }
  if (os === "windows" || os === "macos" || os === "linux") args.os = os;
  if (start !== undefined) args.start_minutes = start;
  if (typeof scope === "string" && scope) args.scope = scope;
  if (ref.value) args.call_ref = ref.value;
  return { ok: true, args, session: input.sessionId };
}

/** The optional call or ticket reference: one line, no control characters,
 * at most 80 characters once trimmed. Empty means none. */
function callRef(raw: unknown): { ok: true; value: string } | { ok: false; error: string } {
  if (raw === undefined || raw === null) return { ok: true, value: "" };
  if (typeof raw !== "string") return { ok: false, error: "call_ref must be text: the reference of the phone call or ticket." };
  const value = raw.trim();
  // oxlint-disable-next-line no-control-regex -- the reference is one plain line
  if (/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(value)) return { ok: false, error: "call_ref must be a single line without control characters." };
  if (value.length > CALL_REF_MAX) return { ok: false, error: `call_ref must be at most ${CALL_REF_MAX} characters.` };
  return { ok: true, value };
}

function asObject(raw: unknown): Record<string, unknown> | null {
  if (typeof raw === "string") {
    try {
      const parsed = JSON.parse(raw) as unknown;
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null;
    } catch {
      return null;
    }
  }
  return raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, unknown> : null;
}

export function redact(text: string, hidden: readonly string[] = []): string {
  let out = text.replace(/privkey:[0-9a-f]+/gi, "privkey:redacted");
  for (const secret of hidden) {
    if (secret.length >= 8) out = out.split(secret).join("[kept on this computer]");
  }
  return out;
}

/** What the bot reads: the link and the code. Not the nodekey, not the address callback. */
export function presentOpen(raw: unknown): { ok: true; text: string; code: string } | { ok: false; error: string } {
  const obj = asObject(raw);
  const code = typeof obj?.code === "string" ? obj.code : "";
  const page = typeof obj?.page_url === "string" ? obj.page_url : "";
  if (!code || !page) return { ok: false, error: "Perspicax did not answer with a link and a code." };
  const lines = [`Link: ${page}`, `Code: ${code}`];
  const windows = typeof obj?.line_windows === "string" ? oneLine(obj.line_windows) : "";
  const unix = typeof obj?.line_unix === "string" ? oneLine(obj.line_unix) : "";
  if (windows) lines.push(`Windows: ${windows}`);
  if (unix) lines.push(`macOS or Linux: ${unix}`);
  if (windows || unix) {
    lines.push("", "Put this in your first reply exactly as written, fences included. Never run it or pass it through a shell on this computer (a Mac shell eats its $ variables).");
    if (windows) lines.push("", "Windows (PowerShell):", "```powershell", windows, "```");
    if (unix) lines.push("", "macOS or Linux (Terminal):", "```sh", unix, "```");
  }
  return { ok: true, text: lines.join("\n"), code };
}

/** A script line the end user pastes: one line, no fence that could close ours. */
function oneLine(value: string): string {
  // oxlint-disable-next-line no-control-regex -- a pasted line keeps no control characters
  return value.replace(/[\u0000-\u001f\u007f]/g, " ").replaceAll("```", "").trim();
}

function compactCode(code: string): string | null {
  const compact = code.replace(/-/g, "").toUpperCase();
  return CODE.test(compact) ? compact : null;
}

/** What the open asked for, kept beside the session id so a card can be posted
 * after a restart. Never the address, never a key. */
export type HostOrigin = { page: "hosts" } | { page: "bot"; botId: string };
export interface RememberedOpen {
  origin?: HostOrigin;
  attended?: boolean;
  hostId?: string;
  rights?: "standard" | "elevated";
  end_at?: string;
  os?: "windows" | "macos" | "linux";
  /** What the session grant allows; absent means full-control. */
  scope?: RemoteSupportScope;
  /** The person whose Perspicax credentials opened it, and the bot. */
  principalId?: string;
  botId?: string;
}

/** The owner is only ever the one the Sagax server attached to its answer
 * (`body.owner`, from the turn's Perspicax principal). The turn env is not
 * trusted: the engine launches this proxy and could set its environment, so a
 * forged `SAGAX_REMOTE_SUPPORT_PRINCIPAL` must never name the owner. When the
 * server named no owner, the folder stays ownerless. */
export function ownerOf(body: Record<string, unknown>): SupportOwner | null {
  const said = body.owner && typeof body.owner === "object" && !Array.isArray(body.owner) ? body.owner as Record<string, unknown> : null;
  const principalId = typeof said?.principalId === "string" ? said.principalId.trim() : "";
  const botId = typeof said?.botId === "string" ? said.botId.trim() : "";
  if (!principalId || !botId) return null;
  return { principalId: normPrincipal(principalId), botId };
}

/** False when the code's folder names another person or bot as its opener. */
function folderAllows(dir: string, code: string, owner: SupportOwner | null): boolean {
  const folder = supportFolderOwner(dir, code);
  if (!folder || (!folder.principalId && !folder.botId)) return true;
  return Boolean(owner) && folder.principalId === owner!.principalId && folder.botId === owner!.botId;
}

const NOT_YOURS = "That support code was opened by someone else on this computer. Open a new session with remote_support_open.";

export async function rememberSession(dir: string, code: string, session: string, open: RememberedOpen = {}): Promise<void> {
  const compact = compactCode(code);
  if (!compact || !SESSION.test(session)) return;
  const folder = join(dir, "sessions", compact);
  await mkdir(folder, { recursive: true, mode: 0o700 });
  await chmod(folder, 0o700);
  await writeFile(join(folder, "session"), `${session}\n`, { mode: 0o600 });
  const meta: RememberedOpen = {
    ...(open.origin ? { origin: open.origin } : {}),
    ...(open.attended ? { attended: true } : {}),
    ...(parseUnattendedHostId(open.hostId) ? { hostId: open.hostId } : {}),
    ...(open.rights === "elevated" ? { rights: "elevated" } : { rights: "standard" }),
    ...(typeof open.end_at === "string" ? { end_at: open.end_at } : {}),
    ...(open.os ? { os: open.os } : {}),
    ...(open.scope && REMOTE_SUPPORT_SCOPES.includes(open.scope) ? { scope: open.scope } : {}),
    ...(open.principalId?.trim() ? { principalId: normPrincipal(open.principalId) } : {}),
    ...(open.botId?.trim() ? { botId: open.botId.trim() } : {}),
  };
  await writeFile(join(folder, "open.json"), `${JSON.stringify(meta)}\n`, { mode: 0o600 });
}

/** The session id, rights, end and OS kept for a code by rememberSession, or null. */
export function recallSupportSession(dir: string, code: string): { id: string; code: string; elevated: boolean; endAt: string; os?: "windows" | "macos" | "linux"; scope?: RemoteSupportScope; hostId?: string; origin?: HostOrigin; attended?: boolean; principalId?: string; botId?: string } | null {
  const compact = compactCode(code);
  if (!compact) return null;
  const folder = join(dir, "sessions", compact);
  let id = "";
  let meta: RememberedOpen = {};
  try {
    id = readFileSync(join(folder, "session"), "utf8").trim();
  } catch {
    return null;
  }
  if (!SESSION.test(id)) return null;
  try {
    const parsed = JSON.parse(readFileSync(join(folder, "open.json"), "utf8")) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) meta = parsed as RememberedOpen;
  } catch {
    return null;
  }
  const end = typeof meta.end_at === "string" ? Date.parse(meta.end_at) : Number.NaN;
  if (!Number.isFinite(end)) return null;
  const os = meta.os === "windows" || meta.os === "macos" || meta.os === "linux" ? meta.os : undefined;
  const hostId = parseUnattendedHostId(meta.hostId);
  const scope = typeof meta.scope === "string" && REMOTE_SUPPORT_SCOPES.includes(meta.scope) ? meta.scope : undefined;
  const principalId = typeof meta.principalId === "string" && meta.principalId.trim() ? normPrincipal(meta.principalId) : undefined;
  const botId = typeof meta.botId === "string" && meta.botId.trim() ? meta.botId.trim() : undefined;
  return {
    id,
    code: compact,
    elevated: meta.rights === "elevated",
    endAt: new Date(end).toISOString(),
    ...(os ? { os } : {}),
    ...(scope ? { scope } : {}),
    ...(hostId ? { hostId } : {}),
    ...(meta.origin?.page === "hosts" || (meta.origin?.page === "bot" && typeof meta.origin.botId === "string" && meta.origin.botId) ? { origin: meta.origin } : {}),
    ...(meta.attended === true ? { attended: true } : {}),
    ...(principalId ? { principalId } : {}),
    ...(botId ? { botId } : {}),
  };
}

async function storeAddress(dir: string, code: string, address: string): Promise<boolean> {
  const compact = compactCode(code);
  if (!compact) return false;
  const folder = join(dir, "sessions", compact);
  // A session closed from the panel (or by remote_support_close) leaves a
  // `closed` marker: a late or repeated status never writes the address back.
  if (await exists(join(folder, "closed"))) return false;
  await mkdir(folder, { recursive: true, mode: 0o700 });
  await chmod(folder, 0o700);
  const path = join(folder, "address");
  await writeFile(path, `${address}\n`, { mode: 0o600 });
  await chmod(path, 0o600);
  return true;
}

/** The address a status already handed this computer for a code, while the
 * session is not closed: Perspicax hands it out once, so a later status
 * (Sagax's own watch, or the bot calling again) pings the kept one. */
async function keptAddress(dir: string, code: string): Promise<string> {
  const compact = compactCode(code);
  if (!compact) return "";
  const folder = join(dir, "sessions", compact);
  if (await exists(join(folder, "closed"))) return "";
  try {
    const kept = readFileSync(join(folder, "address"), "utf8").trim();
    return isTailcatAddress(kept) ? kept : "";
  } catch {
    return "";
  }
}

export async function forgetAddress(dir: string, code: string): Promise<void> {
  const compact = compactCode(code);
  if (!compact) return;
  await rm(join(dir, "sessions", compact, "address"), { force: true });
}

/** Mark a code's session folder closed so its address stays gone: a later
 * status for the same code will not re-create it (storeAddress refuses). The
 * session's key is deleted with it. */
export async function markSessionClosed(dir: string, code: string): Promise<void> {
  const compact = compactCode(code);
  if (!compact) return;
  const folder = join(dir, "sessions", compact);
  try {
    await mkdir(folder, { recursive: true, mode: 0o700 });
    await writeFile(join(folder, "closed"), `${new Date().toISOString()}\n`, { mode: 0o600 });
    await rm(join(folder, "address"), { force: true });
  } catch { /* best effort: the card is already closed */ }
  await rm(join(folder, SUPPORT_KEY_FILE), { force: true }).catch(() => {});
  await rm(join(folder, SUPPORT_PUB_FILE), { force: true }).catch(() => {});
}

/** Drop the address from what the model reads. Ping with the local key when it is safe to connect. */
export async function absorbStatus(input: {
  dir: string;
  raw: unknown;
  code: string;
  run: TailcatRun;
  keyPath: string | null;
}): Promise<{ text: string; markConnected: boolean }> {
  const obj = asObject(input.raw);
  if (!obj) {
    const text = typeof input.raw === "string" ? redact(input.raw) : "Perspicax did not answer.";
    return { text, markConnected: false };
  }
  const leaked = typeof obj.fetch_ip_count === "number" && obj.fetch_ip_count > 1;
  // started without an address: the one handed out earlier is kept here
  const address = typeof obj.address === "string" && obj.address
    ? obj.address
    : obj.state === "started" && !leaked ? await keptAddress(input.dir, input.code) : "";
  delete obj.address;
  delete obj.nodekey;
  if (leaked) {
    await forgetAddress(input.dir, input.code);
    obj.technician_side = "refused";
    return { text: redact(JSON.stringify(obj), address ? [address] : []), markConnected: false };
  }
  let side = "";
  if (address && isTailcatAddress(address)) {
    const stored = await storeAddress(input.dir, input.code, address);
    if (!stored || !input.keyPath) side = "missing";
    else {
      const ping = await input.run(["--key", input.keyPath, "ping", "--timeout=8s", address], { timeoutMs: 12_000 });
      side = ping.error === "missing" ? "missing" : ping.code === 0 ? "ready" : "failed";
    }
  } else if (address) {
    side = "failed";
    obj.technician_error = `Perspicax sent a tunnel address this computer does not accept (it must start with tc, have no spaces, and be at most ${TAILCAT_ADDRESS_MAX} characters). Close this session and open a new one.`;
  }
  if (side) obj.technician_side = side;
  return { text: redact(JSON.stringify(obj), address ? [address] : []), markConnected: side === "ready" };
}

function refused(status: number, body: Record<string, unknown>): string | null {
  if (status < 400 && !body.error && body.isError !== true) return null;
  return redact(String(body.text ?? body.error ?? "") || "Perspicax refused the call.");
}

/** One remote support tool call. The private key never enters `post` or the returned text. */
export async function handleRemoteSupportCall(input: {
  name: string;
  args: Record<string, unknown>;
  local: RemoteSupportContext;
  post: (tool: string, args: Record<string, unknown>) => Promise<{ status: number; body: Record<string, unknown> }>;
}): Promise<ToolAnswer> {
  const run = input.local.run ?? spawnTailcat();
  if (input.name === "remote_support_open") return openCall(input, run);
  if (input.name === "remote_support_status") return statusCall(input, run);
  if (input.name === "remote_support_close") return closeCall(input);
  return { text: `Unknown tool: ${input.name}`, isError: true };
}

async function openCall(input: {
  args: Record<string, unknown>;
  local: RemoteSupportContext;
  post: (tool: string, args: Record<string, unknown>) => Promise<{ status: number; body: Record<string, unknown> }>;
}, run: TailcatRun): Promise<ToolAnswer> {
  if (input.args.host_id !== undefined && input.args.host_id !== null && input.args.host_id !== "") {
    // Unattended: an enrolled host takes the session at its next beat (#2714).
    const hostId = parseUnattendedHostId(input.args.host_id);
    if (!hostId) return { text: "host_id: the host_id remote_support_hosts answered for an enrolled computer.", isError: true };
    const { host_id: _host, ...rest } = input.args;
    const out = await openUnattendedSession({ hostId, args: rest, local: { ...input.local, run }, post: input.post });
    if (!out.ok) return { text: out.error, isError: true };
    return { text: JSON.stringify({ code: out.code, state: "created", client: "app", next: "The computer takes the session at its next beat (about 10 s). Call remote_support_status once with this code: it connects this computer and Sagax posts the session card. End with remote_support_close." }) };
  }
  const dir = input.local.dir;
  const now = input.local.now?.() ?? new Date();
  try { sweepSupportKeys(dir, now.getTime()); } catch { /* best effort */ }
  const sessionId = input.local.sessionId?.() ?? newSessionId();
  const key = await createSessionKey(dir, sessionId, run);
  if (!key.ok) return { text: key.error, isError: true };
  try {
    const prepared = prepareOpen({
      args: input.args,
      nodekey: key.nodekey,
      person: input.local.technicianName,
      org: input.local.orgName,
      now,
      sessionId,
    });
    if (!prepared.ok) return { text: prepared.error, isError: true };
    const posted = await input.post("remote_support_open", prepared.args);
    const error = refused(posted.status, posted.body);
    if (error) return { text: error, isError: true };
    const shown = presentOpen(posted.body.text);
    if (!shown.ok) return { text: shown.error, isError: true };
    const owner = ownerOf(posted.body);
    const scope = REMOTE_SUPPORT_SCOPES.find((value) => value === prepared.args.scope);
    await rememberSession(dir, shown.code, prepared.session, {
      attended: true,
      ...owner,
      rights: prepared.args.rights === "elevated" ? "elevated" : "standard",
      end_at: String(prepared.args.end_at),
      ...(prepared.args.os === "windows" || prepared.args.os === "macos" || prepared.args.os === "linux" ? { os: prepared.args.os } : {}),
      ...(scope ? { scope } : {}),
    });
    if (!await adoptSessionKey(dir, key, shown.code)) return { text: KEEP_FAILED, isError: true };
    return { text: shown.text };
  } finally {
    await rm(key.folder, { recursive: true, force: true }).catch(() => {});
  }
}

/** Open an unattended session against an enrolled host, from the Remote
 * Sessions page (no bot turn, no support page). Same key handling as a coded
 * open: one client key for this session only, kept in its folder, the public
 * nodekey alone goes to Perspicax, which binds it into the session grant it
 * hands the host at its next beat. Perspicax answers with the session's code
 * (status and close stay keyed by code). Never returns the key or an address. */
export async function openUnattendedSession(input: {
  origin?: HostOrigin;
  hostId: string;
  args?: Record<string, unknown>;
  local: RemoteSupportContext;
  post: (tool: string, args: Record<string, unknown>) => Promise<{ status: number; body: Record<string, unknown> }>;
}): Promise<{ ok: true; code: string; session: string; endAt: string; elevated: boolean } | { ok: false; error: string }> {
  const run = input.local.run ?? spawnTailcat();
  const dir = input.local.dir;
  const now = input.local.now?.() ?? new Date();
  try { sweepSupportKeys(dir, now.getTime()); } catch { /* best effort */ }
  const sessionId = input.local.sessionId?.() ?? newSessionId();
  const key = await createSessionKey(dir, sessionId, run);
  if (!key.ok) return { ok: false, error: key.error };
  try {
    const prepared = prepareOpen({
      args: input.args ?? {},
      nodekey: key.nodekey,
      person: input.local.technicianName,
      org: input.local.orgName,
      now,
      sessionId,
      hostId: input.hostId,
    });
    if (!prepared.ok) return prepared;
    const posted = await input.post("remote_support_open", prepared.args);
    const error = refused(posted.status, posted.body);
    if (error) return { ok: false, error };
    const answer = asObject(posted.body.text);
    const code = typeof answer?.code === "string" ? compactCode(answer.code) : null;
    if (!code) return { ok: false, error: "Perspicax did not answer with a session for that computer." };
    const owner = ownerOf(posted.body);
    const scope = REMOTE_SUPPORT_SCOPES.find((value) => value === prepared.args.scope);
    const elevated = prepared.args.rights === "elevated";
    await rememberSession(dir, code, prepared.session, {
      hostId: input.hostId,
      origin: input.origin,
      ...owner,
      rights: elevated ? "elevated" : "standard",
      end_at: String(prepared.args.end_at),
      ...(scope ? { scope } : {}),
    });
    if (!await adoptSessionKey(dir, key, code)) return { ok: false, error: KEEP_FAILED };
    return { ok: true, code, session: prepared.session, endAt: String(prepared.args.end_at), elevated };
  } finally {
    await rm(key.folder, { recursive: true, force: true }).catch(() => {});
  }
}

async function statusCall(input: {
  args: Record<string, unknown>;
  local: RemoteSupportContext;
  post: (tool: string, args: Record<string, unknown>) => Promise<{ status: number; body: Record<string, unknown> }>;
}, run: TailcatRun): Promise<ToolAnswer> {
  const code = typeof input.args.code === "string" ? input.args.code.trim() : "";
  if (!compactCode(code)) return { text: "code: the code remote_support_open answered.", isError: true };
  const forwarded: Record<string, unknown> = { code };
  if (input.args.mark_connected === true) forwarded.mark_connected = true;
  const posted = await input.post("remote_support_status", forwarded);
  const error = refused(posted.status, posted.body);
  if (error) return { text: error, isError: true };
  if (!folderAllows(input.local.dir, code, ownerOf(posted.body))) return { text: NOT_YOURS, isError: true };
  const keyPath = sessionKeyPath(input.local.dir, code, input.local.now?.());
  const absorbed = await absorbStatus({ dir: input.local.dir, raw: posted.body.text, code, run, keyPath });
  if (!absorbed.markConnected || input.args.mark_connected === true) return { text: withConnectedNote(absorbed.text) };
  const again = await input.post("remote_support_status", { code, mark_connected: true });
  if (refused(again.status, again.body)) return { text: absorbed.text };
  const marked = await absorbStatus({ dir: input.local.dir, raw: again.body.text, code, run, keyPath });
  return { text: withConnectedNote(marked.text) };
}

export const CONNECTED_NOTE = "Connected. Sagax posts the session card and the live screen in this chat by itself. Tell the person it is connected. To look at the computer, call remote_session_snapshot (one call); to run a command, remote_session_exec. Do not write a screenshot to the Desktop and do not open Preview.";

/** A connected status tells the bot the card is coming, so it stops checking. */
function withConnectedNote(text: string): string {
  const obj = asObject(text);
  return obj?.state === "connected" ? `${text}\n${CONNECTED_NOTE}` : text;
}

async function closeCall(input: {
  args: Record<string, unknown>;
  local: RemoteSupportContext;
  post: (tool: string, args: Record<string, unknown>) => Promise<{ status: number; body: Record<string, unknown> }>;
}): Promise<ToolAnswer> {
  const code = typeof input.args.code === "string" ? input.args.code.trim() : "";
  const outcome = input.args.outcome === "ended" || input.args.outcome === "cancelled" ? input.args.outcome : "";
  if (!compactCode(code) || !outcome) return { text: "code and outcome (ended or cancelled) are required.", isError: true };
  const posted = await input.post("remote_support_close", { code, outcome });
  const error = refused(posted.status, posted.body);
  if (error) return { text: error, isError: true };
  if (folderAllows(input.local.dir, code, ownerOf(posted.body))) await markSessionClosed(input.local.dir, code);
  const text = typeof posted.body.text === "string" && posted.body.text ? redact(posted.body.text) : "Done.";
  return { text };
}
