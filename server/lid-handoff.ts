// When a device lid closes, the in-flight work is written where the
// always-on place can read it: workspace files, the partial result, a
// snapshot of the job queue, and a resume marker.
//
// Layout, under lidHandoffRoot(dataDir):
//   <computerId>/<turnId>/bundle.json
//   <computerId>/<turnId>/resume.json
//   <computerId>/<turnId>/workspace/<relative path>
//
// resume.json is the marker. The directory is renamed into place only
// after every file is written, so a reader never sees a bundle without
// its marker. A later poll while the lid stays closed does not write
// again. Opening the lid leaves the directory where it is: taking the
// work back is a separate step. Sleep is not a lid close. The sensor
// reports the lid; this module does not ask the operating system.

import {
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";

import { writeFileAtomic } from "./atomic.ts";

export const LID_HANDOFF_VERSION = 1;
export const LID_HANDOFF_DIR_NAME = "lid-handoff";
export const LID_BUNDLE_FILE = "bundle.json";
export const LID_MARKER_FILE = "resume.json";

const ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/;
const SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._ -]{0,120}$/;

export type LidState = "open" | "closed" | "unknown";

export type LidHandoffCode =
  | "unsafe-id"
  | "unsafe-path"
  | "unsafe-job"
  | "duplicate-path"
  | "incomplete";

export class LidHandoffError extends Error {
  readonly code: LidHandoffCode;

  constructor(code: LidHandoffCode) {
    super(code);
    this.name = "LidHandoffError";
    this.code = code;
  }
}

export interface LidSensor {
  read(): LidState;
}

export interface WorkspaceFile {
  path: string;
  text: string;
}

export interface LidJob {
  id: string;
  kind: string;
  summary: string;
}

/** Work held on the device at the moment the lid closes. */
export interface DeviceWork {
  turnId: string;
  threadId: string;
  partialResult: string;
  workspaceFiles: readonly WorkspaceFile[];
  jobQueue: readonly LidJob[];
}

/** A device whose lid the test, or a later platform probe, can move. */
export interface SimulatedDevice {
  computerId: string;
  lid: "open" | "closed";
  work: DeviceWork | null;
}

export interface LidHandoffBundle {
  version: typeof LID_HANDOFF_VERSION;
  reason: "lid-close";
  computerId: string;
  turnId: string;
  threadId: string;
  writtenAt: string;
  partialResult: string;
  jobQueue: LidJob[];
  workspaceFiles: Array<{ path: string; bytes: number }>;
}

export interface LidResumeMarker {
  version: typeof LID_HANDOFF_VERSION;
  status: "pending";
  reason: "lid-close";
  computerId: string;
  turnId: string;
  threadId: string;
  writtenAt: string;
}

export interface LidCloseResult {
  lid: LidState;
  wrote: boolean;
  directory: string | null;
  bundlePath: string | null;
  markerPath: string | null;
}

export interface ReadLidHandoff {
  bundle: LidHandoffBundle;
  marker: LidResumeMarker;
  workspace: WorkspaceFile[];
}

export function lidHandoffRoot(dataDir: string): string {
  if (typeof dataDir !== "string" || dataDir.trim() === "" || dataDir.includes("\0")) {
    throw new LidHandoffError("unsafe-path");
  }
  return join(dataDir, LID_HANDOFF_DIR_NAME);
}

/** Read the simulated device's lid and, on a close, write its handoff. */
export function observeSimulatedDevice(
  device: SimulatedDevice,
  previous: LidState,
  handoffRoot: string,
  now?: () => Date,
): LidCloseResult {
  return handoffOnLidChange({
    previous,
    sensor: { read: () => device.lid },
    computerId: device.computerId,
    work: device.work,
    handoffRoot,
    now,
  });
}

/**
 * Write the handoff only on the transition into "closed", and only when
 * the device is holding work. A thrown LidHandoffError means nothing new
 * was published; the caller keeps the previous lid so a corrected close
 * can try again.
 */
export function handoffOnLidChange(input: {
  previous: LidState;
  sensor: LidSensor;
  computerId: string;
  work: DeviceWork | null;
  handoffRoot: string;
  now?: () => Date;
}): LidCloseResult {
  const lid = input.sensor.read();
  const closedNow = input.previous !== "closed" && lid === "closed";
  if (!closedNow || !input.work) {
    return { lid, wrote: false, directory: null, bundlePath: null, markerPath: null };
  }
  const written = writeLidHandoff({
    computerId: input.computerId,
    work: input.work,
    handoffRoot: input.handoffRoot,
    now: input.now ?? (() => new Date()),
  });
  return { lid, wrote: true, ...written };
}

export function writeLidHandoff(input: {
  computerId: string;
  work: DeviceWork;
  handoffRoot: string;
  now: () => Date;
}): { directory: string; bundlePath: string; markerPath: string } {
  const computerId = assertId(input.computerId);
  const turnId = assertId(input.work.turnId);
  const threadId = assertId(input.work.threadId);
  if (typeof input.work.partialResult !== "string" || input.work.partialResult.includes("\0")) {
    throw new LidHandoffError("unsafe-path");
  }
  if (typeof input.handoffRoot !== "string" || input.handoffRoot.trim() === "" || input.handoffRoot.includes("\0")) {
    throw new LidHandoffError("unsafe-path");
  }
  const files = snapshotFiles(input.work.workspaceFiles);
  const jobQueue = snapshotJobs(input.work.jobQueue);
  const writtenAt = input.now().toISOString();
  const bundle: LidHandoffBundle = {
    version: LID_HANDOFF_VERSION,
    reason: "lid-close",
    computerId,
    turnId,
    threadId,
    writtenAt,
    partialResult: input.work.partialResult,
    jobQueue,
    workspaceFiles: files.map((file) => ({
      path: file.path,
      bytes: Buffer.byteLength(file.text, "utf8"),
    })),
  };
  const marker: LidResumeMarker = {
    version: LID_HANDOFF_VERSION,
    status: "pending",
    reason: "lid-close",
    computerId,
    turnId,
    threadId,
    writtenAt,
  };
  const directory = join(input.handoffRoot, computerId, turnId);
  publish(directory, (dir) => {
    for (const file of files) {
      const target = workspaceTarget(dir, file.path);
      mkdirSync(dirname(target), { recursive: true });
      writeFileAtomic(target, file.text, { mode: 0o600 });
    }
    writeFileAtomic(join(dir, LID_BUNDLE_FILE), json(bundle), { mode: 0o600 });
    writeFileAtomic(join(dir, LID_MARKER_FILE), json(marker), { mode: 0o600 });
  });
  return {
    directory,
    bundlePath: join(directory, LID_BUNDLE_FILE),
    markerPath: join(directory, LID_MARKER_FILE),
  };
}

/** What the always-on place reads. Null when the marker or the bundle is absent. */
export function readLidHandoff(directory: string): ReadLidHandoff | null {
  const read = readLidHandoffBundle(directory);
  if (!read) return null;
  const workspace = read.bundle.workspaceFiles.map((file) => readWorkspaceFile(directory, file));
  return { ...read, workspace };
}

/** The bundle and its marker without the workspace files, for a reader that
 * takes the files one at a time. Null when either file is absent. */
export function readLidHandoffBundle(directory: string): { bundle: LidHandoffBundle; marker: LidResumeMarker } | null {
  const markerRaw = readJsonFile(join(directory, LID_MARKER_FILE));
  const bundleRaw = readJsonFile(join(directory, LID_BUNDLE_FILE));
  if (markerRaw === undefined || bundleRaw === undefined) return null;
  const marker = parseMarker(markerRaw);
  const bundle = parseBundle(bundleRaw);
  if (!marker || !bundle || !sameHandoff(marker, bundle)) throw new LidHandoffError("incomplete");
  return { bundle, marker };
}

/** The marker alone: whose thread a handoff belongs to, read before anything
 * heavier. Null when it is absent or not a marker. */
export function readLidHandoffMarker(directory: string): LidResumeMarker | null {
  try {
    const raw = readJsonFile(join(directory, LID_MARKER_FILE));
    return raw === undefined ? null : parseMarker(raw);
  } catch {
    return null;
  }
}

/** The handoff directories of one computer. Nothing is read inside them, and
 * no other computer's folder is opened. */
export function lidHandoffTurnDirs(handoffRoot: string, computerId: string): string[] {
  if (typeof computerId !== "string" || !ID.test(computerId)) return [];
  return namedDirs(join(handoffRoot, computerId));
}

/** Where one workspace file of a handoff sits on the server. */
export function lidWorkspaceTarget(turnDir: string, rel: string): string {
  return workspaceTarget(turnDir, rel);
}

/** Directories whose resume marker is pending, for the always-on place. */
export function listPendingLidHandoffs(handoffRoot: string): string[] {
  const found: string[] = [];
  for (const computer of namedDirs(handoffRoot)) {
    for (const turn of namedDirs(computer)) {
      try {
        const read = readLidHandoff(turn);
        if (read?.marker.status === "pending") found.push(turn);
      } catch {
        // One unreadable directory does not hide the rest of the inbox.
      }
    }
  }
  found.sort();
  return found;
}

function sameHandoff(marker: LidResumeMarker, bundle: LidHandoffBundle): boolean {
  return marker.writtenAt === bundle.writtenAt
    && marker.turnId === bundle.turnId
    && marker.threadId === bundle.threadId
    && marker.computerId === bundle.computerId;
}

function readWorkspaceFile(directory: string, file: { path: string; bytes: number }): WorkspaceFile {
  const target = workspaceTarget(directory, file.path);
  try {
    if (!lstatSync(target).isFile()) throw new LidHandoffError("incomplete");
    const text = readFileSync(target, "utf8");
    if (Buffer.byteLength(text, "utf8") !== file.bytes) throw new LidHandoffError("incomplete");
    return { path: file.path, text };
  } catch (error) {
    if (error instanceof LidHandoffError) throw error;
    throw new LidHandoffError("incomplete");
  }
}

function snapshotFiles(files: readonly WorkspaceFile[]): WorkspaceFile[] {
  const seen = new Set<string>();
  const out: WorkspaceFile[] = [];
  for (const file of files) {
    const path = workspaceSegments(file.path).join("/");
    if (typeof file.text !== "string" || file.text.includes("\0")) throw new LidHandoffError("unsafe-path");
    if (seen.has(path)) throw new LidHandoffError("duplicate-path");
    seen.add(path);
    out.push({ path, text: file.text });
  }
  return out;
}

function snapshotJobs(jobs: readonly LidJob[]): LidJob[] {
  return jobs.map((job) => {
    if (!job || typeof job.summary !== "string" || job.summary.includes("\0")) {
      throw new LidHandoffError("unsafe-job");
    }
    return {
      id: assertId(job.id, "unsafe-job"),
      kind: assertId(job.kind, "unsafe-job"),
      summary: job.summary,
    };
  });
}

function assertId(value: string, code: LidHandoffCode = "unsafe-id"): string {
  if (typeof value !== "string" || !ID.test(value)) throw new LidHandoffError(code);
  return value;
}

function workspaceSegments(rel: string): string[] {
  if (typeof rel !== "string" || rel === "" || rel.includes("\0")) throw new LidHandoffError("unsafe-path");
  if (rel.startsWith("/") || rel.startsWith("\\") || /^[A-Za-z]:/.test(rel)) {
    throw new LidHandoffError("unsafe-path");
  }
  const parts = rel.split(/[/\\]/).filter((part) => part.length > 0);
  if (parts.length === 0 || parts.some((part) => !SEGMENT.test(part))) {
    throw new LidHandoffError("unsafe-path");
  }
  return parts;
}

function workspaceTarget(turnDir: string, rel: string): string {
  const workspace = join(turnDir, "workspace");
  const target = join(workspace, ...workspaceSegments(rel));
  const prefix = `${workspace}/`;
  if (!target.startsWith(prefix)) throw new LidHandoffError("unsafe-path");
  return target;
}

function publish(finalDir: string, write: (dir: string) => void): void {
  const parent = dirname(finalDir);
  mkdirSync(parent, { recursive: true });
  const staging = join(parent, `.${basename(finalDir)}.incoming`);
  rmSync(staging, { recursive: true, force: true });
  mkdirSync(join(staging, "workspace"), { recursive: true });
  try {
    write(staging);
    swapPublished(finalDir, staging);
  } catch (error) {
    rmSync(staging, { recursive: true, force: true });
    throw error;
  }
}

function swapPublished(finalDir: string, staging: string): void {
  const backup = `${finalDir}.previous`;
  rmSync(backup, { recursive: true, force: true });
  try {
    if (lstatSync(finalDir).isDirectory()) renameSync(finalDir, backup);
  } catch (error) {
    const code = (error as { code?: string }).code;
    if (code !== "ENOENT") throw error;
  }
  try {
    renameSync(staging, finalDir);
  } catch (error) {
    restoreBackup(finalDir, backup);
    throw error;
  }
  rmSync(backup, { recursive: true, force: true });
}

function restoreBackup(finalDir: string, backup: string): void {
  try {
    if (lstatSync(finalDir).isDirectory()) return;
  } catch (error) {
    if ((error as { code?: string }).code !== "ENOENT") return;
  }
  try {
    if (lstatSync(backup).isDirectory()) renameSync(backup, finalDir);
  } catch {
    // The caller still reports the publish error.
  }
}

function namedDirs(dir: string): string[] {
  let names: string[];
  try {
    if (!lstatSync(dir).isDirectory()) return [];
    names = readdirSync(dir);
  } catch {
    return [];
  }
  const out: string[] = [];
  for (const name of names) {
    if (!ID.test(name)) continue;
    const path = join(dir, name);
    try {
      if (lstatSync(path).isDirectory()) out.push(path);
    } catch {
      // Gone between the listing and the stat: not a handoff.
    }
  }
  return out;
}

function readJsonFile(path: string): unknown | undefined {
  try {
    if (!lstatSync(path).isFile()) throw new LidHandoffError("unsafe-path");
    return JSON.parse(readFileSync(path, "utf8")) as unknown;
  } catch (error) {
    if (error instanceof LidHandoffError) throw error;
    if ((error as { code?: string }).code === "ENOENT") return undefined;
    throw new LidHandoffError("incomplete");
  }
}

function parseMarker(value: unknown): LidResumeMarker | null {
  const record = asRecord(value);
  if (!record || record.version !== LID_HANDOFF_VERSION || record.reason !== "lid-close" || record.status !== "pending") {
    return null;
  }
  const computerId = idField(record.computerId);
  const turnId = idField(record.turnId);
  const threadId = idField(record.threadId);
  if (!computerId || !turnId || !threadId || typeof record.writtenAt !== "string" || record.writtenAt === "") {
    return null;
  }
  return {
    version: LID_HANDOFF_VERSION,
    status: "pending",
    reason: "lid-close",
    computerId,
    turnId,
    threadId,
    writtenAt: record.writtenAt,
  };
}

function parseBundle(value: unknown): LidHandoffBundle | null {
  const record = asRecord(value);
  if (!record || record.version !== LID_HANDOFF_VERSION || record.reason !== "lid-close") return null;
  const computerId = idField(record.computerId);
  const turnId = idField(record.turnId);
  const threadId = idField(record.threadId);
  if (!computerId || !turnId || !threadId || typeof record.writtenAt !== "string" || typeof record.partialResult !== "string") {
    return null;
  }
  if (!Array.isArray(record.jobQueue) || !Array.isArray(record.workspaceFiles)) return null;
  const jobQueue: LidJob[] = [];
  for (const item of record.jobQueue) {
    const job = asRecord(item);
    const id = job ? idField(job.id) : null;
    const kind = job ? idField(job.kind) : null;
    if (!job || !id || !kind || typeof job.summary !== "string") return null;
    jobQueue.push({ id, kind, summary: job.summary });
  }
  const workspaceFiles: Array<{ path: string; bytes: number }> = [];
  for (const item of record.workspaceFiles) {
    const file = asRecord(item);
    if (!file || typeof file.path !== "string" || typeof file.bytes !== "number") return null;
    if (!Number.isInteger(file.bytes) || file.bytes < 0) return null;
    let path: string;
    try {
      path = workspaceSegments(file.path).join("/");
    } catch {
      return null;
    }
    if (path !== file.path) return null;
    workspaceFiles.push({ path, bytes: file.bytes });
  }
  return {
    version: LID_HANDOFF_VERSION,
    reason: "lid-close",
    computerId,
    turnId,
    threadId,
    writtenAt: record.writtenAt,
    partialResult: record.partialResult,
    jobQueue,
    workspaceFiles,
  };
}

function idField(value: unknown): string | null {
  return typeof value === "string" && ID.test(value) ? value : null;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function json(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}
