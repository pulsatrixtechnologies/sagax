// A lid-close handoff bundle (written where this server can read it) lets
// the cloud place finish the interrupted turn. The answer lands once, on
// the same thread. When the turn's named computer wakes, the workspace
// moves back there. Any other computer leaves the files in the cloud.
// One place holds the files: a move, never a second copy.
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export interface HandoffFile {
  name: string;
  text: string;
}

export interface HandoffJob {
  id: string;
  label: string;
}

/** What the device writes before it sleeps. `resumeMarker` is true until
 * the cloud place has taken the turn. */
export interface LidHandoffBundle {
  version: 1;
  threadId: string;
  turnId: string;
  botId: string;
  personId: string;
  /** The computer the turn was running on. */
  namedComputerId: string;
  prompt: string;
  partialResult: string;
  workspaceFiles: HandoffFile[];
  jobs: HandoffJob[];
}

export interface HeldHandoff {
  bundle: LidHandoffBundle;
  /** Where the turn's work runs now. */
  place: "cloud" | "computer";
  answer: string;
  /** The workspace files exist only under this place. */
  filesAt: "cloud" | "computer";
}

export interface CloudFinish {
  /** Finish the interrupted turn from the bundle. Empty means try again
   * later. Must be safe to call once per turn. */
  finish(bundle: LidHandoffBundle): Promise<string> | string;
}

export interface ThreadLog {
  append(threadId: string, message: { role: "user" | "bot"; text: string }): void;
  messages(threadId: string): { role: string; text: string }[];
}

const NAME = /^[A-Za-z0-9._-]{1,80}$/;
const ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,80}$/;
const MAX_HELD = 200;

const asId = (value: unknown): string | null => (typeof value === "string" && ID.test(value) ? value : null);

function readFiles(value: unknown): HandoffFile[] | null {
  if (!Array.isArray(value) || value.length > 20) return null;
  const files: HandoffFile[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") return null;
    const name = (item as { name?: unknown }).name;
    const text = (item as { text?: unknown }).text;
    if (typeof name !== "string" || !NAME.test(name)) return null;
    if (typeof text !== "string" || text.length > 100_000) return null;
    files.push({ name, text });
  }
  return files;
}

function readJobs(value: unknown): HandoffJob[] | null {
  if (!Array.isArray(value) || value.length > 20) return null;
  const jobs: HandoffJob[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") return null;
    const id = asId((item as { id?: unknown }).id);
    const label = (item as { label?: unknown }).label;
    if (!id || typeof label !== "string" || label.length < 1 || label.length > 500) return null;
    jobs.push({ id, label });
  }
  return jobs;
}

/** Null when the file is not a bundle this place can resume. */
export function parseLidHandoffBundle(raw: unknown): LidHandoffBundle | null {
  if (!raw || typeof raw !== "object") return null;
  const body = raw as Record<string, unknown>;
  if (body.version !== 1 || body.resumeMarker !== true) return null;
  const threadId = asId(body.threadId);
  const turnId = asId(body.turnId);
  const botId = asId(body.botId);
  const personId = asId(body.personId);
  const namedComputerId = asId(body.namedComputerId);
  const files = readFiles(body.workspaceFiles);
  const jobs = readJobs(body.jobs);
  if (!threadId || !turnId || !botId || !personId || !namedComputerId || !files || !jobs) return null;
  if (typeof body.prompt !== "string" || body.prompt.length > 20_000) return null;
  if (typeof body.partialResult !== "string" || body.partialResult.length > 20_000) return null;
  if (!body.prompt.trim() && !body.partialResult.trim() && jobs.length === 0) return null;
  return {
    version: 1, threadId, turnId, botId, personId, namedComputerId,
    prompt: body.prompt, partialResult: body.partialResult, workspaceFiles: files, jobs,
  };
}

/** The server's own finish: keep the partial result and the remaining
 * jobs, once, so a closed lid loses neither. */
export function finishLidHandoffOnCloud(bundle: LidHandoffBundle): string {
  const jobs = bundle.jobs.map((job) => job.label.trim()).filter((label) => label.length > 0);
  const partial = bundle.partialResult.trim();
  const text = partial && jobs.length ? `${partial}\n${jobs.join("\n")}` : partial || jobs.join("\n") || bundle.prompt.trim();
  return text.slice(0, 20_000);
}

function writeOwned(path: string, text: string): void {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, text, { mode: 0o600 });
}

/** Leave exactly one copy of each file: the destination. */
function relocate(fromDir: string, toDir: string, files: HandoffFile[]): void {
  mkdirSync(toDir, { recursive: true });
  for (const file of files) {
    const source = join(fromDir, file.name);
    const dest = join(toDir, file.name);
    if (existsSync(source)) {
      if (existsSync(dest)) rmSync(dest, { force: true });
      renameSync(source, dest);
    } else if (!existsSync(dest)) writeOwned(dest, file.text);
  }
  rmSync(fromDir, { recursive: true, force: true });
}

export function createLidResume(options: { root: string; cloud: CloudFinish; threads: ThreadLog }) {
  const inbox = join(options.root, "inbox");
  const cloudRoot = join(options.root, "cloud");
  const computerRoot = join(options.root, "computers");
  const stateFile = join(options.root, "state.json");
  mkdirSync(inbox, { recursive: true });
  const held = new Map<string, HeldHandoff>();
  const settling = new Set<string>();
  // A wake awaits this, so it never moves files while a finish is still running.
  let turn: Promise<unknown> = Promise.resolve();
  function oneAtATime<T>(work: () => Promise<T>): Promise<T> {
    const run = turn.then(work, work);
    turn = run.then(() => undefined, () => undefined);
    return run;
  }

  const cloudDir = (turnId: string) => join(cloudRoot, turnId);
  const computerDir = (computerId: string, turnId: string) => join(computerRoot, computerId, turnId);
  const dirFor = (row: HeldHandoff) => row.filesAt === "cloud" ? cloudDir(row.bundle.turnId) : computerDir(row.bundle.namedComputerId, row.bundle.turnId);

  function save(): void {
    while (held.size > MAX_HELD) {
      const oldest = held.keys().next().value;
      if (oldest === undefined) break;
      held.delete(oldest);
    }
    const temporary = `${stateFile}.${process.pid}.tmp`;
    writeFileSync(temporary, `${JSON.stringify([...held.values()])}\n`, { mode: 0o600 });
    renameSync(temporary, stateFile);
  }

  function load(): void {
    let raw: unknown;
    try { raw = JSON.parse(readFileSync(stateFile, "utf8")); } catch { return; }
    if (!Array.isArray(raw)) return;
    for (const item of raw) {
      if (!item || typeof item !== "object") continue;
      const body = item as Partial<HeldHandoff>;
      if (!body.bundle || typeof body.bundle !== "object") continue;
      const bundle = parseLidHandoffBundle({ ...body.bundle, resumeMarker: true });
      if (!bundle || (body.place !== "cloud" && body.place !== "computer")) continue;
      if (body.filesAt !== "cloud" && body.filesAt !== "computer") continue;
      if (typeof body.answer !== "string" || !body.answer) continue;
      held.set(bundle.turnId, { bundle, place: body.place, filesAt: body.filesAt, answer: body.answer });
    }
  }
  load();

  function alreadyPosted(threadId: string, answer: string): boolean {
    return options.threads.messages(threadId).some((message) => message.role === "bot" && message.text === answer);
  }

  function postOnce(row: HeldHandoff): void {
    if (!alreadyPosted(row.bundle.threadId, row.answer)) options.threads.append(row.bundle.threadId, { role: "bot", text: row.answer });
  }

  async function settle(bundle: LidHandoffBundle): Promise<HeldHandoff | null> {
    const existing = held.get(bundle.turnId);
    if (existing) { postOnce(existing); return existing; }
    if (settling.has(bundle.turnId)) return null;
    settling.add(bundle.turnId);
    try {
      const raced = held.get(bundle.turnId);
      if (raced) { postOnce(raced); return raced; }
      let answer = "";
      try { answer = String(await options.cloud.finish(bundle)).trim().slice(0, 20_000); } catch { return null; }
      if (!answer) return null;
      const row: HeldHandoff = { bundle, place: "cloud", answer, filesAt: "cloud" };
      relocate(computerDir(bundle.namedComputerId, bundle.turnId), cloudDir(bundle.turnId), bundle.workspaceFiles);
      held.set(bundle.turnId, row);
      save();
      postOnce(row);
      return row;
    } finally { settling.delete(bundle.turnId); }
  }

  function readInbox(): { file: string; bundle: LidHandoffBundle }[] {
    let names: string[] = [];
    try { names = readdirSync(inbox); } catch { return []; }
    const found: { file: string; bundle: LidHandoffBundle }[] = [];
    for (const name of names) {
      if (!name.endsWith(".json") || name.endsWith(".done.json")) continue;
      const file = join(inbox, name);
      let parsed: unknown;
      try { parsed = JSON.parse(readFileSync(file, "utf8")); } catch { continue; }
      const bundle = parseLidHandoffBundle(parsed);
      if (bundle) found.push({ file, bundle });
    }
    return found;
  }

  function consume(file: string): void {
    const done = file.replace(/\.json$/, ".done.json");
    try { renameSync(file, done); } catch { rmSync(file, { force: true }); }
  }

  return {
    /** Finish every bundle still marked for resume. A turn already finished
     * is not posted again. */
    async resumePending(): Promise<HeldHandoff[]> {
      return oneAtATime(async () => {
        const done: HeldHandoff[] = [];
        for (const item of readInbox()) {
          const row = await settle(item.bundle);
          if (!row) continue;
          consume(item.file);
          done.push(row);
        }
        return done;
      });
    },
    /** The computer that just woke. The named one takes its workspace back.
     * Any other computer changes nothing. */
    wake(computerId: string): { taken: string[]; stayed: string[] } {
      const taken: string[] = [];
      const stayed: string[] = [];
      if (!asId(computerId)) return { taken, stayed };
      for (const row of held.values()) {
        if (row.bundle.namedComputerId !== computerId) { stayed.push(row.bundle.turnId); continue; }
        if (row.filesAt !== "computer") {
          relocate(cloudDir(row.bundle.turnId), computerDir(computerId, row.bundle.turnId), row.bundle.workspaceFiles);
          row.filesAt = "computer";
        }
        row.place = "computer";
        taken.push(row.bundle.turnId);
      }
      if (taken.length) save();
      return { taken, stayed };
    },
    /** The person's next line on a woken device stays on the turn's thread.
     * It never opens a second thread, and it never copies the workspace. */
    continueThread(input: { threadId: string; computerId: string; text: string }):
      { ok: true; threadId: string; place: "cloud" | "computer" } | { ok: false; reason: "unknown" | "empty" } {
      const text = input.text.trim();
      if (!asId(input.computerId)) return { ok: false, reason: "unknown" };
      if (!text || text.length > 20_000) return { ok: false, reason: "empty" };
      const row = [...held.values()].find((item) => item.bundle.threadId === input.threadId);
      if (!row || row.bundle.threadId !== input.threadId) return { ok: false, reason: "unknown" };
      options.threads.append(row.bundle.threadId, { role: "user", text });
      return { ok: true, threadId: row.bundle.threadId, place: row.place };
    },
    placeFor(threadId: string): "cloud" | "computer" | null {
      return [...held.values()].find((item) => item.bundle.threadId === threadId)?.place ?? null;
    },
    /** Where this turn's files are, for the one place that holds them. */
    filesDir(turnId: string): string | null {
      const row = held.get(turnId);
      return row ? dirFor(row) : null;
    },
  };
}

/** Wire the cloud place into the desktop bridge. A bundle that cannot be
 * posted is scanned again on the next wake. */
export function attachLidResume(options: { root: string; threads: ThreadLog }): {
  onDesktopWake: (input: { computerId: string }) => Promise<void>;
  onDesktopSleep: () => Promise<void>;
} {
  const lid = createLidResume({ root: options.root, cloud: { finish: finishLidHandoffOnCloud }, threads: options.threads });
  void lid.resumePending().catch(() => undefined);
  return {
    onDesktopWake: async ({ computerId }) => {
      await lid.resumePending();
      lid.wake(computerId);
    },
    onDesktopSleep: async () => { await lid.resumePending(); },
  };
}
