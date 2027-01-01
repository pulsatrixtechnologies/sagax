// @vitest-environment happy-dom
// Antigravity's own Auto in a bot's permissions: an older saved Auto shows as
// Ask, so picking Auto there is a change, and only the bot's owner may pick it.
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import type { Bot } from "@/state/store";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const selector = vi.hoisted(() => ({ props: {} as { antigravityAuto?: string; onSelect(mode: string): void } }));
vi.mock("../ApprovalModeSelector", () => ({ ApprovalModeSelector: (props: typeof selector.props) => { selector.props = props; return null; } }));
vi.mock("@/state/store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/state/store")>();
  const config = { viewer: { principalId: "pr_ada", role: "admin" } };
  return { ...actual, api: async () => ({}), useStore: () => ({ state: { ...actual.initialState, config, bots: [] }, dispatch: vi.fn() }) };
});
const { PermissionsSection } = await import("./PermissionsSection");

it.each([
  ["the owner, an older saved Auto", { antigravityAuto: "offered" }, "offered", [{ approvalMode: "auto", chooseAntigravityAuto: true }]],
  ["the owner, already chosen", { antigravityAuto: "selected" }, "selected", []],
  ["a session without Auto", {}, undefined, []],
  ["an admin, another person's bot", { antigravityAuto: "offered", ownerUserId: "pr_fern" }, undefined, []],
] as const)("picks Antigravity's own Auto: %s", async (_case, fields, shown, sent) => {
  vi.stubGlobal("fetch", () => new Promise(() => {}));
  const patch = vi.fn();
  const bot = { id: "b", threadId: "t", name: "Scout", title: "", description: "", color: "green", messages: [],
    modelSelection: { instanceId: "ag", model: "x" }, ownerUserId: "pr_ada", approvalMode: "auto", ...fields } as unknown as Bot;
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(createElement(PermissionsSection, { bot, part: "approval", derived: {
    patch, engine: { driverKind: "antigravityAgent", displayName: "Antigravity" }, canCoordinate: true, approvalMode: "auto", trustedModesAvailable: true,
  } as never })));
  expect(selector.props.antigravityAuto).toBe(shown);
  act(() => selector.props.onSelect("auto"));
  expect(patch.mock.calls.map(([value]) => value)).toEqual(sent);
  act(() => root.unmount());
  vi.unstubAllGlobals();
});
