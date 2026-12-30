// A person's computer for the lid-close tests. It registers on the real
// bridges, and answers every job with the desktop app's own file code on a
// real folder, so a test sees what a person's disk would hold. The bot's
// writes are built by the tool itself (desktopToolOperation): an absolute
// path, no working folder.
import { randomUUID } from "node:crypto";
import { existsSync, realpathSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, sep, win32 } from "node:path";

// @ts-expect-error the electron app is plain JS without declarations
import { bridgeOperationError, executeBridgeOperation } from "../../electron/desktop-bridge.mjs";
import { DesktopBridges, type DesktopBridgeOperation, type DesktopBridgeRegistration, type DeviceAskContext } from "../desktop/desktop-bridge.ts";
import { desktopToolOperation } from "../desktop/desktop-bridge-tools.ts";
import type { LidReturnHost, LidReturnReport } from "../desktop/lid-return.ts";

export const ADA = "pr_11111111-1111-4111-8111-111111111111";
export const BOB = "pr_22222222-2222-4222-8222-222222222222";
export const SECRET = "a".repeat(64);
export const BOT = "bot-1";
export const THREAD = "thread-9";

export type Said = { person: string; botId: string; threadId: string; report: LidReturnReport };
export type Asked = { person: string; device: { id: string; name: string }; context: DeviceAskContext };

/** Sessions named "ada…" are Ada's and "bob…" are Bob's, unless a test moves one.
 * `host`: the conversation side of the return, when a test brings the
 * server's own (createLidReturnHost) in place of the recording one. */
export function lidWorld(restart?: { home: string; now: number }, host?: LidReturnHost) {
  const home = restart?.home ?? mkdtempSync(join(tmpdir(), "lid-world-"));
  const owners = new Map<string, string | null>();
  const said: Said[] = [];
  const asked: Asked[] = [];
  const gone = new Set<string>();
  const state = { answer: true as boolean | Promise<boolean> };
  const personOf = (session: string): string | null => {
    if (owners.has(session)) return owners.get(session) ?? null;
    return session.startsWith("ada") ? ADA : session.startsWith("bob") ? BOB : null;
  };
  // The seventh argument is the conversation side of the return (#8850).
  const Bridges = DesktopBridges as unknown as new (...args: unknown[]) => DesktopBridges;
  const bridges = new Bridges(personOf, () => restart?.now ?? 1_000_000, undefined, undefined, join(home, "devices.json"), undefined, host ?? {
    threadOpen: (input: { threadId: string }) => !gone.has(input.threadId),
    announce: (input: Said) => { said.push(input); },
  });
  bridges.setAskHook(async (input) => { asked.push(input); return state.answer; });
  return {
    home, bridges, said, asked, gone, owners, state,
    root: join(home, "lid-handoff"),
    close: () => { bridges.close(); rmSync(home, { recursive: true, force: true }); },
  };
}
export type LidWorld = ReturnType<typeof lidWorld>;

type Hook = (operation: DesktopBridgeOperation) => void | "drop" | Promise<void | "drop">;

export class Desk {
  /** This computer's own folder: the person's files live under it. */
  readonly disk: string;
  registration!: DesktopBridgeRegistration;
  /** The id the server knows this computer's app by. */
  tag = "";
  readonly seen: DesktopBridgeOperation[] = [];
  /** A desktop app from before the create-only write. */
  older = false;
  world: LidWorld;
  readonly person: string;
  readonly session: string;
  readonly name: string;
  readonly platform: "darwin" | "win32" | "linux";

  constructor(world: LidWorld, person: string, session: string, name: string, platform: "darwin" | "win32" | "linux" = "darwin") {
    this.world = world;
    this.person = person;
    this.session = session;
    this.name = name;
    this.platform = platform;
    this.disk = realpathSync(mkdtempSync(join(tmpdir(), "lid-desk-")));
  }

  /** Connect (a fresh registration, as the app does on every start). With
   * `replay`, the app replays a sleep the server did not acknowledge. */
  chunked = true;
  connect(replay?: number) {
    this.registration = {
      id: randomUUID(), name: this.name, platform: this.platform, attachmentsDir: join(this.disk, ".attachments"),
      capabilities: { shell: true, files: true, fetch: true, browser: true, computer: false, localVm: false, ...(this.older ? {} : { exclusiveWrite: true, returnRead: true, chunkedReturn: this.chunked }) } as DesktopBridgeRegistration["capabilities"],
    };
    const power = this.world.bridges.register(this.registration, this.session, SECRET, replay === undefined ? undefined : { person: this.person, computerId: this.tag, sequence: replay });
    this.tag = power.computerId;
    return power;
  }

  /** A bot's write_file in a conversation, as its tool sends it. It stays open
   * until this computer takes it. */
  write(path: string, content: string, context: { botId: string; threadId: string } = { botId: BOT, threadId: THREAD }, more: Record<string, unknown> = {}) {
    return this.ask(desktopToolOperation("write_file", { path, content, ...more }), context);
  }

  /** Any other tool call of a bot (run_command and the like). */
  ask(operation: DesktopBridgeOperation, context: { botId: string; threadId: string } = { botId: BOT, threadId: THREAD }) {
    const pending = this.world.bridges.request(this.person, operation, () => true, undefined, this.registration.id, context);
    pending.catch(() => { /* the sleep ends it */ });
    return pending;
  }

  sleep(sequence: number) { return this.world.bridges.disconnect(this.registration.id, this.session, SECRET, sequence); }
  quit() { return this.world.bridges.disconnect(this.registration.id, this.session, SECRET); }

  /** Take the next job, if one is waiting. */
  take() { return this.world.bridges.poll(this.registration.id, this.session, SECRET, 40); }

  /** Run one job with the desktop app's own code, without answering. */
  async run(operation: DesktopBridgeOperation): Promise<unknown> {
    try {
      return await executeBridgeOperation(operation, { home: this.disk, attachmentsDir: join(this.disk, ".attachments"), protectedPaths: [join(this.disk, "app-data")] });
    } catch (error) {
      return bridgeOperationError(error);
    }
  }

  /** Answer jobs until none waits. `hook` runs before each job; answering
   * "drop" ends the loop there, the job taken and left unanswered. */
  async work(hook?: Hook): Promise<DesktopBridgeOperation[]> {
    const done: DesktopBridgeOperation[] = [];
    for (;;) {
      const job = await this.take();
      if (!job) return done;
      done.push(job.operation);
      this.seen.push(job.operation);
      if (await hook?.(job.operation) === "drop") return done;
      this.world.bridges.complete(this.registration.id, this.session, SECRET, job.id, await this.run(job.operation));
    }
  }

  path(...parts: string[]): string { return join(this.disk, ...parts); }
  has(...parts: string[]): boolean { return existsSync(this.path(...parts)); }
  text(...parts: string[]): string { return readFileSync(this.path(...parts), "utf8"); }
  /** Every file under this computer's folder, relative, sorted. */
  files(): string[] { return walk(this.disk).map((file) => deskFileName(this.disk, file)).filter((file) => !file.startsWith(".attachments")).sort(); }
  remove() { rmSync(this.disk, { recursive: true, force: true }); }
}

function walk(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    return entry.isDirectory() ? walk(full) : [full];
  });
}

export function deskFileName(root: string, file: string, separator = sep): string {
  return file.slice(root.length + 1).split(separator).join("/");
}

export function bundleDirectory(file: string): string | undefined {
  return win32.basename(file) === "bundle.json" && !file.includes(".incoming") ? win32.dirname(file) : undefined;
}

/** Every bundle the server holds, whatever the folder layout. */
export function bundlesOnServer(world: LidWorld): Array<{ directory: string; person?: string; computerId?: string; threadId?: string; botId?: string }> {
  return walk(world.root).flatMap((file) => {
    const directory = bundleDirectory(file);
    if (!directory) return [];
    const bundle = JSON.parse(readFileSync(file, "utf8")) as Record<string, string | undefined>;
    return { directory, person: bundle.person, computerId: bundle.computerId, threadId: bundle.threadId, botId: bundle.botId };
  });
}

/** Everything the server wrote for the handoffs, as one text. */
export function serverText(world: LidWorld): string {
  return walk(world.root).map((file) => `${file}\n${readFileSync(file, "utf8")}`).join("\n");
}

/** Every folder under the handoff root with its permission bits. */
export function serverFolders(world: LidWorld): Array<{ path: string; mode: number }> {
  const out: Array<{ path: string; mode: number }> = [];
  const visit = (dir: string) => {
    if (!existsSync(dir)) return;
    out.push({ path: dir, mode: statSync(dir).mode & 0o777 });
    for (const entry of readdirSync(dir, { withFileTypes: true })) if (entry.isDirectory()) visit(join(dir, entry.name));
  };
  visit(world.root);
  return out;
}
