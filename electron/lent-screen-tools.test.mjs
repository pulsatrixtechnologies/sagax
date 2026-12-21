import { expect, it } from "vitest";
import { createSharedCua } from "./shared-computer-access.mjs";
import schemas from "./fixtures/cua-driver-lent-tool-schemas.json";
import { lentScreenArguments, lentScreenToolListing } from "./lent-screen-tools.mjs";

const displays = () => [
  { id: 1, bounds: { x: 0, y: 0, width: 1440, height: 900 }, scaleFactor: 2 },
  { id: 2, bounds: { x: -1200, y: -100, width: 1200, height: 800 }, scaleFactor: 1 },
];
const target = { kind: "window", pid: 42, window_id: 7 };
const move = { x: 2100, y: 960, target, session: "guide" };

it("keeps window screenshot pixels and the exact window together on the person's Mac", () => {
  const tools = [{ name: "move_cursor", inputSchema: schemas.tools.move_cursor }];
  expect(lentScreenArguments("move_cursor", move, displays)).toEqual({ arguments: move });
  const schema = lentScreenToolListing(tools, displays)[0].inputSchema.properties.target;
  expect(schema.required).toEqual(["kind", "pid", "window_id"]);
  expect(schema.additionalProperties).toBe(false);
  expect(schema.properties.kind.enum).toEqual(["window"]);
  expect(lentScreenToolListing(tools)[0].inputSchema.properties).not.toHaveProperty("target");
  expect(lentScreenArguments("move_cursor", move).error).toMatch(/not allowed/);
});

it("rejects malformed window targets and never uses them to move the real pointer", () => {
  for (const invalid of [null, {}, { ...target, pid: -1 }, { ...target, window_id: 1.2 },
    { ...target, kind: "desktop" }, { ...target, path: "extra" }]) {
    expect(lentScreenArguments("move_cursor", { ...move, target: invalid }, displays).error).toBeTruthy();
  }
  expect(lentScreenArguments("move_cursor", { ...move, scope: "desktop" }, displays).error).toBeTruthy();
});

it("reports missing or off-display points but accepts negative global points and desktop pixels", () => {
  const call = args => lentScreenArguments("move_cursor", args, displays);
  expect(call({ x: 10 }).error).toMatch(/x and y/);
  expect(call({ x: 1600, y: 5 }).error).toMatch(/outside.*display/);
  expect(call({ x: -500, y: -20 }).arguments).toEqual({ x: -500, y: -20 });
  expect(call({ x: 1600, y: 5, scope: "desktop" }).error).toBeUndefined();
});

it("delivers the window point to the driver over MCP without changing its units", async () => {
  const echo = `
    require("node:readline").createInterface({ input: process.stdin }).on("line", line => {
      const { id, params } = JSON.parse(line);
      if (id) console.log(JSON.stringify({ jsonrpc: "2.0", id, result: params }));
    });
  `;
  const overlay = {
    async trackMove(path, args, call) {
      expect(path).toBe("fixture");
      expect(args).toEqual(move);
      return { ...await call(), pointer: { state: "unconfirmed" } };
    },
  };
  const driver = createSharedCua({ mcpCommand: process.execPath, mcpArgs: ["-e", echo], socketPath: "fixture" }, displays, overlay);
  try {
    const operation = { action: "computer_call", tool_name: "move_cursor", arguments: move };
    expect(await driver.call(operation, new AbortController().signal)).toEqual({ name: "move_cursor", arguments: move, pointer: { state: "unconfirmed" } });
  } finally {
    driver.close();
  }
});
