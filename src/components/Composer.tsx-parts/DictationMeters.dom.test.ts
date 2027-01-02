// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { DictationMeters } from "./ComposerActionBar";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it("slides the meter from its old position only when dictation changes", async () => {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const animate = vi.fn((_frames: Keyframe[]) => ({ cancel: vi.fn() }));
  const draw = (dictating: boolean, left: number) => act(async () => {
    root.render(createElement(DictationMeters, {
      dictating,
      children: createElement("span", { "data-composer-meter": "context", style: { left } }),
    }));
  });
  try {
    await draw(false, 120);
    const meter = host.querySelector("span")!;
    meter.animate = animate as unknown as HTMLElement["animate"];
    meter.getBoundingClientRect = () => new DOMRect(parseFloat(meter.style.left), 0, 28, 28);
    await draw(false, 110);
    expect(animate).not.toHaveBeenCalled();
    await draw(true, 67);
    expect(animate.mock.calls[0]?.[0]).toMatchObject([{ translate: "43px" }, { offset: 0.62 }, { translate: "0px" }]);
    document.documentElement.dataset.reducedMotion = "true";
    await draw(false, 110);
    expect(animate).toHaveBeenCalledTimes(1);
  } finally {
    delete document.documentElement.dataset.reducedMotion;
    await act(async () => root.unmount());
    host.remove();
  }
});
