import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { it, expect, vi } from "vitest";
import * as layout from "@/lib/ui-layout/preference";
import { MemoryRows } from "./MemoryChoice";

it("orders and hides the choices and shows the fallback or the link action", () => {
  const saved = layout.defaultUiLayout();
  const hook = vi.spyOn(layout, "useUiLayout").mockReturnValue(saved);
  try {
    const draw = (name: string | null, failed = false) => renderToStaticMarkup(createElement(MemoryRows, {
      botName: "Fern", choice: { name, external: !!name && !failed, failed }, busy: false, choose: vi.fn(), link: vi.fn(),
    }));
    expect(draw("Journal")).toMatch(/Built-in memory.*Journal.*External memory/);
    expect(draw(null)).toContain("Link one");
    expect(draw("Journal", true)).toMatch(/aria-checked="true".*Built-in memory.*Journal.*Try again/);
    saved.zones.botPage.order = ["memory:external", "memory:builtin"];
    expect(draw("Journal")).toMatch(/Journal.*Built-in memory/);
    saved.zones.botPage.hidden = ["memory:external"];
    expect(draw("Journal")).not.toContain("Journal");
  } finally { hook.mockRestore(); }
});
