import { lentScreenArguments } from "./lent-screen-tools.mjs";

export const pointAtControlTool = {
  name: "point_at_control",
  description: "Show a named Mac control with the agent pointer. Supply its exact accessible name, optional role (e.g. AXButton), and pid and window_id from list_windows. If unresolved, use the returned window screenshot.",
  inputSchema: {
    type: "object", additionalProperties: false, required: ["pid", "window_id", "name"],
    properties: {
      pid: { type: "integer" }, window_id: { type: "integer" },
      name: { type: "string" }, role: { type: "string" }, session: { type: "string" },
    },
  },
};

const normalized = value => typeof value === "string" ? value.trim().normalize().toLowerCase() : "";
const roleName = role => normalized(role).replace(/^ax/, "");

function control(reply, target, name, role) {
  let state = reply?.structuredContent;
  if (!state) {
    const text = reply?.content?.find(item => item.type === "text")?.text;
    if (!text) return;
    try { state = JSON.parse(text); } catch { return; }
  }
  if (reply?.isError || state?.refusal || !Array.isArray(state?.elements) || state.truncated || state.elements_complete === false) return;
  if ([state, state.window].some(info => (info?.pid != null && info.pid !== target.pid) ||
      (info?.window_id != null && info.window_id !== target.window_id))) return;
  const matches = state.elements.filter(item =>
    (!role || roleName(item?.role) === role) &&
    [item?.label, item?.title, item?.name, item?.description].some(label => normalized(label) === name));
  if (matches.length === 1) return matches[0];
}

// One personal bridge operation. Never forward the caller's options to a move.
export async function pointAtControl(input, displays, call) {
  if (!normalized(input?.name) || (input.role !== undefined && typeof input.role !== "string") ||
      !Number.isSafeInteger(input.pid) || !Number.isSafeInteger(input.window_id)) {
    throw new Error("Supply a control name, optional role, pid and window_id.");
  }
  const { name, role, ...windowArgs } = input;
  const checked = lentScreenArguments("get_window_state", windowArgs);
  if (checked.error || Object.keys(windowArgs).some(key => !["pid", "window_id", "session"].includes(key))) {
    throw new Error(checked.error || "Use only pid, window_id and session to identify the window.");
  }
  const target = checked.arguments;
  const read = () => call("get_window_state", { ...target, tree_format: "elements", include_screenshot: false });
  const find = reply => control(reply, target, normalized(name), roleName(role));
  const initial = await read();
  if (initial?.structuredContent?.refusal) return initial;
  const match = find(initial);
  if (match) {
    const current = await read();
    if (current?.structuredContent?.refusal) return current;
    const fresh = find(current);
    const frame = fresh?.frame;
    if (frame && fresh.role === match.role && [frame.x, frame.y, frame.width, frame.height].every(Number.isFinite)
        && frame.width > 0 && frame.height > 0) {
      // AX positions are global screen points. A window target would select screenshot pixels.
      const move = lentScreenArguments("move_cursor", {
        x: frame.x + frame.width / 2, y: frame.y + frame.height / 2, scope: "window",
        ...(target.session !== undefined ? { session: target.session } : {}),
      }, displays);
      if (!move.error) return call("move_cursor", move.arguments);
    }
  }

  const capture = await call("get_window_state", { ...target, include_accessibility_tree: false, include_screenshot: true });
  if (capture?.isError || capture?.structuredContent?.refusal) return capture;
  if (!capture?.content?.some(item => item.type === "image")) {
    return { isError: true, content: [{ type: "text", text: "Could not identify the control or get its window screenshot." }] };
  }
  const hint = "No pointer move yet. Locate the control in this screenshot. If clear, call move_cursor with its pixels, scope 'window', target {kind:'window',pid,window_id} and the same session. Otherwise explain why you could not point.";
  return { ...capture, content: [{ type: "text", text: hint }, ...capture.content] };
}
