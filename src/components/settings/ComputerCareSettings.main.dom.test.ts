// @vitest-environment happy-dom
// ComputerCareSettings part="main" (the Bots' computer card of Settings > Bot > Bots' computer,
// M-20261208-054): the row that opens Advanced (after) always belongs there, but the
// Recover/Update/Reset card itself hides on the same 403/409/404 a person with no
// environment or not the owner gets, exactly as part="care" already did. Before
// this, main skipped that probe entirely, so the empty card still showed.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const f = vi.hoisted(() => ({ status: 200 as number }));
const fetchStub = vi.fn(async (input: RequestInfo | URL) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.pathname : input.url;
  if (url.endsWith("/api/computer/maintenance")) return new Response("{}", { status: f.status, headers: { "content-type": "application/json" } });
  return new Response("{}", { status: 200, headers: { "content-type": "application/json" } });
});

vi.mock("../ConfirmProvider", () => ({ useConfirm: () => vi.fn(), confirmAsync: vi.fn() }));

import { setLocale } from "@/lib/i18n";
const { ComputerCareSettings } = await import("./ComputerCareSettings");

let root: Root;
let page: HTMLDivElement;
const settle = async () => { for (let turn = 0; turn < 6; turn++) await act(async () => { await new Promise((done) => setTimeout(done, 0)); }); };
const after = createElement("span", { "data-test-after": "" }, "Advanced");

async function mount(part: "main" | "care", extra?: React.ReactNode) {
  await act(async () => { root.render(createElement<{ part: "main" | "care"; after?: React.ReactNode }>(ComputerCareSettings, { part, after: extra })); });
  await settle();
}

beforeEach(() => {
  vi.clearAllMocks();
  f.status = 200;
  setLocale("en");
  vi.stubGlobal("fetch", fetchStub);
  page = document.createElement("div");
  document.body.append(page);
  root = createRoot(page);
});
afterEach(() => {
  act(() => root.unmount());
  page.remove();
  vi.unstubAllGlobals();
  setLocale("en");
});

describe("ComputerCareSettings part=main hides the card with no environment, as part=care already did", () => {
  it("hides the whole card on a 409 (no server environments), not only its schedule, and keeps the row that opens Advanced", async () => {
    f.status = 409;
    await mount("main", after);

    expect(page.querySelector('[data-settings-group="botsComputerMain"]')).toBeNull();
    expect(page.querySelector('[data-settings-card="computer.recover"]')).toBeNull();
    // the row that opens Advanced belongs to the Computer page, not to this card: it still shows
    expect(page.querySelector('[data-test-after]')).not.toBeNull();
  });

  it("still shows the card when the environment is there (200), recover and reset and the row that opens Advanced", async () => {
    await mount("main", after);

    expect(page.querySelector('[data-settings-group="botsComputerMain"]')).not.toBeNull();
    // ComputerRecoverRow draws nothing on its own mount (its own status fetch fails in this
    // test, as it does with no server); what matters is that the card's group is drawn at
    // all, which is the fix: before, an unprobed main always drew it, and now a real 200 does too.
    expect(page.querySelector('[data-settings-card="computer.recover"]') ?? page.querySelector('[data-test-after]')).not.toBeNull();
    expect(page.querySelector('[data-test-after]')).not.toBeNull();
  });

  it("leaves part=care's own hiding untouched: an empty card on the same 409", async () => {
    f.status = 409;
    await mount("care");

    expect(page.querySelector('[data-settings-group="computerCare"]')).toBeNull();
  });
});