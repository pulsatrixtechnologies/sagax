#!/usr/bin/env -S node --experimental-strip-types
// Fluidity bench: how smoothly the real shell answers its main interactions,
// headless, on a disposable fixture (the verification server, its fake
// engine, synthetic bots and a long conversation). Never the person's app,
// never a visible window.
//
//   node --experimental-strip-types scripts/perf/fluidity-bench.ts --out DIR \
//     [--build prod|dev] [--rounds 3] [--turns 30] [--scenarios switch,scroll,...] [--explore]
//     [--layout sagax|claude|grok|dots] [--scheme dark|light]
//
// Per interaction, over the time it takes plus its settle:
//   frames     requestAnimationFrame deltas: mean, p95, max, frames dropped
//              against the page's own frame budget;
//   long tasks PerformanceObserver "longtask" (over 50 ms): count, max;
//   frame work the main thread's CPU time per frame it produced: p50, p95, max
//              and how many are over the 8.3 ms of a 120 Hz screen (see
//              frame-meter.ts: this browser ticks at 60 Hz whatever the screen);
//   processes  CPU of the renderer and of the graphics process, and the share
//              of the time the graphics chip worked for them (Apple graphics);
//   main CPU   the renderer main thread's CPU time (trace RunTask tdur): a
//              measure that holds on a busy machine, where wall times do not;
//   layouts    Layout and style recalculations, and the forced ones (run
//              synchronously inside script: a read after a write);
//   React      commits and the components each commit rendered (the
//              DevTools hook; render time only in a dev build).
// --build prod measures a production bundle (frames, tasks, CPU); --build
// dev the development bundle, for React's render times.
import { mkdirSync, writeFileSync } from "node:fs";
import { loadavg } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import type { AddressInfo } from "node:net";
import { chromium, type Browser, type Page } from "playwright";
import { build, createServer, preview } from "vite";

import { launchVerificationServer } from "../verification-server.ts";
import { fixtureApi, fixtureProxy, REPO_ROOT } from "../testing/preview-fixture.ts";
import { BENCH_KEYS, LAYOUT_SKINS } from "./bench-keys.ts";
import { frameWork, processMeter, type ProcessCost } from "./frame-meter.ts";

const { values: opts } = parseArgs({
  options: {
    out: { type: "string" },
    build: { type: "string", default: "prod" },
    rounds: { type: "string", default: "3" },
    turns: { type: "string", default: "30" },
    scenarios: { type: "string" },
    explore: { type: "boolean", default: false },
    "token-ms": { type: "string", default: "6" },
    layout: { type: "string", default: "sagax" },
    scheme: { type: "string", default: "dark" },
  },
});
const LAYOUT = opts.layout as keyof typeof LAYOUT_SKINS;
const SCHEME = opts.scheme === "light" ? "light" : "dark";
if (!(LAYOUT in LAYOUT_SKINS)) throw new Error(`--layout must be one of ${Object.keys(LAYOUT_SKINS).join(", ")}`);
if (!opts.out) throw new Error("usage: fluidity-bench.ts --out DIR [--build prod|dev] [--rounds N]");
const OUT = resolve(opts.out);
mkdirSync(OUT, { recursive: true });
const ROUNDS = Number(opts.rounds);
const DEV = opts.build === "dev";
const log = (...args: unknown[]) => console.error(`[${new Date().toISOString().slice(11, 19)}]`, ...args);

// A long, rich reply: headings, lists, a table, code. Streamed word by word.
const PARAGRAPH = "The nightly checks ran on every site. Two backups were retried and passed, the patch window closed on time, and the queue is back under its usual size. ";
const LONG_REPLY = [
  "## Morning summary",
  PARAGRAPH.repeat(3),
  "- Backups: all green after one retry\n- Patches: 14 applied, 1 deferred\n- Tickets: 9 open, 2 urgent\n- Alerts: down 12% over the week",
  "| Item | Status | Owner |\n|---|---|---|\n| Backup | ok | Ada |\n| Patch | pending | Wren |\n| Report | ok | Quill |\n| Audit | ok | Pepper |",
  "```ts\nexport function total(entries: number[]) {\n  return entries.reduce((sum, value) => sum + value, 0);\n}\n```",
  "### Next steps",
  PARAGRAPH.repeat(4),
  "1. Confirm the deferred patch\n2. Close the two urgent tickets\n3. Send the weekly report",
  PARAGRAPH.repeat(2),
].join("\n\n");

// ------------------------------------------------------------ fixture -----
type BenchApi = ReturnType<typeof fixtureApi>;
type BenchMessage = { id: string; role: string; kind?: string };
const MESSAGE_PAGE_SIZE = 200;

function isReply(message: BenchMessage): boolean {
  return (message.role === "bot" || message.role === "assistant") && (message.kind === "text" || message.kind === undefined);
}

async function threadMessages(api: BenchApi, thread: string): Promise<BenchMessage[]> {
  const body = await api("GET", `/api/threads/${thread}/messages?limit=${MESSAGE_PAGE_SIZE}`);
  return Array.isArray(body?.messages) ? body.messages : [];
}

/** Wait until a reply has landed and the thread is idle. A 202 can return
 * before the turn is marked busy, so the message list is the signal. */
async function waitForTurn(api: BenchApi, botId: string, thread: string, priorReplies: ReadonlySet<string>): Promise<void> {
  const deadline = Date.now() + 120_000;
  while (Date.now() < deadline) {
    const listed = await api("GET", "/api/bots?messages=0");
    const row = (listed.bots ?? []).find((bot: { id: string }) => bot.id === botId);
    const tasks = (row?.tasks ?? []) as Array<{ threadId?: string; busy?: boolean }>;
    const busy = row?.busy === true || tasks.some((task) => task.threadId === thread && task.busy === true);
    const messages = await threadMessages(api, thread);
    const answered = messages.some((message) => isReply(message) && !priorReplies.has(message.id));
    if (answered && !busy) return;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error("the reply did not finish");
}

function startFixture(signal: AbortSignal) {
  return launchVerificationServer({
    ...process.env,
    FAKE_CLAUDE_MODE: "voice",
    FAKE_CLAUDE_VOICE_REPLY: LONG_REPLY,
    FAKE_CLAUDE_TOKEN_MS: opts["token-ms"],
    FAKE_CLAUDE_FIRST_TOKEN_MS: "0",
    FAKE_CLAUDE_COLD_MS: "0",
  }, signal);
}

async function seedFixture(fixture: Awaited<ReturnType<typeof startFixture>>) {
  const url = fixture.info.url;
  const api = fixtureApi(url, { headers: { origin: url } });
  const bots: Record<string, { id: string; thread: string }> = {};
  for (const name of ["Ada", "Nimbus", "Wren", "Pepper", "Quill", "Juniper"]) {
    const { bot } = await api("POST", "/api/bots", { name });
    bots[name] = { id: bot.id, thread: bot.threadId };
  }
  let reportedFullPage = false;
  const say = async (name: string, text: string) => {
    const bot = bots[name]!;
    const priorMessages = await threadMessages(api, bot.thread);
    if (!reportedFullPage && priorMessages.length === MESSAGE_PAGE_SIZE) {
      reportedFullPage = true;
      log(`polling a full message page (${MESSAGE_PAGE_SIZE} rows)`);
    }
    const priorReplies = new Set(priorMessages.filter(isReply).map((message) => message.id));
    await api("POST", `/api/bots/${bot.id}/messages`, { threadId: bot.thread, text, singleStream: true });
    await waitForTurn(api, bot.id, bot.thread, priorReplies);
  };
  for (const name of Object.keys(bots)) if (name !== "Ada") await say(name, `Hello ${name}, what is on your plate today?`);
  const turns = Number(opts.turns);
  for (let turn = 0; turn < turns; turn++) {
    await say("Ada", `Please check lot ${turn + 1} and tell me what changed since the last check.`);
    if (turn % 10 === 0) log(`seeded ${turn}/${turns}`);
  }
  const terms = await api("GET", "/api/me/terms");
  if (terms?.current) await api("POST", "/api/me/terms", { version: terms.current });
  return { url, say };
}

// ------------------------------------------------------------ UI server ---
const HTML = (entry: string) => `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Fluidity bench</title></head><body><div id="root"></div><script>window.__sagaxUiHarness = true</script><script type="module" src="${entry}"></script></body></html>`;

async function startUi(fixtureUrl: string) {
  const benchDir = join(REPO_ROOT, "proof", "fluidity-bench");
  mkdirSync(benchDir, { recursive: true });
  writeFileSync(join(benchDir, "shell.html"), HTML("/scripts/testing/threads-preview.tsx"));
  const proxy = fixtureProxy(fixtureUrl);
  if (DEV) {
    const server = await createServer({ root: REPO_ROOT, envFile: false, logLevel: "error", server: { host: "127.0.0.1", port: 0, proxy } });
    await server.listen();
    const base = server.resolvedUrls!.local[0]!;
    return { shell: new URL("proof/fluidity-bench/shell.html", base).href, record: new URL("src/gallery/record-window.html?lang=en&scene=ticket", base).href, close: () => server.close() };
  }
  const outDir = join(OUT, "dist");
  log("building the production bundle");
  await build({
    root: REPO_ROOT,
    envFile: false,
    logLevel: "error",
    build: {
      outDir,
      emptyOutDir: true,
      reportCompressedSize: false,
      rollupOptions: { input: { shell: join(benchDir, "shell.html"), record: join(REPO_ROOT, "src/gallery/record-window.html") } },
    },
  });
  const server = await preview({ root: REPO_ROOT, envFile: false, logLevel: "error", build: { outDir }, preview: { host: "127.0.0.1", port: 0, proxy } });
  const port = (server.httpServer.address() as AddressInfo).port;
  const base = `http://127.0.0.1:${port}/`;
  return { shell: new URL("proof/fluidity-bench/shell.html", base).href, record: new URL("src/gallery/record-window.html?lang=en&scene=ticket", base).href, close: () => server.close() };
}

// ------------------------------------------------------------- in page ----
// Installed before the app: a frame recorder, the long-task observer and a
// minimal React DevTools hook that counts commits and rendered components.
function inPageHelper(walk: boolean) {
  type FiberType = { displayName?: string; name?: string; render?: FiberType; type?: FiberType } | string | null;
  type Fiber = { tag: number; flags: number; type: FiberType; child: Fiber | null; sibling: Fiber | null; alternate: Fiber | null; actualDuration?: number };
  const names = new Map<string, number>();
  const nameOf = (type: FiberType): string => {
    if (!type || typeof type === "string") return "?";
    return type.displayName || type.name || (type.render ? nameOf(type.render) : type.type ? nameOf(type.type) : "?");
  };
  const COMPONENT_TAGS = new Set([0, 1, 11, 14, 15]); // function, class, forwardRef, memo, simple memo
  const PERFORMED_WORK = 1;
  const state = { frames: [] as number[], running: false, longTasks: [] as Array<{ start: number; duration: number }>, commits: 0, rendered: 0, maxRendered: 0, renderMs: 0, maxRenderMs: 0, startedAt: 0 };
  try {
    new PerformanceObserver((list) => { for (const entry of list.getEntries()) state.longTasks.push({ start: entry.startTime, duration: entry.duration }); }).observe({ type: "longtask", buffered: false });
  } catch { /* no long task timing */ }
  const countRendered = (root: Fiber) => {
    let count = 0;
    const stack: Fiber[] = [root];
    while (stack.length) {
      const fiber = stack.pop()!;
      const previous = fiber.alternate;
      if (COMPONENT_TAGS.has(fiber.tag) && (previous === null || (fiber.flags & PERFORMED_WORK) === PERFORMED_WORK)) {
        count += 1;
        const name = nameOf(fiber.type);
        names.set(name, (names.get(name) ?? 0) + 1);
      }
      // an untouched subtree keeps its children: nothing under it rendered
      if (fiber.child && !(previous && previous.child === fiber.child)) stack.push(fiber.child);
      if (fiber.sibling) stack.push(fiber.sibling);
    }
    return count;
  };
  const renderers = new Map<number, unknown>();
  (window as unknown as { __REACT_DEVTOOLS_GLOBAL_HOOK__: unknown }).__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
    renderers,
    supportsFiber: true,
    isDisabled: false,
    inject(renderer: unknown) { const id = renderers.size + 1; renderers.set(id, renderer); return id; },
    onScheduleFiberRoot() {},
    onCommitFiberRoot(_id: number, root: { current: Fiber }) {
      if (!state.running) return;
      state.commits += 1;
      if (!walk) return;
      const rendered = countRendered(root.current);
      state.rendered += rendered;
      state.maxRendered = Math.max(state.maxRendered, rendered);
      const ms = root.current.actualDuration ?? 0;
      state.renderMs += ms;
      state.maxRenderMs = Math.max(state.maxRenderMs, ms);
    },
    onCommitFiberUnmount() {},
    onPostCommitFiberRoot() {},
    checkDCE() {},
  };
  const tick = (time: number) => {
    if (!state.running) return;
    state.frames.push(time);
    requestAnimationFrame(tick);
  };
  (window as unknown as { __fl: unknown }).__fl = {
    start(still: boolean) {
      names.clear();
      Object.assign(state, { frames: [], commits: 0, rendered: 0, maxRendered: 0, renderMs: 0, maxRenderMs: 0, running: true, startedAt: performance.now() });
      if (!still) requestAnimationFrame(tick);
    },
    stop() {
      state.running = false;
      const gaps = state.frames.slice(1).map((time, i) => time - state.frames[i]!);
      const sorted = [...gaps].sort((a, b) => a - b);
      const budget = sorted[Math.floor(sorted.length / 2)] ?? 16.7;
      const dropped = gaps.reduce((sum, gap) => sum + Math.max(0, Math.round(gap / budget) - 1), 0);
      const tasks = state.longTasks.filter((task) => task.start + task.duration >= state.startedAt);
      return {
        frames: state.frames.length,
        budgetMs: budget,
        meanMs: gaps.length ? gaps.reduce((a, b) => a + b, 0) / gaps.length : 0,
        p95Ms: sorted[Math.floor(sorted.length * 0.95)] ?? 0,
        maxMs: sorted.at(-1) ?? 0,
        dropped,
        longTasks: tasks.length,
        longTaskMaxMs: tasks.reduce((max, task) => Math.max(max, task.duration), 0),
        commits: state.commits,
        rendered: state.rendered,
        maxRendered: state.maxRendered,
        renderMs: state.renderMs,
        maxRenderMs: state.maxRenderMs,
        ...(walk ? { topRendered: [...names.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([name, n]) => `${name}:${n}`).join(" ") } : {}),
      };
    },
  };
}

// ------------------------------------------------------------- trace ------
const CATEGORIES = ["toplevel", "devtools.timeline", "disabled-by-default-devtools.timeline", "v8.execute", "blink.user_timing"];
const SCRIPT_EVENTS = new Set(["FunctionCall", "EventDispatch", "TimerFire", "FireAnimationFrame", "EvaluateScript", "v8.callFunction", "RunMicrotasks", "FireIdleCallback", "v8.run"]);
type CallFrame = { functionName?: string; url?: string; lineNumber?: number };
type TraceEvent = { name: string; ph: string; pid: number; tid: number; ts: number; dur?: number; tdur?: number; args?: { name?: string; elementCount?: number; data?: CallFrame & { type?: string; stackTrace?: CallFrame[] }; beginData?: { stackTrace?: CallFrame[]; dirtyObjects?: number; totalObjects?: number }; endData?: { layoutRoots?: Array<{ depth?: number }> } } };
const frameName = (frame: CallFrame | undefined) => frame ? `${frame.functionName || "(anonymous)"}@${(frame.url ?? "").split("/").pop()?.split("?")[0]}:${(frame.lineNumber ?? 0) + 1}` : "?";

function analyzeTrace(buffer: Buffer) {
  const parsed = JSON.parse(buffer.toString("utf8")) as { traceEvents?: TraceEvent[] } | TraceEvent[];
  const events = Array.isArray(parsed) ? parsed : parsed.traceEvents ?? [];
  const mains = new Set(events.filter((e) => e.ph === "M" && e.name === "thread_name" && e.args?.name === "CrRendererMain").map((e) => `${e.pid}:${e.tid}`));
  const busy = new Map<string, number>();
  for (const event of events) {
    const key = `${event.pid}:${event.tid}`;
    if (event.name === "RunTask" && event.ph === "X" && mains.has(key)) busy.set(key, (busy.get(key) ?? 0) + (event.dur ?? 0));
  }
  const main = [...busy.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
  const on = events.filter((e) => `${e.pid}:${e.tid}` === main && e.ph === "X");
  const tasks = on.filter((e) => e.name === "RunTask");
  const scripts = on.filter((e) => SCRIPT_EVENTS.has(e.name)).sort((a, b) => a.ts - b.ts);
  const inScript = (event: TraceEvent) => scripts.some((s) => s.ts <= event.ts && event.ts + (event.dur ?? 0) <= s.ts + (s.dur ?? 0));
  // who forced it: the layout's own stack when the trace has it, else the innermost script around it
  const culprit = (event: TraceEvent) => {
    const stack = event.args?.beginData?.stackTrace ?? event.args?.data?.stackTrace;
    if (stack?.length) return frameName(stack[0]);
    const around = scripts.filter((s) => s.ts <= event.ts && event.ts + (event.dur ?? 0) <= s.ts + (s.dur ?? 0)).at(-1);
    const data = around?.args?.data;
    return data?.type ? `event:${data.type}` : frameName(data);
  };
  const tally = (list: TraceEvent[]) => {
    const counts = new Map<string, { n: number; us: number }>();
    for (const event of list) {
      const key = culprit(event);
      const entry = counts.get(key) ?? { n: 0, us: 0 };
      entry.n += 1;
      entry.us += event.tdur ?? event.dur ?? 0;
      counts.set(key, entry);
    }
    return [...counts.entries()].sort((a, b) => b[1].us - a[1].us).slice(0, 6).map(([key, { n, us }]) => `${key} x${n} ${Math.round(us / 1000)}ms`).join(" | ");
  };
  const layouts = on.filter((e) => e.name === "Layout");
  const styles = on.filter((e) => e.name === "UpdateLayoutTree");
  const paints = on.filter((e) => e.name === "Paint");
  const ms = (us: number) => Math.round(us / 100) / 10;
  const sum = (list: TraceEvent[], key: "dur" | "tdur") => list.reduce((total, e) => total + (e[key] ?? e.dur ?? 0), 0);
  const forcedLayouts = layouts.filter(inScript);
  const forcedStyles = styles.filter(inScript);
  return {
    frameWork: frameWork(on),
    mainCpuMs: ms(sum(tasks, "tdur")),
    mainWallMs: ms(sum(tasks, "dur")),
    longestTaskMs: ms(Math.max(0, ...tasks.map((t) => t.dur ?? 0))),
    longestTaskCpuMs: ms(Math.max(0, ...tasks.map((t) => t.tdur ?? t.dur ?? 0))),
    tasksOver50Cpu: tasks.filter((t) => (t.tdur ?? t.dur ?? 0) > 50_000).length,
    layouts: layouts.length,
    layoutCpuMs: ms(sum(layouts, "tdur")),
    forcedLayouts: forcedLayouts.length,
    forcedLayoutCpuMs: ms(sum(forcedLayouts, "tdur")),
    styleRecalcs: styles.length,
    // how many elements were restyled: a count the load of the machine does not move
    styleElements: styles.reduce((total, e) => total + (e.args?.elementCount ?? 0), 0),
    styleCpuMs: ms(sum(styles, "tdur")),
    forcedStyles: forcedStyles.length,
    paints: paints.length,
    paintCpuMs: ms(sum(paints, "tdur")),
    forcedBy: tally([...forcedLayouts, ...forcedStyles]),
    // how much a forced layout had to lay out: the median of its objects (dirty / total)
    forcedLayoutObjects: (() => {
      const median = (list: number[]) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)] ?? 0;
      const depth = median(forcedLayouts.map((e) => Math.min(...(e.args?.endData?.layoutRoots ?? []).map((root) => root.depth ?? 0))));
      return `${median(forcedLayouts.map((e) => e.args?.beginData?.dirtyObjects ?? 0))}/${median(forcedLayouts.map((e) => e.args?.beginData?.totalObjects ?? 0))} root depth ${depth}`;
    })(),
    invalidatedBy: (() => {
      const counts = new Map<string, number>();
      for (const event of events) {
        if (`${event.pid}:${event.tid}` !== main || (event.name !== "ScheduleStyleRecalculation" && event.name !== "InvalidateLayout")) continue;
        const key = `${event.name === "InvalidateLayout" ? "layout" : "style"} ${frameName(event.args?.data?.stackTrace?.[0])}`;
        counts.set(key, (counts.get(key) ?? 0) + 1);
      }
      return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([key, n]) => `${key} x${n}`).join(" | ");
    })(),
  };
}

// ----------------------------------------------------------- scenarios ----
type Context = { page: Page; recordPage: Page; ui: { shell: string; record: string }; fixture: Awaited<ReturnType<typeof seedFixture>> };
type Scenario = { name: string; label: string; page?: "record"; /** Nothing should move: the frame recorder would itself draw every frame. */ still?: boolean; prepare?: (c: Context) => Promise<void>; run: (c: Context) => Promise<void>; reset?: (c: Context) => Promise<void> };

const settle = (page: Page, ms = 400) => page.waitForTimeout(ms);
const transcript = (page: Page) => page.locator('[role="log"]').first();
const row = (page: Page, name: string) => page.getByRole("button", { name: `Rename ${name}`, exact: true }).first();
async function openBot(page: Page, name: string) {
  // the layouts without the bots sidebar list conversations by their first words
  if (await row(page, name).count()) await row(page, name).click();
  else {
    const recents = page.getByRole("button", { name: /^Recents/ }).first();
    if (await recents.count() && await recents.getAttribute("aria-expanded") !== "true") { await recents.click(); await settle(page, 800); }
    await page.getByRole("button", { name: name === "Ada" ? /^(?!Actions).*check lot 1 / : new RegExp(`^(?!Actions).*Hello ${name}`) }).first().click();
  }
  await page.waitForFunction((bot) => {
    const log = document.querySelector(`[role="log"][aria-label="Conversation with ${bot}"]`);
    return Boolean(log && (log.textContent ?? "").length > 200);
  }, name, { timeout: 20_000 });
}
async function escapeAll(page: Page) {
  for (let i = 0; i < 3; i++) { await page.keyboard.press("Escape"); await page.waitForTimeout(80); }
}
async function openAccountMenu(page: Page) {
  await page.getByRole("button", { name: "You", exact: true }).click();
  await page.getByRole("menu").first().waitFor({ state: "visible", timeout: 10_000 });
}

/** Point away from everything that follows the pointer. */
const pointAway = (page: Page) => page.mouse.move(1000, 420);
const field = (page: Page) => page.locator("textarea:not([aria-hidden])").first();

const SCENARIOS: Scenario[] = [
  {
    name: "idle", label: "Nobody touches the app (long conversation open)", still: true,
    prepare: async ({ page }) => { await openBot(page, "Ada"); await pointAway(page); await settle(page, 2_500); },
    run: async ({ page }) => settle(page, 10_000),
  },
  {
    name: "hover", label: "Move the pointer down the sidebar",
    prepare: async ({ page }) => { await openBot(page, "Ada"); await settle(page); },
    run: async ({ page }) => { for (let i = 0; i < 90; i++) { await page.mouse.move(60 + (i % 20) * 8, 80 + i * 6); await page.waitForTimeout(16); } },
    reset: async ({ page }) => pointAway(page),
  },
  {
    name: "draft", label: "Type in a message box of two lines (long conversation)",
    prepare: async ({ page }) => {
      await openBot(page, "Ada");
      await field(page).fill("Can you also check the patch window for the two sites that were late last week, then write to the client and tell me what is left to do before noon? And");
      await field(page).click();
      await page.keyboard.press("End");
      await settle(page, 600);
    },
    run: async ({ page }) => { await page.keyboard.type(" one more thing before you go, please, thank you", { delay: 40 }); await settle(page, 300); },
    reset: async ({ page }) => field(page).fill(""),
  },
  {
    name: "palette", label: "Open and close the search",
    prepare: async ({ page }) => { await openBot(page, "Ada"); await settle(page); },
    run: async ({ page }) => { for (let i = 0; i < 2; i++) { await page.keyboard.press("Meta+k"); await settle(page, 500); await page.keyboard.press("Escape"); await settle(page, 500); } },
    reset: async ({ page }) => escapeAll(page),
  },
  {
    name: "panel", label: "Open and close the bot panel",
    prepare: async ({ page }) => { await openBot(page, "Ada"); await settle(page); },
    run: async ({ page }) => {
      await page.getByRole("button", { name: "Open the bot panel" }).first().click();
      await settle(page, 700);
      await page.getByRole("button", { name: /^Close the bot panel|^Close$/ }).first().click();
      await settle(page, 700);
    },
    reset: async ({ page }) => escapeAll(page),
  },
  {
    name: "plus", label: "Open and close the + menu",
    prepare: async ({ page }) => { await openBot(page, "Ada"); await settle(page); },
    run: async ({ page }) => { for (let i = 0; i < 2; i++) { await page.getByRole("button", { name: "Composer actions" }).first().click(); await settle(page, 400); await page.keyboard.press("Escape"); await settle(page, 400); } },
    reset: async ({ page }) => escapeAll(page),
  },
  {
    name: "switch", label: "Open and switch conversations",
    prepare: async ({ page }) => openBot(page, "Nimbus"),
    run: async ({ page }) => { await openBot(page, "Ada"); await settle(page); await openBot(page, "Wren"); await settle(page); await openBot(page, "Ada"); await settle(page, 600); },
  },
  {
    name: "scroll", label: "Scroll a long transcript",
    prepare: async ({ page }) => { await openBot(page, "Ada"); await settle(page, 600); await transcript(page).hover(); },
    run: async ({ page }) => {
      for (let i = 0; i < 40; i++) { await page.mouse.wheel(0, -360); await page.waitForTimeout(16); }
      for (let i = 0; i < 40; i++) { await page.mouse.wheel(0, 360); await page.waitForTimeout(16); }
      await settle(page, 300);
    },
  },
  {
    name: "stream", label: "Stream a long reply (long conversation)",
    prepare: async ({ page }) => { await openBot(page, "Ada"); await settle(page, 600); },
    run: async ({ page, fixture }) => {
      await fixture.say("Ada", "One more check, please.");
      await settle(page, 500);
    },
  },
  {
    name: "sidebar", label: "Collapse and expand the sidebar",
    prepare: async ({ page }) => { await openBot(page, "Ada"); await settle(page); },
    run: async ({ page }) => {
      for (let i = 0; i < 2; i++) {
        await page.getByRole("button", { name: "Collapse sidebar" }).first().click(); await settle(page, 500);
        await page.getByRole("button", { name: "Expand sidebar" }).first().click(); await settle(page, 500);
      }
    },
  },
  {
    name: "menu", label: "Open and close the account menu",
    run: async ({ page }) => { for (let i = 0; i < 2; i++) { await openAccountMenu(page); await settle(page, 350); await page.keyboard.press("Escape"); await settle(page, 350); } },
    reset: async ({ page }) => escapeAll(page),
  },
  {
    name: "modal", label: "Open and close Settings",
    run: async ({ page }) => {
      await openAccountMenu(page);
      await page.getByRole("menuitem", { name: /^Settings/ }).first().click();
      await page.getByRole("dialog").first().waitFor({ state: "visible", timeout: 10_000 });
      await settle(page, 600);
      await page.keyboard.press("Escape");
      await settle(page, 600);
    },
    reset: async ({ page }) => escapeAll(page),
  },
  {
    name: "inbox", label: "Open the Inbox and come back",
    run: async ({ page }) => {
      await openAccountMenu(page);
      await page.getByRole("menuitem", { name: /^Inbox/ }).first().click();
      await settle(page, 800);
      await escapeAll(page);
      await openBot(page, "Ada");
      await settle(page, 500);
    },
    reset: async ({ page }) => escapeAll(page),
  },
  {
    name: "page", label: "Open a page (Achievements) and come back",
    run: async ({ page }) => {
      await page.getByRole("button", { name: /Open achievements/ }).first().click();
      await settle(page, 800);
      await openBot(page, "Ada");
      await settle(page, 500);
    },
  },
  {
    name: "record", label: "Open and close the record window", page: "record",
    run: async ({ recordPage }) => {
      await recordPage.locator("[data-record-link]").first().click();
      const win = recordPage.locator("[data-record-window]").first();
      await win.waitFor({ state: "visible", timeout: 10_000 });
      await settle(recordPage, 600);
      await win.getByRole("button", { name: /close/i }).first().click();
      await win.waitFor({ state: "hidden", timeout: 10_000 });
      await settle(recordPage, 500);
    },
  },
  {
    name: "typing", label: "Type in the composer (long conversation)",
    prepare: async ({ page }) => { await openBot(page, "Ada"); await settle(page, 600); await page.locator("textarea").first().click(); },
    run: async ({ page }) => {
      await page.keyboard.type("Can you also check the patch window for the two sites that were late last week?", { delay: 35 });
      await settle(page, 300);
    },
    reset: async ({ page }) => { await page.locator("textarea").first().fill(""); },
  },
];

// --------------------------------------------------------------- main -----
// The achievement toasts are not the subject.
async function dismissToasts(page: Page) {
  for (let tries = 0; tries < 6; tries++) {
    const closed = await page.evaluate(() => { const close = document.querySelector<HTMLButtonElement>(".achievement-toast-close"); close?.click(); return Boolean(close); });
    if (!closed) break;
    await page.waitForTimeout(300);
  }
}

async function newPage(browser: Browser, url: string, walk: boolean) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, colorScheme: SCHEME, reducedMotion: "no-preference" });
  await context.addInitScript((entries: Array<[string, string]>) => {
    for (const [key, value] of entries) localStorage.setItem(key, value);
  }, [
    [BENCH_KEYS.showThreads, "0"], [BENCH_KEYS.language, "en"], [BENCH_KEYS.interfaceMode, "advanced"],
    [BENCH_KEYS.interfaceLayout, LAYOUT], [BENCH_KEYS.skin, LAYOUT_SKINS[LAYOUT][SCHEME === "light" ? 1 : 0]],
  ] as Array<[string, string]>);
  await context.addInitScript(inPageHelper, walk);
  const page = await context.newPage();
  await page.goto(url, { waitUntil: "load", timeout: 300_000 });
  return page;
}

async function main() {
  log("starting the fixture");
  const startup = new AbortController();
  let server: Awaited<ReturnType<typeof startFixture>> | undefined;
  let ui: Awaited<ReturnType<typeof startUi>> | undefined;
  let browser: Browser | undefined;
  let closing: Promise<void> | undefined;
  const close = () => closing ??= (async () => {
    try {
      await browser?.close();
    } finally {
      try { await ui?.close(); } finally { await server?.close(); }
    }
  })();
  const stop = () => {
    startup.abort();
    process.exitCode = 130;
    if (server) void close().finally(() => process.exit(130));
  };
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
  try {
    server = await startFixture(startup.signal);
    const fixture = await seedFixture(server);
    ui = await startUi(fixture.url);
    browser = await chromium.launch({ channel: "chrome", headless: true });
    const page = await newPage(browser, ui.shell, DEV);
    await page.waitForSelector("textarea", { timeout: 300_000 });
    await page.waitForTimeout(1_500);
    await dismissToasts(page);
    if (opts.explore) {
      writeFileSync(join(OUT, "explore.yml"), await page.locator("body").ariaSnapshot());
      await page.getByRole("button", { name: "You", exact: true }).click();
      await page.waitForTimeout(800);
      writeFileSync(join(OUT, "explore-menu.yml"), await page.locator("body").ariaSnapshot());
      await page.screenshot({ path: join(OUT, "explore-menu.png") });
      await page.keyboard.press("Escape");
      await page.screenshot({ path: join(OUT, "explore.png") });
      log("explore written");
      return;
    }
    const recordPage = await newPage(browser, ui.record, DEV);
    await recordPage.waitForTimeout(1_500);
    const context: Context = { page, recordPage, ui, fixture };
    const processes = await browser.newBrowserCDPSession();
    const meters = new Map<Page, Awaited<ReturnType<typeof processMeter>>>();
    for (const measured of [page, recordPage]) {
      meters.set(measured, await processMeter(processes, () => measured.evaluate(() => { const from = performance.now(); while (performance.now() - from < 250); })));
    }
    const wanted = opts.scenarios ? new Set(opts.scenarios.split(",")) : null;
    const results: Record<string, unknown[]> = {};
    let failed = false;
    for (const scenario of SCENARIOS) {
      if (wanted && !wanted.has(scenario.name)) continue;
      const target = scenario.page === "record" ? recordPage : page;
      results[scenario.name] = [];
      for (let round = 0; round < ROUNDS; round++) {
        try {
          await dismissToasts(target);
          await scenario.prepare?.(context);
          await target.waitForTimeout(300);
          await browser.startTracing(target, { categories: CATEGORIES });
          await target.evaluate((still) => (window as unknown as { __fl: { start(still: boolean): void } }).__fl.start(still), scenario.still === true);
          const started = Date.now();
          const cost: ProcessCost = await meters.get(target)!(() => scenario.run(context));
          const wallMs = Date.now() - started;
          const frames = await target.evaluate(() => (window as unknown as { __fl: { stop(): unknown } }).__fl.stop());
          const trace = analyzeTrace(await browser.stopTracing());
          results[scenario.name]!.push({ wallMs, load: Math.round(loadavg()[0]! * 10) / 10, ...cost, ...(frames as object), ...trace });
          log(scenario.name, round, JSON.stringify({ wallMs, load: Math.round(loadavg()[0]! * 10) / 10, ...cost, ...(frames as object), ...trace }));
        } catch (error) {
          failed = true;
          log(scenario.name, round, "failed", (error as Error).message.split("\n")[0]);
          try { await browser.stopTracing(); } catch { /* not tracing */ }
          await target.screenshot({ path: join(OUT, `${scenario.name}-${round}-failed.png`) }).catch(() => {});
          results[scenario.name]!.push({ failed: (error as Error).message.split("\n")[0] });
        }
        await scenario.reset?.(context);
      }
    }
    writeFileSync(join(OUT, `results-${opts.build}.json`), JSON.stringify({ build: opts.build, layout: LAYOUT, scheme: SCHEME, rounds: ROUNDS, turns: Number(opts.turns), at: new Date().toISOString(), results }, null, 2));
    log("written", join(OUT, `results-${opts.build}.json`));
    if (failed) process.exitCode = 1;
  } catch (error) {
    if (!startup.signal.aborted) throw error;
  } finally {
    process.removeListener("SIGTERM", stop);
    process.removeListener("SIGINT", stop);
    await close();
  }
}

await main();
