// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { setLocale } from "@/lib/i18n";
import { registerComposerAttach } from "../Composer.tsx-parts/composer-attach";
import { LibraryBody } from "./LibraryTab";

it("opens one file picker for the Library thread with two same-bot threads mounted", () => {
  setLocale("en");
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const main = vi.fn();
  const beside = vi.fn();
  const duplicate = vi.fn();
  const releaseMain = registerComposerAttach("bot1", "t1", main);
  const releaseBeside = registerComposerAttach("bot1", "t2", beside);
  const releaseDuplicate = registerComposerAttach("bot1", "t1", duplicate);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}")));
  try {
    act(() => root.render(createElement(LibraryBody, {
      threadId: "t1", botId: "bot1", files: [], now: Date.parse("2026-12-11"),
      list: { artifacts: [], error: false, reload: vi.fn(), patch: vi.fn() },
    })));
    const action = () => Array.from(host.querySelectorAll("button")).find((button) => button.textContent === "Add a file");
    act(() => action()?.click());
    expect(main).toHaveBeenCalledTimes(1);
    expect(beside).not.toHaveBeenCalled();
    expect(duplicate).not.toHaveBeenCalled();

    act(() => { releaseMain(); });
    act(() => action()?.click());
    expect(duplicate).toHaveBeenCalledTimes(1);
    act(() => { releaseDuplicate(); });
    expect(action()).toBeUndefined();
  } finally {
    act(() => root.unmount());
    releaseMain();
    releaseBeside();
    releaseDuplicate();
    host.remove();
    vi.unstubAllGlobals();
  }
});
