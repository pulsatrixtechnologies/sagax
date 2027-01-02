import { spawn, type ChildProcess } from "node:child_process";
import { fileURLToPath } from "node:url";
import { afterAll, expect, it } from "vitest";
import { runControlOmb } from "../control-omb.ts";
import { waitForExit } from "../../server/testing/cleanup.ts";
import { openProfileView } from "./ui-click.ts";

let child: ChildProcess | undefined;
afterAll(() => waitForExit(child, { signal: "SIGINT", graceMs: 30_000 }));

(process.env.SAGAX_UI_E2E === "1" ? it : it.skip)("Run now shows pending, its exact result, and retryable request errors", async () => {
  const root = fileURLToPath(new URL("../..", import.meta.url));
  let output = "";
  child = spawn(process.execPath, ["--experimental-strip-types", "scripts/control-omb.ts", "ui", "launch"], { cwd: root, env: process.env, stdio: ["ignore", "pipe", "pipe"] });
  child.stdout!.on("data", chunk => { output += chunk; });
  let fixture: { ui: string; url: string; botId: string };
  await expect.poll(() => {
    try { fixture = JSON.parse(output); return Boolean(fixture.ui); } catch { return false; }
  }, { timeout: 120_000 }).toBe(true);
  const ui = (verb: string, ...args: string[]) => runControlOmb(["ui", verb, "--ui", fixture.ui, ...args]) as Promise<any>;
  const evaluate = async (js: string) => (await ui("eval", "--js", js)).result;
  const click = (name: string) => ui("click", "--name", name);
  const snapshot = async () => (await ui("snapshot")).snapshot as string;
  const response = await fetch(`${fixture!.url}/api/routines`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: "Feedback fixture", prompt: "Reply with the fixture response.", botId: fixture!.botId, enabled: false, schedule: { type: "interval", everyMinutes: 60, anchorAt: Date.now() + 3_600_000 } }) });
  expect(response.ok).toBe(true);
  const { routine } = await response.json();
  // The Routines list sat under the account menu's Tools > Automations; My
  // profile stands where Tools was (#6476, #6552) and opens the same list. Run
  // now is on the existing side panel beside that list.
  const openRoutine = async () => {
    await openProfileView({ click, snapshot, evaluate }, "routines");
    await expect.poll(() => evaluate(`(() => { const open = document.querySelector('[data-routine-id="${routine.id}"] [data-card-row-open]'); open?.click(); return Boolean(open); })()`), { timeout: 10_000 }).toBe(true);
    await expect.poll(() => evaluate("Boolean(document.querySelector('[data-run-now]'))"), { timeout: 10_000 }).toBe(true);
  };
  await openRoutine();
  // Delay only this fixture's run POST; two queued clicks must still send once.
  await evaluate(`window.fixtureFetch = window.fetch; window.runPosts = 0; window.fetch = async (...args) => { if (String(args[0]).endsWith('/${routine.id}/run')) { window.runPosts++; await new Promise(resolve => window.releaseRun = resolve); } return window.fixtureFetch(...args); }; const button = document.querySelector('[data-run-now]'); button.click(); button.click();`);
  // M-20261208-123: a manual run stays in the background. Open the
  // specific run from history to check the result, never just the latest.
  const dialog = () => evaluate('document.querySelector("[data-chat-window]")?.innerText ?? ""');
  const openResult = async (count: number) => {
    const finished = async () => {
      const { runs } = await fetch(`${fixture!.url}/api/routines`).then(response => response.json());
      return runs.filter((run: { routineId: string; status: string }) => run.routineId === routine.id && run.status === "completed");
    };
    await expect.poll(async () => (await finished()).length, { timeout: 30_000 }).toBe(count);
    expect(await dialog()).toBe("");
    const run = (await finished())[0];
    await expect.poll(() => evaluate(`(() => {
      const row = document.querySelector('[data-routine-last-run] [data-run-row="${run.id}"]');
      row?.click();
      return Boolean(row);
    })()`), { timeout: 10_000 }).toBe(true);
    await expect.poll(dialog, { timeout: 30_000 }).toContain("Completed");
  };
  await expect.poll(() => evaluate('document.querySelector("[data-run-now]")?.innerText ?? ""')).toContain("Starting…");
  await expect.poll(() => evaluate('window.runPosts')).toBe(1);
  await evaluate('window.releaseRun()');
  await openResult(1);
  // A run is one conversation (#2081): its window ends on Continue in the
  // conversation, where it used to offer Open thread.
  expect(await dialog()).toContain("Continue in the conversation");
  const { runs } = await fetch(`${fixture!.url}/api/routines`).then(r => r.json());
  expect(runs.filter((run: any) => run.routineId === routine.id)).toHaveLength(1);
  expect(await dialog()).toContain("hello from fake claude");
  // A newer run of the same routine must not replace the run we started here.
  const changed = await fetch(`${fixture!.url}/api/routines/${routine.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ prompt: "A different competing run." }) });
  expect(changed.ok).toBe(true);
  const competing = await fetch(`${fixture!.url}/api/routines/${routine.id}/run`, { method: "POST" });
  expect(competing.ok).toBe(true);
  const { run: competingRun } = await competing.json();
  await expect.poll(async () => {
    const snapshot = await fetch(`${fixture!.url}/api/routines`).then(r => r.json());
    return snapshot.runs.find((run: any) => run.id === competingRun.id)?.status;
  }, { timeout: 30_000 }).toBe("completed");
  expect(await dialog()).toContain("Reply with the fixture response.");
  expect(await dialog()).not.toContain("A different competing run.");
  // An unsuccessful new attempt must show its error, not the previous success.
  // Run now is on the side panel, not in the run's window: close the
  // window and go back to it. A refused start shows its error on that panel and
  // opens no run window.
  await click("Close Chat");
  await expect.poll(dialog).toBe("");
  await openRoutine();
  await evaluate(`window.fetch = (...args) => String(args[0]).endsWith('/${routine.id}/run') ? Promise.resolve(new Response(JSON.stringify({error:'Fixture run rejected'}), {status:409, headers:{'Content-Type':'application/json'}})) : window.fixtureFetch(...args)`);
  await click("Run now");
  await expect.poll(() => evaluate('document.querySelector("[data-routine-panel-page] [role=alert]")?.innerText ?? ""')).toContain("Fixture run rejected");
  expect(await dialog()).not.toContain("Completed");
  await evaluate('window.fetch = window.fixtureFetch');
  await click("Run now");
  await openResult(3);
  expect(await dialog()).toContain("A different competing run.");
  if (process.env.SAGAX_RUN_FEEDBACK_SCREENSHOT) await ui("screenshot", "--out", process.env.SAGAX_RUN_FEEDBACK_SCREENSHOT);
}, 180_000);
