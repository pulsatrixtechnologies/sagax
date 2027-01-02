// Real renderer and routes in a disposable fake-engine workspace only.
import { spawn, type ChildProcess } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, expect, it } from "vitest";
import { resolveAgentBrowserBinary } from "../../server/browser/browser-engine.ts";
import { waitForExit } from "../../server/testing/cleanup.ts";
import type { Routine } from "../../src/lib/routines.ts";
import { runControlOmb } from "../control-omb.ts";
import { UI_TOOLS_DIR } from "./control-omb-ui.ts";
import { fixtureApi } from "./preview-fixture.ts";
import { openProfileView } from "./ui-click.ts";
import { jsLiteral } from "./js-literal.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const enabled = process.env.SAGAX_UI_E2E === "1" || Boolean(resolveAgentBrowserBinary({ dataDir: UI_TOOLS_DIR, env: process.env }));
let child: ChildProcess | undefined;
afterAll(() => waitForExit(child, { signal: "SIGINT", graceMs: 30_000 }));

(enabled ? it : it.skip)("picks schedules in words, saves cron under the hood, keeps arbitrary expressions and excludes calls", async () => {
  let output = "";
  let stderr = "";
  child = spawn(process.execPath, ["--experimental-strip-types", join(ROOT, "scripts/control-omb.ts"), "ui", "launch"], { cwd: ROOT, env: process.env, stdio: ["ignore", "pipe", "pipe"] });
  child.stdout!.on("data", chunk => { output += String(chunk); });
  child.stderr!.on("data", chunk => { stderr += String(chunk); });
  let fixture: { ui: string; url: string; botId: string; logPath: string };
  await expect.poll(() => {
    if (child!.exitCode !== null) throw new Error(stderr);
    try { fixture = JSON.parse(output); return Boolean(fixture.ui); } catch { return false; }
  }, { timeout: 600_000 }).toBe(true);
  const ui = (verb: string, ...args: string[]) => runControlOmb(["ui", verb, "--ui", fixture.ui, ...args]) as Promise<Record<string, any>>;
  const evaluate = async (js: string) => (await ui("eval", "--js", js)).result;
  const click = (name: string) => ui("click", "--name", name);
  // The shared harness lacks select/fill verbs. Drive native controls through
  // DOM input/change events; all saves and reads still use the real renderer.
  const fill = (selector: string, value: string) => evaluate(`(() => { const field = document.querySelector(${jsLiteral(selector)}); const prototype = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(prototype, 'value').set.call(field, ${jsLiteral(value)}); field.dispatchEvent(new Event('input', { bubbles: true })); return field.value; })()`);
  const routines = async (): Promise<Routine[]> => (await fetch(`${fixture.url}/api/routines`).then(response => response.json())).routines;
  const pill = (label: string) => `button[data-pill-select][aria-label="${label}"]`;
  const openOptions = async (label: string) => {
    await evaluate(`document.querySelector(${jsLiteral(pill(label))}).click()`);
    await expect.poll(() => evaluate("document.querySelectorAll('[role=listbox] [role=option]').length")).toBeGreaterThan(0);
  };
  const select = async (label: string, value: string) => {
    await openOptions(label);
    const found = await evaluate(`(() => {
      const options = [...document.querySelectorAll('[role=listbox] [role=option]')];
      const target = options.find(option => option.textContent.split(' · ')[0].trim() === ${jsLiteral(value)});
      target?.click();
      return target ? true : options.slice(0,12).map(option => option.textContent);
    })()`);
    expect(found, label).toBe(true);
  };
  const repeatOptions = async () => {
    await openOptions("Repeat");
    const choices = await evaluate("[...document.querySelectorAll('[role=listbox] [role=option]')].map(option => option.textContent)");
    await evaluate("document.querySelector('[role=listbox] [aria-selected=true]').click()");
    return choices;
  };
  const overlap = "If the previous run is still working";
  const openOverlap = () => evaluate(`(() => {
    const field = document.querySelector('${pill(overlap)}');
    const details = field.closest('details');
    if (details && !details.open) details.querySelector('summary').click();
    field.scrollIntoView({ block: 'center' });
    return field.getBoundingClientRect().height > 0;
  })()`);
  const openRow = async (id: string) => {
    await expect.poll(() => evaluate(`(() => {
      const button = document.querySelector('[data-routine-id="' + ${jsLiteral(id)} + '"] [data-card-row-open]');
      button?.click();
      return Boolean(button);
    })()`), { timeout: 10_000 }).toBe(true);
    await expect.poll(() => evaluate("Boolean(document.querySelector('[data-routine-when-row]'))")).toBe(true);
    await evaluate("document.querySelector('[data-routine-when-row][aria-expanded=false]')?.click()");
  };
  const startupBox = `document.querySelector('[role=switch][aria-label="Also run when Sagax starts"]')`;

  const snapshot = async () => (await ui("snapshot")).snapshot as string;
  await expect.poll(snapshot, { timeout: 30_000 }).toContain("You");
  await fixtureApi(fixture!.url)("PUT", "/api/config", { features: { boatComputer: true } });
  await openProfileView({ click, snapshot, evaluate }, "routines");
  await expect.poll(() => evaluate("(() => { const button = document.querySelector('[data-routines-empty-new]'); button?.click(); return Boolean(button); })()")).toBe(true);
  await fill('input[placeholder="Add title"]', "Monthly close");
  await expect.poll(() => evaluate(`(() => {
    const field = document.querySelector('[data-markdown-field="routine-instructions-quick"][contenteditable="true"]');
    if (!field) return false;
    field.focus();
    return document.execCommand("insertText", false, "Summarize this fixture only.");
  })()`), { timeout: 10_000 }).toBe(true);
  await click("More options");
  expect(await evaluate('document.querySelector(\'input[placeholder="Add title"]\').value')).toBe("Monthly close");
  await click("Call");
  const callOptions = await repeatOptions();
  expect(callOptions).toEqual([
    "Does not repeat", "Daily", "Every weekday (Monday to Friday)", expect.stringMatching(/^Weekly on .+/), "Selected weekdays",
  ]);
  await click("Routine");
  expect(await repeatOptions()).toEqual([
    "Once", "Every hour", "Every day", "Weekdays", "Certain days", "Every month", "Every year", "Every few minutes or hours",
    "When my AI limit resets", "When a webhook arrives", "When something happens on GitHub",
  ]);
  expect(await evaluate(`${startupBox} === null`)).toBe(true);
  await select("Repeat", "Every month");
  expect(await openOverlap()).toBe(true);
  const panel = await evaluate("document.querySelector('[data-routine-editor-more]').innerText");
  expect(panel).toContain("Bot's current setup");
  await openOptions("Runs on");
  expect(await evaluate("[...document.querySelectorAll('[role=listbox] [role=option]')].map(option => option.textContent)")).toEqual(["Bot's current setup", "Boat-hosted agent"]);
  await evaluate("document.querySelector('[role=listbox] [aria-selected=true]').click()");
  expect(panel).toContain("including a self-hosted VPS");
  expect(await evaluate(`${startupBox}?.getAttribute("aria-checked")`), "Also run when Sagax starts").toBe("false");
  await evaluate(`${startupBox}.click()`);
  await expect.poll(() => evaluate(`${startupBox}.getAttribute("aria-checked")`)).toBe("true");
  expect(await evaluate(`document.querySelector('${pill(overlap)}').textContent`)).toBe("Skip this occurrence");
  await select(overlap, "Queue one run");
  await select("Day of the month", "Last day");
  // The field commits on blur. 14:15 is not the 09:00 default, so a fill that never leaves the field would save the wrong hour.
  await fill('input[data-schedule-time]', "14:15");
  await evaluate(`(() => { const field = document.querySelector('input[data-schedule-time]'); field.focus(); field.blur(); return field.value; })()`);
  await expect.poll(() => evaluate('document.querySelector("input[data-schedule-time]").getAttribute("data-value")')).toBe("14:15");
  await select("Time zone", "UTC");
  await expect.poll(() => evaluate('document.querySelectorAll(\'[aria-label="Next scheduled runs"] time\').length')).toBe(3);
  expect(await evaluate('document.querySelector("[data-routine-when-sentence]").textContent')).toBe("Monthly on the last day at 14:15 (UTC time)");
  expect(await evaluate('document.querySelector("[role=dialog]").innerText')).not.toMatch(/cron/i);
  await evaluate('document.querySelector(\'[aria-label="Next scheduled runs"]\').scrollIntoView({ block: "center" })');
  await ui("screenshot", "--out", `${fixture!.logPath}.schedule-monthly.png`);
  expect(await openOverlap()).toBe(true);
  await ui("screenshot", "--out", `${fixture!.logPath}.routine-overlap.png`);
  await select("Repeat", "Every year");
  await select("Month", "February"); await select("Day of the month", "31");
  await expect.poll(() => evaluate('document.querySelector("[role=alert]")?.textContent')).toContain("no upcoming runs");
  expect(await evaluate("[...document.querySelectorAll('button')].find(button => button.textContent === 'Schedule routine').disabled")).toBe(true);
  await select("Repeat", "Every month");
  await select("Day of the month", "Last day");
  await click("Schedule routine");
  await expect.poll(routines).toHaveLength(1);
  const monthly = (await routines())[0];
  expect(monthly).toMatchObject({ name: "Monthly close", overlap: "queue", runOnStartup: true, prompt: "Summarize this fixture only.", schedule: { type: "cron", expression: "15 14 L * *", timeZone: "UTC" } });
  await openRow(monthly.id);
  expect(await evaluate("document.querySelector('[data-schedule-frequency]').dataset.scheduleFrequency")).toBe("monthly");
  await evaluate("document.querySelector('[data-routine-page-tab=settings]').click()");
  expect(await openOverlap()).toBe(true);
  expect(await evaluate(`document.querySelector('${pill(overlap)}').textContent`)).toBe("Queue one run");
  expect(await evaluate(`${startupBox}?.getAttribute("aria-checked")`)).toBe("true");
  await select(overlap, "Skip this occurrence");
  await evaluate("document.querySelector('[data-routine-page-tab=overview]').click()");
  await select("Repeat", "Every year");
  await select("Month", "February"); await select("Day of the month", "29");
  await click("Save");
  await expect.poll(async () => (await routines()).find(routine => routine.id === monthly.id)?.schedule).toEqual({ type: "cron", expression: "15 14 29 2 *", timeZone: "UTC" });
  expect((await routines()).find(routine => routine.id === monthly.id)?.overlap).toBeUndefined();
  expect((await routines()).find(routine => routine.id === monthly.id)?.runOnStartup).toBe(true);

  await evaluate("document.querySelector('[data-editor-back]')?.click()");

  // The API models a bot-created arbitrary schedule. It opens under
  // Advanced, said in words, and editing only its title keeps it exactly.
  const customSchedule = { type: "cron", expression: "15 9-17/2 * * 1-5", timeZone: "America/New_York" };
  const response = await fetch(`${fixture.url}/api/routines`, { method: "POST", headers: { "content-type": "application/json", origin: fixture.url }, body: JSON.stringify({ name: "Business-hours report", prompt: "Use only the fixture.", botId: monthly.botId, enabled: false, runOn: "maus", schedule: customSchedule }) });
  expect(response.status).toBe(201);
  const custom = (await response.json()).routine;
  await expect.poll(() => evaluate(`document.querySelector('[data-routine-id="' + ${jsLiteral(custom.id)} + '"] [data-routine-paused]')?.textContent`)).toBe("Paused");
  await openRow(custom.id);
  expect(await evaluate("document.querySelector('[data-routine-toggle]')?.getAttribute('aria-label')")).toBe("Enable");
  expect(await evaluate("document.querySelector('[data-schedule-frequency]').dataset.scheduleFrequency")).toBe("advanced");
  expect(await evaluate('document.querySelector("[data-routine-when-sentence]").textContent')).toBe("Weekdays, every 2 hours, 9 AM to 5 PM, at :15 (New York time)");
  expect(await evaluate('document.querySelector("[role=dialog]").innerText')).not.toContain("9-17/2");
  await fill('input[placeholder="Add title"]', "Renamed report");
  await click("Save");
  await expect.poll(async () => (await routines()).find(routine => routine.id === custom.id)?.name).toBe("Renamed report");
  expect((await routines()).find(routine => routine.id === custom.id)?.schedule).toEqual(customSchedule);
  const browserConsole = await ui("console");
  expect((browserConsole.messages as Array<{ type: string }>).filter(message => message.type === "error")).toEqual([]);
  console.log(`Schedule UI evidence: ${fixture!.logPath}.schedule-monthly.png`);
}, 720_000);
