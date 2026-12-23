import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";
import { createPickSession } from "./quick-bar-pick.mjs";
import { createReadChannel } from "./quick-bar-read-channel.mjs";

const point = { x: 10, y: 10 };
const end = { x: 50, y: 50 };
const gesture = { isTrusted: true };
const item = { app: "Example", title: "Note", text: "selected", role: "AXTextArea", frame: point };

function fixture(value = item) {
  const target = { kind: "privateBot", account: "a", viewer: "ada", botId: "wren", threadId: "home", revision: 1 };
  const events = [];
  const worker = new EventEmitter();
  worker.postMessage = request => {
    events.push(request);
    queueMicrotask(() => worker.emit("message", JSON.stringify(value)));
  };
  worker.terminate = () => events.push("terminated");
  const native = { trusted: () => true, secure: () => false };
  const size = { width: 100, height: 100 };
  const thumbnail = {
    isEmpty: () => false, getSize: () => size,
    crop(rect) {
      events.push(rect);
      return { toPNG: () => Buffer.from("crop") };
    },
  };
  const deps = {
    platform: "darwin", currentTarget: () => target,
    load: () => { events.push("load"); return native; },
    createChannel: () => createReadChannel(() => worker),
    onPick: (to, pick) => events.push({ to, pick }),
    onClose: reason => events.push(reason),
    screen: { getDisplayNearestPoint: () => ({ id: 1, bounds: { x: 0, y: 0 }, size, scaleFactor: 1 }) },
    systemPreferences: { getMediaAccessStatus: () => "granted" },
    desktopCapturer: { async getSources() {
      events.push("capture");
      return [{ display_id: "1", thumbnail }];
    } },
  };
  const session = createPickSession(deps);
  return { deps, events, worker, native, target, session, open: (mode = "chat") => session.userAction(gesture, mode) };
}

test("only a personal gesture in a private Mac conversation loads the reader", () => {
  const { session, open, target, deps, events } = fixture();
  assert.equal(createPickSession({ ...deps, platform: "win32" }), null);
  assert.equal(session.userAction({ isTrusted: false }, "chat"), null);
  assert.equal(open("bot"), null);
  target.kind = "room";
  assert.equal(open(), null);
  target.kind = "privateBot";
  target.roomId = "shared";
  assert.equal(open(), null);
  assert.deepEqual(events, []);
});

test("chat and voice deliver only the chosen fields once to the original conversation", async () => {
  for (const [mode, kind] of [["voice", "selection"], ["chat", "element"]]) {
    const { open, events, target } = fixture({ ...item, icon: "YQ==" });
    const pick = open(mode);
    assert.deepEqual(await pick.hover(point), { role: item.role, frame: point });
    await Promise.all([pick[kind](point), pick.selection()]);
    await pick.element(point);
    const { kind: _kind, ...to } = target;
    const value = { kind, app: item.app, icon: "YQ==", text: item.text };
    if (kind === "element") value.title = item.title;
    assert.deepEqual(events.slice(3), [{ to, pick: value }, "terminated", "picked"]);
  }
});

test("with the add key held, each pick is delivered and the session stays open for the next one", async () => {
  const { open, events, target } = fixture();
  const pick = open();
  assert.deepEqual(await pick.source(point), { app: item.app, title: item.title });
  await pick.element(point, true);
  await pick.element(point, true);
  const { kind: _kind, ...to } = target;
  const value = { kind: "element", app: item.app, title: item.title, text: item.text };
  assert.deepEqual(events.filter(event => event.pick), [{ to, pick: value }, { to, pick: value }]);
  assert.ok(!events.includes("picked") && !events.includes("terminated"));
  // A plain click takes one more and ends the pick, as before.
  await pick.element(point);
  assert.equal(events.filter(event => event.pick).length, 3);
  assert.deepEqual(events.slice(-2), ["terminated", "picked"]);
  assert.equal(await pick.source(point), null);
});

test("a held pick with nothing to read ends the pick and says so", async () => {
  const { open, events, worker } = fixture();
  worker.postMessage = request => {
    events.push(request);
    queueMicrotask(() => worker.emit("message", JSON.stringify({ ...item, title: "", text: "" })));
  };
  await open().element(point, true);
  assert.deepEqual(events.slice(-2), ["terminated", "unavailable"]);
});

test("mouse-up can race the source read and delivers only a cropped PNG and app", async () => {
  const { open, events } = fixture();
  const pick = open();
  pick.startRegion(point);
  await pick.finishRegion(end);
  assert.deepEqual(events[3], { ...point, width: 40, height: 40 });
  assert.deepEqual(events[4].pick, { kind: "region", app: item.app, png: Buffer.from("crop") });
  assert.equal(events.at(-1), "picked");
});

test("Escape, cancellation, replacement and inactivity revoke the session", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const reason of ["escape", "cancel", "replace", "idle"]) {
    const { open, events } = fixture();
    const pick = open();
    if (reason === "escape") pick.keyDown("Escape");
    if (reason === "cancel") pick.cancel();
    if (reason === "replace") open().cancel();
    if (reason === "idle") {
      t.mock.timers.tick(14000);
      pick.activity();
      t.mock.timers.tick(14000);
      assert.deepEqual(events, ["load"]);
      t.mock.timers.tick(1000);
    }
    await pick.selection();
    assert.equal(events.at(-1), reason === "idle" ? "idle" : "cancelled");
  }
});

test("a frozen app times out without blocking the event loop or accepting a late reply", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { open, worker, events } = fixture();
  worker.postMessage = () => {};
  const pending = open().element(point);
  t.mock.timers.tick(750);
  await pending;
  worker.emit("message", JSON.stringify(item));
  assert.deepEqual(events, ["load", "terminated", "timeout"]);
});

test("secure input explains all refusals including a change during capture", async () => {
  for (const kind of ["hover", "selection", "element", "region", "during"]) {
    const { open, native, events, deps } = fixture();
    native.secure = () => kind !== "during";
    const capture = deps.desktopCapturer.getSources;
    deps.desktopCapturer.getSources = () => {
      native.secure = () => true;
      return capture();
    };
    const pick = open();
    if (kind === "region" || kind === "during") {
      pick.startRegion(point);
      await pick.finishRegion(end);
    } else await pick[kind](point);
    assert.equal(events.at(-1), "secure");
    assert.equal(events.includes("capture"), kind === "during");
    assert.ok(!events.some(event => event.pick || event.width));
  }
});

test("navigation, room or identity changes invalidate a pending read", async () => {
  for (const key of ["account", "viewer", "botId", "threadId", "revision", "roomId"]) {
    const { open, target, events } = fixture();
    const pending = open().element(point);
    target[key] = "changed";
    await pending;
    assert.equal(events.at(-1), "cancelled");
    assert.ok(!events.some(event => event.pick));
  }
});

test("Escape during a stalled capture releases the caller and discards late pixels", async () => {
  const { open, events, deps } = fixture();
  const started = Promise.withResolvers();
  const result = Promise.withResolvers();
  const capture = deps.desktopCapturer.getSources;
  deps.desktopCapturer.getSources = () => {
    started.resolve();
    return result.promise;
  };
  const pick = open();
  pick.startRegion(point);
  const pending = pick.finishRegion(end);
  await started.promise;
  pick.keyDown("Escape");
  await pending;
  result.resolve(await capture());
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(events.includes("cancelled"));
  assert.ok(!events.some(event => event.pick || event.width));
});

test("a click during hover waits for geometry and reads only the clicked point", async () => {
  const { open, events } = fixture();
  const pick = open();
  const hover = pick.hover(point);
  const click = pick.element(end);
  assert.equal(await hover, null);
  await click;
  assert.deepEqual(events.slice(1, 3), [["hover", 10, 10], ["element", 50, 50]]);
  assert.equal(events.at(-1), "picked");
});
