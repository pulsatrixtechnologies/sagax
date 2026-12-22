// The product's sleep edge writes the handoff the return reads. Work is the
// desktop jobs still open for a turn: the bridge already holds them, so a
// sleeping disk is not read. On the next connection of that same person,
// each file is copied back to the folder the job was using. A name that is
// already there keeps both: the existing file stays, and the returned one
// lands beside it under the next free sibling name. Nothing is posted in
// the thread from here.
import { createHash } from "node:crypto";
import { readFileSync, rmSync } from "node:fs";
import { basename, dirname, join } from "node:path";

import { writeFileAtomic } from "../atomic.ts";
import {
  handoffOnLidChange,
  listPendingLidHandoffs,
  readLidHandoff,
  type DeviceWork,
  type LidFilePlace,
  type LidJob,
} from "../lid-handoff.ts";
import type { DesktopBridgeOperation } from "./desktop-bridge-operation.ts";

const ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/;
const SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._ -]{0,120}$/;
const MORE = /\n\[\d+ more bytes; read again with offset (\d+)\]$/;
const RETURN_FILE = "return.json";

export type SleepJob = {
  id: string;
  operation: DesktopBridgeOperation;
  threadId?: string;
  botId?: string;
};

type HeldFile = { path: string; text: string; root?: string };
type HeldTurn = { threadId: string; botId: string; folder?: string; files: Map<string, HeldFile>; jobs: LidJob[] };

/** Publish one bundle per turn that has open work. A turn that cannot be
 * named is skipped; the others still publish. */
export function captureSleepWork(input: {
  handoffRoot: string;
  person: string;
  computerId: string;
  jobs: readonly SleepJob[];
  now?: () => Date;
}): void {
  if (!ID.test(input.person) || !ID.test(input.computerId)) return;
  const turns = new Map<string, HeldTurn>();
  for (const job of input.jobs) {
    const threadId = job.threadId;
    const botId = job.botId;
    if (!threadId || !botId || !ID.test(threadId) || !ID.test(botId)) continue;
    const turn: HeldTurn = turns.get(threadId) ?? { threadId, botId, files: new Map(), jobs: [] };
    if (turn.botId !== botId) continue;
    const noted = noteJob(job);
    if (noted.job) turn.jobs.push(noted.job);
    if (noted.file && !turn.files.has(noted.file.path)) turn.files.set(noted.file.path, noted.file);
    if (!turn.folder && noted.folder) turn.folder = noted.folder;
    turns.set(threadId, turn);
  }
  const now = input.now ?? (() => new Date());
  for (const turn of turns.values()) {
    if (turn.jobs.length === 0 && turn.files.size === 0) continue;
    const files = [...turn.files.values()];
    const places: LidFilePlace[] = [];
    for (const file of files) {
      if (file.root && file.root !== turn.folder) places.push({ path: file.path, root: file.root });
    }
    const work: DeviceWork = {
      turnId: turn.threadId,
      threadId: turn.threadId,
      partialResult: "",
      workspaceFiles: files.map((file) => ({ path: file.path, text: file.text })),
      jobQueue: turn.jobs,
    };
    handoffOnLidChange({
      previous: "open",
      sensor: { read: () => "closed" },
      computerId: input.computerId,
      work,
      handoffRoot: input.handoffRoot,
      now,
      person: input.person,
      botId: turn.botId,
      folder: turn.folder,
      places,
    });
  }
}

type Answer = { content?: Array<{ text?: unknown }>; isError?: unknown };
type Send = (operation: DesktopBridgeOperation, context: { botId: string; threadId: string }) => Promise<unknown>;

/** Copy this person's bundles for this computer back to the folders they
 * name. Another person's bundle is left where it is. A file with no folder
 * stays on the server. The bundle directory is removed only when every file
 * has been read back unchanged. */
export async function returnSleepWork(input: {
  handoffRoot: string;
  person: string;
  computerId: string;
  send: Send;
}): Promise<void> {
  for (const directory of listPendingLidHandoffs(input.handoffRoot)) {
    if (basename(dirname(directory)) !== input.computerId) continue;
    try {
      await returnOne(directory, input.person, input.send);
    } catch {
      // One bundle never stops the next computer's other turns.
    }
  }
}

async function returnOne(directory: string, person: string, send: Send): Promise<void> {
  const read = readLidHandoff(directory);
  if (!read?.bundle.person || read.bundle.person !== person || !read.bundle.botId) return;
  const folder = read.bundle.folder;
  const places = new Map((read.bundle.places ?? []).map((place) => [place.path, place.root]));
  const progress = loadProgress(directory);
  const done = new Set(progress.returned);
  const context = { botId: read.bundle.botId, threadId: read.bundle.threadId };
  let pending = false;
  for (const file of read.workspace) {
    if (done.has(file.path)) continue;
    const root = places.get(file.path) ?? folder;
    if (!root) { pending = true; continue; }
    const dest = await freePath(send, context, root, file.path);
    await send({ action: "write_file", path: dest, content: file.text }, context);
    const back = await readText(send, context, dest);
    if (back !== file.text || sha256(back) !== sha256(file.text)) throw new Error("the file read back does not match");
    progress.returned.push(file.path);
    saveProgress(directory, progress);
    done.add(file.path);
  }
  if (!pending && read.workspace.every((file) => done.has(file.path))) rmSync(directory, { recursive: true, force: true });
}

async function freePath(send: Send, context: { botId: string; threadId: string }, folder: string, rel: string): Promise<string> {
  let candidate = rel;
  for (let n = 2; ; n++) {
    const dest = joinPlace(folder, candidate);
    if (dest.length > 4096) throw new Error("no free name");
    const kind = await look(send, context, dest);
    if (kind === "absent") return dest;
    candidate = sibling(rel, n);
  }
}

async function look(send: Send, context: { botId: string; threadId: string }, path: string): Promise<"absent" | "present"> {
  const result = await send({ action: "read_file", path, max_bytes: 1_000_000 }, context);
  if (isError(result)) {
    if (/ENOENT|no such file/i.test(textOf(result))) return "absent";
    throw new Error(textOf(result) || "the file could not be read");
  }
  return "present";
}

async function readText(send: Send, context: { botId: string; threadId: string }, path: string): Promise<string> {
  let offset = 0;
  let out = "";
  for (;;) {
    const result = await send({ action: "read_file", path, max_bytes: 1_000_000, offset }, context);
    if (isError(result)) throw new Error(textOf(result) || "the file could not be read");
    const body = textOf(result);
    const more = MORE.exec(body);
    out += more ? body.slice(0, more.index) : body;
    if (!more) return out;
    const next = Number(more[1]);
    if (!Number.isFinite(next) || next <= offset) return out;
    offset = next;
  }
}

function noteJob(job: SleepJob): { job: LidJob | null; file: HeldFile | null; folder?: string } {
  const folder = cleanFolder(job.operation.cwd) ? job.operation.cwd : undefined;
  const noted = job.operation.action === "write_file" ? relativeFile(job.operation) : null;
  const summary = (job.operation.command || noted?.path || job.operation.path || job.operation.action)
    // oxlint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 200);
  const row = ID.test(job.id) && ID.test(job.operation.action) && summary
    ? { id: job.id, kind: job.operation.action, summary }
    : null;
  return { job: row, file: noted, folder: noted?.root ?? folder };
}

function relativeFile(operation: DesktopBridgeOperation): HeldFile | null {
  if (typeof operation.content !== "string" || operation.encoding === "base64" || operation.content.includes("\0")) return null;
  const raw = operation.path;
  if (!raw) return null;
  const root = cleanFolder(operation.cwd) ? operation.cwd : undefined;
  const direct = safeRel(raw);
  if (direct) return { path: direct, text: operation.content, ...(root ? { root } : {}) };
  if (root && (raw.startsWith(`${root}/`) || raw.startsWith(`${root}\\`))) {
    const rel = safeRel(raw.slice(root.length).replace(/^[/\\]/, ""));
    if (rel) return { path: rel, text: operation.content, root };
  }
  const slash = Math.max(raw.lastIndexOf("/"), raw.lastIndexOf("\\"));
  if (slash <= 0) return null;
  const name = safeRel(raw.slice(slash + 1));
  const dir = raw.slice(0, slash);
  if (!name || !cleanFolder(dir)) return null;
  return { path: name, text: operation.content, root: dir };
}

function safeRel(path: string): string | null {
  if (!path || path.includes("\0") || path.startsWith("/") || path.startsWith("\\") || /^[A-Za-z]:/.test(path)) return null;
  const parts = path.split(/[/\\]/).filter((part) => part.length > 0);
  if (parts.length === 0 || parts.some((part) => part === "." || part === ".." || !SEGMENT.test(part))) return null;
  return parts.join("/");
}

function cleanFolder(value: string | undefined): value is string {
  // oxlint-disable-next-line no-control-regex
  return typeof value === "string" && value.length > 0 && value.length <= 4096 && !/[\u0000-\u001f\u007f]/.test(value);
}

function joinPlace(folder: string, rel: string): string {
  const slash = folder.includes("\\") && !folder.includes("/") ? "\\" : "/";
  const rest = rel.split("/").join(slash);
  return folder.endsWith("/") || folder.endsWith("\\") ? folder + rest : folder + slash + rest;
}

function sibling(rel: string, n: number): string {
  const slash = rel.lastIndexOf("/");
  const dir = slash >= 0 ? rel.slice(0, slash + 1) : "";
  const base = slash >= 0 ? rel.slice(slash + 1) : rel;
  const dot = base.lastIndexOf(".");
  const named = dot > 0 ? `${base.slice(0, dot)}-${n}${base.slice(dot)}` : `${base}-${n}`;
  return dir + named;
}

function textOf(result: unknown): string {
  return String((result as Answer | null)?.content?.[0]?.text ?? "");
}

function isError(result: unknown): boolean {
  return (result as Answer | null)?.isError === true;
}

function sha256(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

function loadProgress(directory: string): { returned: string[] } {
  try {
    const raw = JSON.parse(readFileSync(join(directory, RETURN_FILE), "utf8")) as { returned?: unknown };
    const returned = Array.isArray(raw.returned) ? raw.returned.filter((path): path is string => typeof path === "string") : [];
    return { returned };
  } catch {
    return { returned: [] };
  }
}

function saveProgress(directory: string, progress: { returned: string[] }): void {
  writeFileAtomic(join(directory, RETURN_FILE), `${JSON.stringify(progress)}\n`, { mode: 0o600 });
}
