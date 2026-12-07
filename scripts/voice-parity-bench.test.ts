// Runs the voice call parity bench (scripts/voice-parity-bench.ts) when
// SAGAX_VOICE_PARITY_BENCH=1; skipped otherwise (it needs a local speech
// server and takes a few minutes of real time).
import { readFileSync, writeFileSync } from "node:fs";
import { it } from "vitest";

import { parityTable, runVoiceParityBench } from "./voice-parity-bench.ts";

it.skipIf(process.env.SAGAX_VOICE_PARITY_BENCH !== "1")("plays the recorded phrases through both call paths", async () => {
  const report = await runVoiceParityBench((path) => readFileSync(path));
  const table = parityTable(report.rows);
  process.stderr.write(`\n${table}\n`);
  if (process.env.BENCH_OUT) writeFileSync(process.env.BENCH_OUT, JSON.stringify({ rows: report.rows, setup: report.setup, table }, null, 2));
  if (process.env.BENCH_SERVER_LOG) writeFileSync(process.env.BENCH_SERVER_LOG, report.serverLog);
}, 900_000);
