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

// Date and time are separate controls, while the write still takes a local date-time.
const dates = () => [...host.querySelectorAll<HTMLInputElement>('input[type="date"]')];
const times = () => [...host.querySelectorAll<HTMLInputElement>('[data-time-field] input')];
function setTime(index: number, value: string) {
  const input = times()[index]!;
  act(() => input.focus());
  setValue(input, value);
  act(() => input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })));
}

describe("a meeting refuses an end that does not follow its start", () => {
  it("blocks the write, then sends once the end follows", async () => {
    const write = vi.fn(async () => {});
    const detail = { choices: async () => [], write } as unknown as RecordDetail;
    await act(async () => { root.render(createElement(PlanForm, { kind: "meeting", detail, onDone: vi.fn() })); });
    await act(async () => { await Promise.resolve(); });
    expect(times()).toHaveLength(2);
    expect(dates()).toHaveLength(2);
    setValue(dates()[0]!, "2026-12-11");
    setValue(dates()[1]!, "2026-12-11");
    setTime(0, "1000");
    expect(host.querySelector<HTMLButtonElement>("[data-record-form-submit]")?.disabled).toBe(true);
    setTime(1, "9 h");
    expect(host.querySelector("[role=alert]")?.textContent).toBe("The end must follow the start.");
    expect(host.querySelector<HTMLButtonElement>("[data-record-form-submit]")?.disabled).toBe(true);
    host.querySelector<HTMLButtonElement>("[data-record-form-submit]")?.click();
    expect(write).not.toHaveBeenCalled();

    setTime(1, "10:00");
    expect(host.querySelector("[role=alert]")?.textContent).toBe("The end must follow the start.");

    setTime(1, "1130");
    expect(host.querySelector("[role=alert]")).toBeNull();
    expect(host.textContent).toContain("1 h 30");
    await act(async () => { host.querySelector<HTMLButtonElement>("[data-record-form-submit]")?.click(); });
    expect(write).toHaveBeenCalledWith({
      action: "schedule.add",
      set: { kind: "meeting", start: "2026-12-11T10:00", end: "2026-12-11T11:30" },
    });
  });
});

it("combines a resource's dates and typed times across midnight", async () => {
  const write = vi.fn(async () => {});
  const detail = { choices: async () => [], write } as unknown as RecordDetail;
  await act(async () => { root.render(createElement(PlanForm, { kind: "resource", detail, onDone: vi.fn() })); });

  setTime(0, "11:37 PM");
  setTime(1, "12:15 AM");
  setValue(dates()[0]!, "2026-12-11");
  expect(host.querySelector<HTMLButtonElement>("[data-record-form-submit]")?.disabled).toBe(true);

  setValue(dates()[1]!, "2026-12-12");
  expect(host.textContent).toContain("38 min");
  await act(async () => { host.querySelector<HTMLButtonElement>("[data-record-form-submit]")?.click(); });
  expect(write).toHaveBeenCalledExactlyOnceWith({
    action: "schedule.add",
    set: { kind: "resource", start: "2026-12-11T23:37", end: "2026-12-12T00:15" },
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
    const subject = host.querySelector<HTMLInputElement>('input[type="text"]:not([role="combobox"])');
    expect(subject?.value).toBe("Standup");
    setValue(subject!, "Retro");
    expect(host.querySelector<HTMLButtonElement>("[data-record-form-submit]")?.disabled).toBe(false);
    await act(async () => { host.querySelector<HTMLButtonElement>("[data-record-form-submit]")?.click(); });
    expect(write).toHaveBeenCalledWith({ action: "schedule.update", id: "1", set: { kind: "meeting", subject: "Retro" } });

    write.mockClear();
    setTime(1, "14 h");
    expect(host.querySelector("[role=alert]")?.textContent).toBe("The end must follow the start.");
    expect(host.querySelector<HTMLButtonElement>("[data-record-form-submit]")?.disabled).toBe(true);
    host.querySelector<HTMLButtonElement>("[data-record-form-submit]")?.click();
    expect(write).not.toHaveBeenCalled();
  });
});
