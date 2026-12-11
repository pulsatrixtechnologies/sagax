// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLocale } from "@/lib/i18n";
import type { RecordDetail } from "@/components/useRecordDetail";
import { PlanForm } from "./TicketPlanTab";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  setLocale("en");
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

function setValue(node: HTMLInputElement, value: string) {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(node, value);
    node.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

describe("a meeting refuses an end that does not follow its start", () => {
  it("blocks the write, then sends once the end follows", async () => {
    const write = vi.fn(async () => {});
    const detail = { choices: async () => [], write } as unknown as RecordDetail;
    await act(async () => { root.render(createElement(PlanForm, { kind: "meeting", detail, onDone: vi.fn() })); });
    await act(async () => { await Promise.resolve(); });
    const times = () => [...host.querySelectorAll<HTMLInputElement>('input[type="datetime-local"]')];
    expect(times()).toHaveLength(2);
    setValue(times()[0]!, "2026-12-11T10:00");
    setValue(times()[1]!, "2026-12-11T09:00");
    expect(host.querySelector("[role=alert]")?.textContent).toBe("The end must follow the start.");
    expect(host.querySelector<HTMLButtonElement>("[data-record-form-submit]")?.disabled).toBe(true);
    host.querySelector<HTMLButtonElement>("[data-record-form-submit]")?.click();
    expect(write).not.toHaveBeenCalled();

    setValue(times()[1]!, "2026-12-11T10:00");
    expect(host.querySelector("[role=alert]")?.textContent).toBe("The end must follow the start.");

    setValue(times()[1]!, "2026-12-11T11:30");
    expect(host.querySelector("[role=alert]")).toBeNull();
    expect(host.textContent).toContain("1 h 30");
    await act(async () => { host.querySelector<HTMLButtonElement>("[data-record-form-submit]")?.click(); });
    expect(write).toHaveBeenCalledWith({
      action: "schedule.add",
      set: { kind: "meeting", start: "2026-12-11T10:00", end: "2026-12-11T11:30" },
    });
  });
});

describe("an existing entry whose end is not after its start", () => {
  it("still saves a subject change, and refuses only a change of the times", async () => {
    const write = vi.fn(async () => {});
    const detail = { choices: async () => [], write } as unknown as RecordDetail;
    const row = {
      key: "s-1", id: "1", kind: "meeting" as const, title: "Standup", when: "", where: "",
      at: "2026-12-11T15:00:00", endAt: "2026-12-11T15:00:00", subject: "Standup", done: false,
    };
    await act(async () => { root.render(createElement(PlanForm, { kind: "meeting", row, detail, onDone: vi.fn() })); });
    await act(async () => { await Promise.resolve(); });
    expect(host.querySelector("[role=alert]")).toBeNull();
    const subject = host.querySelector<HTMLInputElement>('input[type="text"]');
    expect(subject?.value).toBe("Standup");
    setValue(subject!, "Retro");
    expect(host.querySelector<HTMLButtonElement>("[data-record-form-submit]")?.disabled).toBe(false);
    await act(async () => { host.querySelector<HTMLButtonElement>("[data-record-form-submit]")?.click(); });
    expect(write).toHaveBeenCalledWith({ action: "schedule.update", id: "1", set: { kind: "meeting", subject: "Retro" } });

    write.mockClear();
    const times = () => [...host.querySelectorAll<HTMLInputElement>('input[type="datetime-local"]')];
    setValue(times()[1]!, "2026-12-11T14:00");
    expect(host.querySelector("[role=alert]")?.textContent).toBe("The end must follow the start.");
    expect(host.querySelector<HTMLButtonElement>("[data-record-form-submit]")?.disabled).toBe(true);
    host.querySelector<HTMLButtonElement>("[data-record-form-submit]")?.click();
    expect(write).not.toHaveBeenCalled();
  });
});
