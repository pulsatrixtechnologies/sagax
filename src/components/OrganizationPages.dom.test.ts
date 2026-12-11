// @vitest-environment happy-dom
// [D-20261210-031] On an organization server the Public links switch shows its
// current state and the line "Managed in Perspicax", and does not write.
// A solo server keeps the switch.
import { createElement } from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const org = vi.hoisted(() => ({ current: { identity: { kind: "perspicax" } } as { identity: { kind: string } } | null }));
const policy = vi.hoisted(() => ({ linkSharing: false, readerComments: true }));
const calls = vi.hoisted(() => [] as Array<{ path: string; init?: RequestInit }>);

vi.mock("@/lib/perspicax-org", () => ({ usePerspicaxOrg: () => org.current }));
vi.mock("@/state/store", () => ({
  api: vi.fn(async (path: string, init?: RequestInit) => {
    calls.push({ path, init });
    if (path === "/api/admin/pages/policy" && init?.method === "PUT") return { ...policy, ...JSON.parse(String(init.body)) };
    if (path === "/api/admin/pages/policy") return { ...policy };
    if (path === "/api/admin/pages") return { pages: [] };
    throw new Error(`unexpected ${path}`);
  }),
  useStore: () => ({ state: { groups: [], config: null, bots: [] }, dispatch: vi.fn() }),
}));

import { OrganizationPages } from "./PublishedPages";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root | null;

beforeEach(() => {
  org.current = { identity: { kind: "perspicax" } };
  policy.linkSharing = false;
  policy.readerComments = true;
  calls.length = 0;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

const flush = async () => {
  for (let i = 0; i < 10; i += 1) await act(async () => { await Promise.resolve(); });
};

async function mount(): Promise<void> {
  act(() => root!.render(createElement(OrganizationPages)));
  await flush();
}

const switches = () => [...host.querySelectorAll<HTMLButtonElement>("[role=switch]")];

describe("Organization apps, public links [D-20261210-031]", () => {
  it("shows the switch read-only with its current state and Managed in Perspicax on an organization server", async () => {
    await mount();
    const [links, comments] = switches();
    expect(links).toBeTruthy();
    expect(links!.disabled).toBe(true);
    expect(links!.getAttribute("aria-checked")).toBe("false");
    expect(host.querySelector("[data-pages-link-managed]")!.textContent).toBe("Managed in Perspicax");
    expect(comments!.disabled).toBe(false);
    await act(async () => { links!.click(); });
    expect(calls.some((call) => call.init?.method === "PUT")).toBe(false);
    policy.linkSharing = true;
    act(() => root?.unmount());
    root = createRoot(host);
    calls.length = 0;
    await mount();
    expect(switches()[0]!.getAttribute("aria-checked")).toBe("true");
    expect(switches()[0]!.disabled).toBe(true);
    expect(host.textContent).toContain("Managed in Perspicax");
  });

  it("keeps the switch on a solo server", async () => {
    org.current = null;
    policy.linkSharing = true;
    await mount();
    const [links] = switches();
    expect(links!.disabled).toBe(false);
    expect(links!.getAttribute("aria-checked")).toBe("true");
    expect(host.querySelector("[data-pages-link-managed]")).toBeNull();
    await act(async () => { links!.click(); });
    await flush();
    const put = calls.find((call) => call.init?.method === "PUT");
    expect(put?.path).toBe("/api/admin/pages/policy");
    expect(JSON.parse(String(put?.init?.body))).toEqual({ linkSharing: false });
  });
});
