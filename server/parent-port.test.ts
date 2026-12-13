import { EventEmitter } from "node:events";
import { setImmediate } from "node:timers/promises";
import { expect, it, vi } from "vitest";

it("a desktop connection posted during imports reaches the late receiver before live updates", async () => {
  const port = Object.assign(new EventEmitter(), { postMessage: vi.fn() });
  Object.defineProperty(process, "parentPort", { configurable: true, value: port });
  try {
    vi.resetModules();
    const desktop = await import("./computer/desktop-computer.ts");
    const post = (label: string) => port.emit("message", { data: { type: desktop.LOCAL_COMPUTER_MESSAGE, connection: { label } } });
    post("first");
    desktop.listenForDesktopComputer();
    await setImmediate();
    expect(desktop.desktopComputerRecord()).toEqual({ label: "first" });
    post("second");
    expect(desktop.desktopComputerRecord()).toEqual({ label: "second" });
    expect(port.listenerCount("message")).toBe(1);
  } finally {
    Reflect.deleteProperty(process, "parentPort");
    vi.resetModules();
  }
});

it("seals startup history and preserves order across registration", async () => {
  const { createParentDispatcher } = await import("./parent-port.ts");
  const port = Object.assign(new EventEmitter(), { postMessage: vi.fn() });
  const parent = createParentDispatcher(port);
  const first: unknown[] = [], late: unknown[] = [];
  port.emit("message", { data: { step: 1 } });
  parent.on("message", ({ data }) => first.push(data));
  parent.seal();
  parent.on("message", ({ data }) => late.push(data));
  port.emit("message", { data: { step: 2 } });
  await setImmediate();
  expect(first).toEqual([{ step: 1 }, { step: 2 }]);
  expect(late).toEqual([{ step: 2 }]);
});

it("retains the first message through a burst until startup is explicitly sealed", async () => {
  const { createParentDispatcher } = await import("./parent-port.ts");
  const port = Object.assign(new EventEmitter(), { postMessage: vi.fn() });
  const parent = createParentDispatcher(port);
  const heard: unknown[] = [];
  for (let step = 0; step < 1250; step++) port.emit("message", { data: { step } });
  parent.on("message", ({ data }) => heard.push(data));
  parent.seal();
  await setImmediate();
  expect(heard).toHaveLength(1250);
  expect(heard[0]).toEqual({ step: 0 });
});
