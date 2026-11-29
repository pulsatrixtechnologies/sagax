#!/usr/bin/env node
// Night agent eval runner (#5654). Offline seeds by default. Live mode is for
// the Azure build VM only (see evals/night/README.md). Never run live on the Mac.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildNightReport } from "./pass-power.ts";
import { SEED_RUNNERS } from "./seed-runners.ts";
import type { NightManifest, TrialVerdict } from "./types.ts";

const here = dirname(fileURLToPath(import.meta.url));

function loadManifest(path = join(here, "manifest.json")): NightManifest {
  const raw = JSON.parse(readFileSync(path, "utf8")) as NightManifest;
  if (raw.version !== 1 || !Array.isArray(raw.tasks)) throw new Error("invalid night manifest");
  return raw;
}

function runOffline(manifest: NightManifest): TrialVerdict[] {
  const trials: TrialVerdict[] = [];
  for (const task of manifest.tasks) {
    const runner = SEED_RUNNERS[task.scenario] ?? SEED_RUNNERS[task.id];
    if (!runner) throw new Error(`no offline seed runner for ${task.id} (${task.scenario})`);
    const n = task.trials ?? 3;
    for (let i = 1; i <= n; i++) trials.push(runner(i));
  }
  return trials;
}

function main(): number {
  const live = process.argv.includes("--live");
  if (live) {
    console.error("night evals: --live is for the Azure build VM only. Refusing on this host.");
    console.error("See evals/night/README.md and px-build-vm.zsh.");
    return 2;
  }
  const manifest = loadManifest();
  const trials = runOffline(manifest);
  const engines = [...new Set(trials.map((t) => t.engine))];
  const report = buildNightReport({ mode: "offline", engines, trials });
  const outDir = join(here, "../reports/runs");
  mkdirSync(outDir, { recursive: true });
  const stamp = report.at.replace(/[:.]/g, "-");
  const jsonPath = join(outDir, `night-${stamp}.json`);
  writeFileSync(jsonPath, `${JSON.stringify(report, null, 2)}\n`);
  const failed = report.scores.filter((s) => !s.passPowerK);
  console.log(`night offline: ${report.tasks} tasks, pass^k rate ${(report.passPowerKRate * 100).toFixed(0)}%, report ${jsonPath}`);
  if (failed.length) {
    for (const score of failed) console.error(`  fail ${score.taskId} @ ${score.engine}: ${score.passes}/${score.trials}`);
    return 1;
  }
  return 0;
}

process.exit(main());
