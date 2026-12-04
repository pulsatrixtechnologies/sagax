// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { t } from "@/lib/i18n";
import { EndpointKeyEditor, LocalModelsSettings } from "./LocalModelsSettings";

vi.mock("@/lib/desktop-local-models", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/desktop-local-models")>(),
  loadLocalModels: vi.fn(async () => null),
  localModelKeyBridge: () => ({ keyBases: async () => [] }),
}));

it("keeps both local model fields on an 18px line", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const endpoint = { id: "nimbus", label: "Nimbus", baseUrl: "http://127.0.0.1:1234/v1" };
  try {
    await act(async () => root.render(createElement("div", null,
      createElement(LocalModelsSettings, {}),
      createElement(EndpointKeyEditor, { endpoint, hasKey: false, onChange: () => {} }),
    )));
    act(() => host.querySelector<HTMLButtonElement>("[data-loopback-key] button")!.click());
    const fields = [...host.querySelectorAll("input")];
    expect(fields.map(field => field.getAttribute("aria-label"))).toEqual([t("localModels.endpoints"), t("localModels.key.placeholder")]);
    for (const field of fields) {
      expect(field.classList.contains("text-[12px]/[18px]")).toBe(true);
    }
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
