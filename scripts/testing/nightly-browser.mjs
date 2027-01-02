// The regular renderer smoke already runs on the nightly schedule. Partition
// its complement by measured browser time. The regular CI weights include
// skipped flows, so they charge even the longest browser suites one second.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { parse } from "yaml";
import { planShards } from "./duration-sequencer.ts";

const seconds = JSON.parse(readFileSync(new URL("./browser-seconds.json", import.meta.url), "utf8"));

export function browserSlice(workflow, files, slice) {
  const smoke = workflow.jobs["ui-smoke"].steps.find(step => step.id === "renderer");
  const played = new Set(smoke.run.split(/\s+/));
  const slices = workflow.jobs["nightly-browser"].strategy.matrix.slice;
  const index = slices.indexOf(slice);
  if (index < 0) throw new Error("Unknown browser slice");
  const pending = files.filter(file => !played.has(file));
  const { shardOf } = planShards(pending, seconds, slices.length);
  return pending.filter((_, i) => shardOf[i] === index);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const workflow = parse(readFileSync(".github/workflows/ci.yml", "utf8"));
  // Every end to end suite but this one, which drives a native program.
  const elsewhere = "scripts/testing/cline-native.e2e.test.ts";
  const files = execFileSync("git", ["ls-files", "-z", "scripts/testing/*.e2e.test.ts", "*.browser-check.*"], { encoding: "utf8" });
  const selected = browserSlice(workflow, files.split("\0").filter(file => file && file !== elsewhere), Number(process.argv[2]));
  if (!selected.length) throw new Error("No browser suites selected");
  console.log(selected.join("\n"));
}
