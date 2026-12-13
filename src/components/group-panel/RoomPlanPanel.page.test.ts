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
