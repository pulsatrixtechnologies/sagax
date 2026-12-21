import assert from "node:assert/strict";
import test from "node:test";
import { createQuickBarReader } from "./quick-bar-native.mjs";

const point = { x: -90, y: 30 };
const frame = { ...point, width: 40, height: 20 };
const item = { role: "AXButton", frame, app: "Example", title: "Save", text: "" };
function fixture() {
  const calls = [];
  const native = {
    trusted: () => true,
    secure: () => false,
    read(mode, x, y) {
      calls.push([mode, x, y]);
      return JSON.stringify(mode === "selection" ? { ...item, text: "selected" } : item);
    },
  };
  const display = { id: 2, bounds: { x: -100, y: 10 }, size: { width: 100, height: 100 }, scaleFactor: 2 };
  const thumbnail = {
    isEmpty: () => false,
    getSize: () => ({ width: 150, height: 150 }),
    crop(rect) {
      calls.push(rect);
      return { toPNG: () => Buffer.from("crop") };
    },
  };
  const deps = {
    platform: "darwin", version: "27.3", load: () => native,
    createChannel: () => ({ read: (...args) => native.read(...args), close() {} }),
    screen: { getDisplayNearestPoint: () => display },
    systemPreferences: { getMediaAccessStatus: () => "granted" },
    desktopCapturer: {
      async getSources(options) {
        calls.push(options);
        return [{ display_id: "2", thumbnail }];
      },
    },
  };
  return { calls, deps, native, open: (current = () => true) => createQuickBarReader(deps)?.beginPick(current) };
}

test("no native access before a current personal pick or after cancellation", async () => {
  const { deps, calls, open } = fixture();
  deps.load = () => calls.push("load");
  assert.equal(createQuickBarReader({ ...deps, platform: "linux" }), null);
  assert.equal(open(() => false), null);
  assert.deepEqual(calls, []);
  const f = fixture();
  const pick = f.open();
  pick.close();
  assert.equal(await pick.hover(point), null);
  assert.equal(await pick.element(point), null);
  assert.equal(await pick.selection(), null);
  assert.equal(await pick.startRegion(point), null);
  assert.deepEqual(f.calls, []);
});

test("hover requests geometry only, click and focused selection are separate", async () => {
  const { calls, open } = fixture();
  const pick = open();
  assert.deepEqual(await pick.hover(point), { role: item.role, frame });
  assert.deepEqual(await pick.element(point), item);
  assert.equal((await pick.selection()).text, "selected");
  assert.deepEqual(calls, [["hover", -90, 30], ["element", -90, 30], ["selection", 0, 0]]);
});

test("the app under the pointer is its own read, naming the app, its icon and the element's title", async () => {
  const { calls, open, native } = fixture();
  const pick = open();
  // The tag above the outline (D-20261215-017) uses the read a drag already makes: the app, the element's title, never its text.
  assert.deepEqual(await pick.source(point), { app: item.app, title: item.title });
  assert.deepEqual(calls, [["source", -90, 30]]);
  const read = native.read;
  // The icon is a small PNG in base64; anything else, or a huge one, is dropped. A title is folded and cut to one line.
  native.read = () => JSON.stringify({ app: "Mail", icon: "iVBORw0KGgo=", title: " Message,\n  Q4 budget review " });
  assert.deepEqual(await pick.source(point), { app: "Mail", icon: "iVBORw0KGgo=", title: "Message, Q4 budget review" });
  native.read = () => JSON.stringify({ app: "Mail", icon: "<svg/>", text: "selected", title: "x".repeat(500) });
  assert.deepEqual(await pick.source(point), { app: "Mail", title: "x".repeat(200) });
  assert.equal((await pick.element(point)).icon, undefined);
  assert.equal((await pick.selection()).icon, undefined);
  native.read = () => JSON.stringify({ app: "Mail", icon: "A".repeat(70_000), title: 7 });
  assert.deepEqual(await pick.source(point), { app: "Mail" });
  native.read = read;
  pick.close();
  assert.equal(await pick.source(point), null);
  assert.equal(calls.length, 1);
});

test("missing trust, secure input, invalid points and unavailable targets return nothing", async () => {
  const { calls, open, native } = fixture();
  const pick = open();
  native.trusted = () => false;
  assert.equal(await pick.element(point), null);
  native.trusted = () => true;
  native.secure = () => true;
  assert.equal(await pick.selection(), null);
  assert.equal(await pick.startRegion(point), null);
  native.secure = () => false;
  assert.equal(await pick.hover({ x: NaN, y: 0 }), null);
  assert.deepEqual(calls, []);
  native.read = () => null;
  assert.equal(await pick.element(point), null);
  native.read = () => JSON.stringify({ ...item, text: "" });
  assert.equal(await pick.selection(), null);
});

test("mouse-up crops only the exact display in actual thumbnail pixels, once", async () => {
  const { open, calls } = fixture();
  const finish = await open().startRegion(point);
  assert.deepEqual(calls, [["source", -90, 30]]);
  assert.deepEqual(await finish({ x: -50, y: 50 }), { app: item.app, png: Buffer.from("crop") });
  assert.deepEqual(calls.slice(1), [
    { types: ["screen"], thumbnailSize: { width: 200, height: 200 } },
    { x: 15, y: 30, width: 60, height: 30 },
  ]);
  assert.equal(await finish(point), null);
});

test("tiny or off-display drags and denied capture never request pixels", async () => {
  const { open, deps, calls } = fixture();
  const pick = open();
  assert.equal(await (await pick.startRegion(point))({ x: -89, y: 32 }), null);
  assert.equal(await (await pick.startRegion(point))({ x: 30, y: 50 }), null);
  deps.systemPreferences.getMediaAccessStatus = () => "denied";
  assert.equal(await (await pick.startRegion(point))({ x: -50, y: 50 }), null);
  assert.equal(calls.length, 3);
});

test("no fallback display or result after a conversation change during capture", async () => {
  const { open, deps, calls } = fixture();
  let current = true;
  const pick = open(() => current);
  const end = { x: -50, y: 50 };
  const capture = deps.desktopCapturer.getSources;
  deps.desktopCapturer.getSources = async () => [{ display_id: "1", thumbnail: (await capture())[0].thumbnail }];
  assert.equal(await (await pick.startRegion(point))(end), null);
  deps.desktopCapturer.getSources = capture;
  const pending = (await pick.startRegion(point))(end);
  current = false;
  assert.equal(await pending, null);
  assert.equal(await pick.selection(), null);
  assert.equal(calls.length, 4);
});

test("a replacement session invalidates the old pick and any pending drag", async () => {
  const { deps, calls } = fixture();
  const reader = createQuickBarReader(deps);
  const first = reader.beginPick(() => true);
  const finish = await first.startRegion(point);
  const second = reader.beginPick(() => true);
  first.close();
  assert.equal(await finish({ x: -50, y: 50 }), null);
  assert.equal(await first.element(point), null);
  assert.deepEqual(await second.element(point), item);
  assert.equal(calls.length, 2);
});

test("screen refusal after prompting, secure input and capture errors discard the image", async () => {
  const { open, native, deps } = fixture();
  const pick = open();
  const end = { x: -50, y: 50 };
  deps.systemPreferences.getMediaAccessStatus = () => "not-determined";
  assert.equal(await (await pick.startRegion(point))(end), null);
  deps.systemPreferences.getMediaAccessStatus = () => "granted";
  deps.desktopCapturer.getSources = async () => { throw new Error(); };
  assert.equal(await (await pick.startRegion(point))(end), null);
  const finish = await pick.startRegion(point);
  native.secure = () => true;
  assert.equal(await finish(end), null);
});
