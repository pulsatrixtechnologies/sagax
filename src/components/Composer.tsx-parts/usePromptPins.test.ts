// @vitest-environment happy-dom
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { api } from "@/state/store/api";
import { usePromptPins } from "./usePromptPins";

vi.mock("@/state/store/api", () => ({ api: vi.fn() }));
vi.mock("@/lib/drafts", () => ({ currentDraftText: () => "Draft" }));
vi.mock("@/lib/i18n", () => ({ t: (key: string) => key }));

it("reads pins on demand, reuses a recent list and refreshes changes from another device", async () => {
  const request = vi.mocked(api);
  request.mockResolvedValueOnce(["Fern"]).mockResolvedValueOnce(["Fern", "Draft"]).mockResolvedValueOnce(["Rose"]);
  const root = createRoot(document.createElement("div"));
  const edit = vi.fn(), fail = vi.fn();
  let menu!: ReturnType<typeof usePromptPins>;
  function Fixture() {
    menu = usePromptPins("thread", edit, fail);
    return null;
  }
  const open = (value: boolean) => flushSync(() => menu.setOpen(value));
  try {
    flushSync(() => root.render(createElement(Fixture)));
    expect(request).not.toHaveBeenCalled();
    open(true);
    await vi.waitFor(() => expect(menu.items[1]?.label).toBe("Fern"));
    menu.items[1]!.onSelect();
    expect(edit).toHaveBeenCalledWith("Draft\nFern");
    open(false);
    open(true);
    expect(request).toHaveBeenCalledTimes(1);
    menu.items[0]!.onSelect();
    expect(request).toHaveBeenLastCalledWith("/api/me/preferences?view=promptPins", {
      method: "PATCH", body: JSON.stringify({ text: "Draft", pinned: true }),
    });
    await vi.waitFor(() => expect(menu.items[0]?.label).toBe("attention.unpin"));
    open(false);
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 60_000);
    open(true);
    await vi.waitFor(() => expect(menu.items[1]?.label).toBe("Rose"));
    expect(fail).not.toHaveBeenCalled();
  } finally {
    root.unmount();
    vi.restoreAllMocks();
  }
});
