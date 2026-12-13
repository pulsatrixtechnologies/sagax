// @vitest-environment happy-dom
import { createElement } from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => vi.fn());
vi.mock("@/state/store", async (original) => ({
  ...(await original<typeof import("@/state/store")>()),
  api: (...args: unknown[]) => api(...args),
}));

const { RoomPlanPanel } = await import("./RoomPlanPanel");

let root: Root | null = null;
let host: HTMLDivElement | null = null;

beforeEach(() => {
  api.mockReset();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => { root?.unmount(); });
  host?.remove();
  root = null;
  host = null;
});

describe("older room plan pages", () => {
  it("asks for the next page from the versions control", async () => {
    api.mockImplementation(async (path: string) => {
      if (String(path).includes("offset=24")) {
        return { current: { revision: 25, text: "Plan 25." }, versions: [{ revision: 1, text: "Plan 1." }] };
      }
      return {
        current: { revision: 25, text: "Plan 25." },
        versions: [{ revision: 2, text: "Plan 2." }, { revision: 25, text: "Plan 25." }],
        nextOffset: 24,
      };
    });
    await act(async () => {
      root!.render(createElement(RoomPlanPanel, { groupId: "lumen", canEdit: true }));
    });
    expect(host!.querySelector("[data-room-plan-version='25']")).toBeTruthy();
    const older = [...host!.querySelectorAll("button")].find((node) => node.textContent === "Versions");
    expect(older).toBeTruthy();
    await act(async () => { older!.click(); });
    expect(api.mock.calls.map((call) => String(call[0]))).toContain("/api/groups/lumen/plan?offset=24");
    expect(host!.querySelector("[data-room-plan-version='1']")).toBeTruthy();
    expect(host!.querySelector("[data-room-plan-version='25']")).toBeTruthy();
  });
});

// Plan revisions follow posting rights even when room settings belong to somebody else.
it("lets a non-owner participant save the current handoff with the plan", async () => {
  const current = { revision: 3, text: "Plan", handoff: "Leave notes" };
  api.mockResolvedValue({ canEdit: true, current, versions: [current] });
  await act(async () => { root!.render(createElement(RoomPlanPanel, { groupId: "shared", canEdit: false })); });
  expect(host!.querySelector("textarea")!.readOnly).toBe(false);
  expect(host!.querySelectorAll("textarea")[1]?.value).toBe("Leave notes");
  await act(async () => { host!.querySelector("button")!.click(); });
  expect(JSON.parse(api.mock.calls[1]![1].body)).toEqual({ text: "Plan", handoff: "Leave notes", baseRevision: 3 });
});

it("hides Save when posting is refused even if room settings are editable", async () => {
  api.mockResolvedValue({ canEdit: false, current: null, versions: [] });
  await act(async () => { root!.render(createElement(RoomPlanPanel, { groupId: "read", canEdit: true })); });
  expect(host!.querySelector("button")).toBeNull();
  expect(host!.querySelector("textarea")!.readOnly).toBe(true);
});

it("sends the edited handoff when starting a new plan", async () => {
  api.mockResolvedValue({ canEdit: true, current: null, versions: [] });
  await act(async () => { root!.render(createElement(RoomPlanPanel, { groupId: "shared" })); });
  const fields = host!.querySelectorAll("textarea");
  await act(async () => {
    ["New plan", "Check the notes"].forEach((value, index) => {
      const field = fields[index]!;
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, value);
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
  });
  await act(async () => { host!.querySelector("button")!.click(); });
  expect(JSON.parse(api.mock.calls[1]![1].body)).toEqual({ text: "New plan", handoff: "Check the notes", baseRevision: 0 });
});

it("removes the plan if access to the room is lost during a save", async () => {
  const { ApiError } = await import("@/state/store");
  api.mockResolvedValueOnce({ canEdit: true, current: { revision: 1, text: "Notes" }, versions: [] })
    .mockRejectedValueOnce(new ApiError("no such group", 404));
  await act(async () => { root!.render(createElement(RoomPlanPanel, { groupId: "shared" })); });
  await act(async () => { host!.querySelector("button")!.click(); });
  expect(host!.querySelector("[data-room-plan]")).toBeNull();
});

// Posting rights can change for one participant while the room stays writable.
it("keeps a readable plan and explains the viewer's rights on a refused save", async () => {
  const { ApiError } = await import("@/state/store");
  const current = { revision: 1, text: "Notes" };
  api.mockResolvedValueOnce({ canEdit: true, current, versions: [current] })
    .mockRejectedValueOnce(new ApiError("cannot post", 403, { code: "read_only" }));
  await act(async () => { root!.render(createElement(RoomPlanPanel, { groupId: "shared" })); });
  await act(async () => { host!.querySelector("button")!.click(); });
  expect(host!.querySelector("textarea")!.readOnly).toBe(true);
  expect(host!.querySelector("textarea")!.value).toBe("Notes");
  expect(host!.querySelector("button")).toBeNull();
  expect(host!.textContent).toContain("You can view this plan but cannot edit it.");
});
