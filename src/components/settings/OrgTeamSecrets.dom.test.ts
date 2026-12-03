// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { OrgTeamSecrets } from "./OrgTeamSecrets";

vi.mock("@/state/store", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/state/store")>(),
  api: vi.fn(async () => ({ secrets: [] })),
  useStore: () => ({ state: { bots: [] } }),
}));

it("keeps the environment variable name on an 18px line", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(createElement(OrgTeamSecrets)));
    act(() => host.querySelector<HTMLButtonElement>("[data-org-secret-add]")!.click());
    const field = host.querySelector('input[placeholder="SHOP_TOKEN"]');
    expect(field?.classList.contains("text-[12px]/[18px]")).toBe(true);
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
