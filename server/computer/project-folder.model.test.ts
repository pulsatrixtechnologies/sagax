// The rule a followed project folder keeps (#9624), stated once and run over
// random histories: nothing a person wrote is ever gone. Two or three computers
// edit, save, clash, drop off during a restore, come back, and some ignore
// case. After every step each version is still in place, in a kept copy or in
// the saved copy, or a version the person wrote over it is.
//
// The computers run the desktop's own file code over temp folders. Seeded:
// PROJECT_MODEL_SEED=<n> replays one history and prints its steps on failure.
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { mkdtemp, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { executeSharedOperation, sharedComputerError } from "../../electron/shared-computer-access.mjs";
import { DATA_DIR } from "../config.ts";
import type { CopyComputerRequest } from "./copy-between-computers.ts";
import { declareProjectFolder, followProjectFolder, projectFolderDir } from "./project-folder.ts";

const signal = { throwIfAborted: () => {} };
const noCua = async () => { throw new Error("no computer control here"); };
const STEPS = 40;
const NAMES = ["f.txt", "f.txt", "f.txt", "g.txt", "h.txt", "i.txt", "README.md", "Readme.md"];

function random(seed: number) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { next, int: (n: number) => Math.floor(next() * n), pick: <T>(list: T[]) => list[Math.floor(next() * list.length)]! };
}

interface Computer { id: string; root: string; folds: boolean; online: boolean; /** Writes left before it drops off; -1 never. */ writes: number }

/** The path as this disk resolves it: where case is ignored, the name already there. */
function resolve(computer: Computer, path: string): string {
  if (!computer.folds) return path;
  let dir = computer.root;
  const parts: string[] = [];
  for (const part of path.split("/").filter(Boolean)) {
    const found = existsSync(dir) ? readdirSync(dir).find((name) => name.toLowerCase() === part.toLowerCase()) : undefined;
    parts.push(found ?? part);
    dir = join(dir, parts.at(-1)!);
  }
  return parts.join("/");
}

function contents(dir: string, out = new Set<string>()): Set<string> {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) contents(join(dir, entry.name), out);
    else out.add(readFileSync(join(dir, entry.name), "utf8"));
  }
  return out;
}

async function history(seed: number): Promise<string | null> {
  const rng = random(seed);
  const log: string[] = [];
  const base = await realpath(await mkdtemp(join(tmpdir(), "project-model-")));
  const computers: Computer[] = [];
  // Where the real disk ignores case, every computer of the model does.
  writeFileSync(join(base, "probe"), "");
  const disk = existsSync(join(base, "PROBE"));
  for (let index = 0; index < 2 + rng.int(2); index += 1) {
    computers.push({ id: `c${index}`, root: await realpath(await mkdtemp(join(base, `c${index}-`))), folds: rng.next() < 0.4 || disk, online: true, writes: -1 });
  }
  const person = `model-${seed}@acme.test`;
  const dir = projectFolderDir(DATA_DIR, person, "model-bot");
  rmSync(dir, { recursive: true, force: true });
  const lent = (computer: Computer) => ({ id: computer.id, name: computer.id, folders: [{ id: "f", name: "site", write: true }] });
  const request: CopyComputerRequest = async (operation) => {
    const computer = computers.find((entry) => entry.id === operation.computer_id)!;
    if (operation.action === "write_file" && computer.writes === 0) { computer.online = false; computer.writes = -1; }
    if (!computer.online) throw new Error("This shared computer is offline");
    if (operation.action === "write_file" && computer.writes > 0) computer.writes -= 1;
    const granted = { enabled: true, folders: [{ id: "f", path: computer.root, write: true }], protectedPaths: [] };
    try {
      return await executeSharedOperation(granted, { ...operation, ...(operation.path ? { path: resolve(computer, operation.path) } : {}) }, signal, noCua);
    } catch (error) {
      return sharedComputerError(error as Error);
    }
  };

  /** Each version's content, and the versions the person wrote over it. */
  const over = new Map<string, string[]>();
  let version = 0;
  let clock = Date.parse("2030-01-01T00:00:00Z");
  const edit = (computer: Computer, name: string) => {
    const file = join(computer.root, resolve(computer, name));
    const before = existsSync(file) ? readFileSync(file, "utf8") : undefined;
    const content = `v${(version += 1)}`;
    writeFileSync(file, content);
    const at = new Date((clock += 60_000));
    utimesSync(file, at, at);
    over.set(content, []);
    if (before) over.get(before)?.push(content);
    log.push(`edit ${computer.id} ${name} ${before ?? "new"} -> ${content}`);
  };
  let turn = 0;
  const follow = async (computer: Computer) => {
    if (!computer.online) return;
    let notes: string[] = [];
    try {
      notes = await followProjectFolder({
        dir, computers: computers.filter((entry) => entry.online).map(lent), computerId: computer.id,
        turn: String((turn += 1)), request, active: () => true,
      });
    } catch (error) { notes = [`threw: ${(error as Error).message}`]; }
    log.push(`follow ${computer.id} ${notes.join(" | ")}`);
  };
  const lost = (): string[] => {
    const live = new Set<string>();
    for (const computer of computers) contents(computer.root, live);
    const state = JSON.parse(readFileSync(join(dir, "state.json"), "utf8")) as { files: Record<string, { sha: string }> };
    for (const { sha } of Object.values(state.files)) {
      const data = readFileSync(join(dir, "blobs", sha));
      if (createHash("sha256").update(data).digest("hex") === sha) live.add(data.toString("utf8"));
    }
    const kept = (content: string): boolean => live.has(content) || over.get(content)!.some(kept);
    return [...over.keys()].filter((content) => !kept(content));
  };

  try {
    for (const name of ["f.txt", "g.txt"]) edit(computers[0]!, name);
    declareProjectFolder(dir, lent(computers[0]!), "f", "");
    log.push(`computers ${computers.map((c) => `${c.id}${c.folds ? " (ignores case)" : ""}`).join(", ")}`);
    for (const computer of computers) await follow(computer);
    for (let step = 0; step < STEPS; step += 1) {
      const computer = rng.pick(computers);
      const roll = rng.next();
      if (roll < 0.3) edit(computer, rng.pick(NAMES));
      // Work as it goes: an edit saved at once.
      else if (roll < 0.45) { edit(computer, rng.pick(NAMES)); await follow(computer); }
      // A clash: saved from one, then a newer edit of the same file resumed on another, which may drop off.
      else if (roll < 0.57) {
        const other = rng.pick(computers.filter((entry) => entry !== computer));
        const name = rng.pick(NAMES);
        edit(computer, name);
        await follow(computer);
        edit(other, name);
        if (rng.next() < 0.6) { other.writes = rng.int(10); log.push(`${other.id} drops after ${other.writes} writes`); }
        await follow(other);
      }
      else if (roll < 0.7) await follow(computer);
      // The computer drops off partway through being brought in step.
      else if (roll < 0.82) { computer.writes = rng.int(8); log.push(`${computer.id} drops after ${computer.writes} writes`); await follow(computer); }
      else if (roll < 0.86) { computer.online = false; log.push(`${computer.id} offline`); }
      else { computer.online = true; computer.writes = -1; log.push(`${computer.id} back`); await follow(computer); }
      const gone = lost();
      if (gone.length) return `seed ${seed}, step ${step}: gone ${gone.join(", ")}\n${log.join("\n")}`;
    }
    return null;
  } finally {
    rmSync(base, { recursive: true, force: true });
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("a followed project folder, over random histories", () => {
  it("never loses a version a person wrote", async () => {
    const replay = process.env.PROJECT_MODEL_SEED;
    // Real filesystem operations took over 600 s for 200 histories on Windows.
    // Keep full 40-step histories there and allow explicit longer runs.
    const defaultSeeds = process.platform === "win32" ? 20 : 200;
    const seeds = replay ? [Number(replay)] : Array.from({ length: Number(process.env.PROJECT_MODEL_SEEDS) || defaultSeeds }, (_, index) => index + 1);
    const failures: string[] = [];
    for (const seed of seeds) {
      const failure = await history(seed);
      if (failure) failures.push(failure);
      if (failures.length === 1 && !replay) break;
    }
    expect(failures).toEqual([]);
  }, 600_000);
});
