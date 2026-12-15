import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import test from "node:test";
import { macCardOptions, permissionCard } from "./quick-bar-card.mjs";
import { quickBarPermissions } from "./quick-bar-permission.mjs";

function setup(t, overrides = {}, initial) {
  const calls = [];
  const grants = new Set();
  const lists = quickBarPermissions("darwin", "27.1");
  const options = {
    lists, icon: "icon", bundle: "/Applications/Example.app",
    ask: () => calls.push("ask"),
    status: id => grants.has(id) ? "granted" : "denied",
    open: async (...args) => calls.push(args),
    relaunch: () => calls.push("relaunch"),
    ...overrides,
  };
  const card = permissionCard(options, { startDrag: data => calls.push(data) }, () => {}, initial);
  t.after(card.dispose);
  return { ...card, calls, grants, lists };
}

test("nothing opens before Allow, then only the system list and the main process bundle are used", t => {
  const { act, view, calls, lists } = setup(t);
  for (const action of ["allow", "drag", "screen", "relaunch", "pick", "retry", "drag"]) act(action);
  assert.equal(view().state, "before");
  assert.deepEqual(calls, []);
  act("allow");
  assert.equal(view().list, "deviceControl");
  act("drag");
  assert.deepEqual(calls, ["ask", ["accessibility", lists[0].pane], { file: "/Applications/Example.app", icon: "icon" }]);
  assert.equal(view().needs, true);
  act("dismiss");
  assert.equal(view().state, "closed");
  act("allow");
  assert.equal(calls.filter(call => call === "ask").length, 1);
  act("screen");
  assert.deepEqual(calls.at(-1), ["screen", lists[1].pane]);
  act("relaunch");
  assert.equal(calls.at(-1), "relaunch");
  assert.equal(view().needs, true);
});

test("only confirmed grants advance the two pages and offer a restart", t => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const { act, view, grants, calls, dispose } = setup(t);
  act("pick");
  act("allow");
  t.mock.timers.tick(1000);
  assert.equal(view().state, "accessibility");
  grants.add("accessibility");
  t.mock.timers.tick(1000);
  assert.equal(view().state, "screen");
  grants.add("screen");
  t.mock.timers.tick(1000);
  assert.equal(view().state, "granted");
  assert.equal(view().relaunch, true);
  act("relaunch");
  assert.equal(calls.at(-1), "relaunch");
  dispose();
  act("pick");
  assert.equal(view().state, "granted");
});

test("a failed link or missing drag still permits retry, skipping granted lists", async t => {
  let attempts = 0;
  const { act, view, grants } = setup(t, { bundle: null, open: async () => { if (++attempts === 1) throw Error(); } });
  grants.add("accessibility");
  act("pick");
  act("allow");
  await Promise.resolve();
  assert.equal(view().failed, true);
  assert.equal(view().drag, false);
  assert.equal(view().state, "screen");
  act("retry");
  assert.equal(attempts, 2);
  assert.equal(view().failed, false);
  act("dismiss");
  act("dismiss");
  assert.equal(view().state, "entry");
});

test("returning rechecks both grants without another prompt or a restart loop", t => {
  const ready = setup(t, { status: () => "granted" }, "resume");
  assert.equal(ready.view().state, "granted");
  assert.equal(ready.view().relaunch, false);
  ready.act("relaunch");
  assert.deepEqual(ready.calls, []);
  const refused = setup(t, {}, "resume");
  assert.equal(refused.view().state, "closed");
  assert.deepEqual(refused.calls, []);
});

test("only supported Macs get the system prompt and the restart flag is consumed once", () => {
  const calls = [];
  const deps = { app: { isPackaged: true }, systemPreferences: {
    isTrustedAccessibilityClient: prompt => calls.push(prompt),
  }, relaunch: () => calls.push("restart") };
  const runtime = {
    platform: "darwin", argv: ["app"], execPath: "/Applications/Example.app/Contents/MacOS/Example",
    getSystemVersion: () => "27.3",
  };
  assert.equal(macCardOptions(deps, { ...runtime, mas: true }), undefined);
  assert.equal(macCardOptions(deps, { ...runtime, platform: "linux" }), undefined);
  const options = macCardOptions(deps, runtime);
  assert.equal(options.resume, false);
  assert.equal(options.lists[0].list, "override");
  assert.equal(options.bundle, "/Applications/Example.app");
  assert.deepEqual(calls, []);
  options.ask();
  options.relaunch();
  assert.deepEqual(calls, [true, "restart"]);
  assert.equal(macCardOptions(deps, runtime).resume, true);
  assert.equal(macCardOptions(deps, runtime).resume, false);
  assert.deepEqual(runtime.argv, ["app"]);
});

// The pick session and the native reader ship before anything starts them,
// so the entry follows the starter the app passes and not the files of the build.
test("the pick entry needs a wired pick starter, whatever is granted", t => {
  const runtime = { platform: "darwin", argv: [], getSystemVersion: () => "27.1" };
  for (const pick of [undefined, () => {}]) {
    const options = macCardOptions({ app: { isPackaged: false }, pick }, runtime);
    const card = setup(t, { canPick: options.canPick });
    assert.equal(card.view().canPick, Boolean(pick));
    card.grants.add("screen");
    card.grants.add("accessibility");
    assert.equal(card.view().canPick, Boolean(pick));
  }
});

test("system permission explanations cover picking and bot control", () => {
  const config = readFileSync(new URL("../electron-builder.yml", import.meta.url), "utf8");
  assert.match(config, /NSAccessibilityUsageDescription: .*select.*bot.*control/i);
  assert.match(config, /NSScreenCaptureUsageDescription: .*area.*bot.*see/i);
});

test("a press on the entry starts the pick with the bar's page once both grants are on, the Settings guide never does", t => {
  const started = [];
  const { act, view, grants } = setup(t, { canPick: true, pick: contents => started.push(contents) });
  act("pick");
  assert.equal(view().state, "before");
  assert.deepEqual(started, []);
  grants.add("accessibility");
  grants.add("screen");
  act("guide");
  assert.equal(view().state, "granted");
  assert.deepEqual(started, []);
  act("pick");
  assert.equal(view().state, "entry");
  assert.equal(started.length, 1);
  assert.equal(typeof started[0].startDrag, "function");
});
