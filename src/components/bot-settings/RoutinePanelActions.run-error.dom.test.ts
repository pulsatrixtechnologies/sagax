// @vitest-environment happy-dom
// A refused Run now says why on the bar. The bar stays mounted while the
// panel is open, so that alert leaves when the routine changes (#6751).
import { createElement } from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Bot } from "@/state/store";
import type { Routine } from "@/lib/routines";

vi.mock("@/state/store", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/state/store")>();
  return {
    ...original,
    useStore: () => ({
      state: { ...original.initialState, routineRuns: [] },
      dispatch: (action: { type: string; onError?: (error: unknown) => void; onSettled?: () => void }) => {
        if (action.type === "runRoutine") {
          action.onError?.("Fixture run rejected");
          action.onSettled?.();
        }
      },
    }),
  };
});

const { RoutinePanelActions } = await import("./RoutinePanelPage");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const bot = { id: "atlas", name: "Atlas", threadId: "t", color: "blue", tasks: [] } as unknown as Bot;
const routine = (id: string) => ({
  id, botId: "atlas", name: id === "r1" ? "Morning brief" : "Evening brief", prompt: "Check.", target: "bot", runOn: "local", enabled: true, canRun: true, canEdit: true,
  schedule: { type: "daily", time: "09:00", weekdays: [1] }, nextRunAt: null, createdAt: 1, updatedAt: 1, timeoutMinutes: 30,
}) as unknown as Routine;
const noop = () => {};
const bar = (id: string) => createElement(RoutinePanelActions, { routine: routine(id), bot, onStarted: noop, onToggle: noop, onDelete: noop });

let root: Root | null = null;
afterEach(() => { root?.unmount(); root = null; document.body.replaceChildren(); });

async function render(id: string) {
  const el = document.createElement("div");
  document.body.appendChild(el);
  root = createRoot(el);
  await act(async () => { root!.render(bar(id)); });
  return el;
}

describe("a refused run's alert", () => {
  it("shows on that routine's bar and leaves when another routine uses the same bar", async () => {
    const el = await render("r1");
    await act(async () => { el.querySelector<HTMLButtonElement>("[data-run-now]")!.click(); });
    expect(el.querySelector("[role=alert]")?.textContent).toBe("Fixture run rejected");

    await act(async () => { root!.render(bar("r2")); });
    expect(el.querySelector("[role=alert]")).toBeNull();

    await act(async () => { root!.render(bar("r1")); });
    expect(el.querySelector("[role=alert]")).toBeNull();
  });
});
