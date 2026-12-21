import { expect, it } from "vitest";
import { createSharedCua } from "./shared-computer-access.mjs";

const displays = () => [{ bounds: { x: -1200, y: -100, width: 1200, height: 800 } }];
const args = { name: "Save", role: "button", pid: 42, window_id: 7, session: "guide" };
const button = { label: "Save", role: "AXButton", frame: { x: -600, y: 40, width: 100, height: 30 } };
const first = { elements: [button] };

async function exercise(states, check, personal = true) {
  const mock = `
    const states = ${JSON.stringify(states)};
    const calls = [];
    require("node:readline").createInterface({ input: process.stdin }).on("line", line => {
      const { id, method, params } = JSON.parse(line);
      if (!id) return;
      let result = {};
      if (method === "tools/list") result.tools = [{name:"get_window_state"}, {name:"move_cursor"}];
      if (method === "tools/call") {
        calls.push(params);
        if (params.name === "get_window_state" && !params.arguments.include_screenshot) {
          result.structuredContent = states.shift();
        } else {
          result.calls = calls;
          result.content = params.name === "move_cursor" ? [{type:"text", text:"Moved"}]
            : [{type:"image", data:"AA==", mimeType:"image/png"}];
        }
      }
      console.log(JSON.stringify({jsonrpc:"2.0", id, result}));
    });
  `;
  const driver = createSharedCua({ mcpCommand: process.execPath, mcpArgs: ["-e", mock] }, personal ? displays : undefined);
  const signal = new AbortController().signal;
  try {
    const listing = await driver.call({ action: "computer_tools" }, signal);
    const names = JSON.parse(listing.content[0].text).tools.map(tool => tool.name);
    await check(names, input => driver.call({ action: "computer_call", tool_name: "point_at_control", arguments: input }, signal));
  } finally {
    driver.close();
  }
}

it("points only the overlay at the fresh center of a unique named control in one call", async () => {
  const moved = { ...button, frame: { ...button.frame, x: -400 } };
  await exercise([first, { elements: [{ ...button, role: "AXGroup" }, moved] }], async (names, call) => {
    expect(names).toContain("point_at_control");
    const { calls } = await call(args);
    const read = { name: "get_window_state", arguments: { pid: 42, window_id: 7, session: "guide", tree_format: "elements", include_screenshot: false } };
    expect(calls).toEqual([read, read, { name: "move_cursor", arguments: { x: -350, y: 55, session: "guide", scope: "window" } }]);
  });
});

it.each([
  { elements: [button, button] }, { elements: [] }, { ...first, truncated: true },
  { ...first, window_id: 9 }, { elements: [{ ...button, frame: null }] },
])("returns a window capture without moving on an unresolved reread %j", async state => {
  await exercise([first, state], async (_, call) => {
    const result = await call(args);
    expect(result.calls.map(tool => tool.name)).toEqual(Array(3).fill("get_window_state"));
    expect(result.calls[2].arguments).toEqual({ pid: 42, window_id: 7, session: "guide", include_accessibility_tree: false, include_screenshot: true });
    expect(result.content).toContainEqual(expect.objectContaining({ type: "image" }));
    expect(result.content[0].text).toMatch(/move_cursor/);
  });
});

it("does not expose control pointing on lent screens", async () => {
  await exercise([], async (names, call) => {
    expect(names).not.toContain("point_at_control");
    await expect(call(args)).rejects.toThrow(/not part/);
  }, false);
});

it("never accepts desktop scope or arbitrary driver options", async () => {
  await exercise([], async (_, call) => {
    await expect(call({ ...args, scope: "desktop" })).rejects.toThrow();
    await expect(call({ ...args, screenshot_out_file: "out" })).rejects.toThrow();
  });
});

it("uses a screenshot directly when the first tree is unavailable", async () => {
  await exercise([{}], async (_, call) => {
    const { calls } = await call(args);
    expect(calls.map(tool => tool.name)).toEqual(["get_window_state", "get_window_state"]);
    expect(calls[1].arguments.include_accessibility_tree).toBe(false);
  });
});

it("preserves a driver refusal without attempting another operation", async () => {
  const refusal = { message: "Window closed" };
  await exercise([first, { refusal }], async (_, call) => {
    expect(await call(args)).toEqual({ structuredContent: { refusal } });
  });
});
