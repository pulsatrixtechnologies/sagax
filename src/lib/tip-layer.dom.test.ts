// @vitest-environment happy-dom
// The one tooltip's rules with a clock: when it shows, what takes it away,
// and a title always given back (#11696). What needs a layout, a top layer or
// an accessibility tree is scripts/testing/tip-layer-ui.e2e.test.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { interfaceLayoutChoice } from "./interface-layout";
import { holdTitle } from "./tip-title";
import { installTipLayer, TIP_DELAY_MS, TIP_WARM_MS } from "./tip-layer";

let uninstall = () => {};
const $ = (id: string) => document.getElementById(id)!;
const over = (target: Element, init: PointerEventInit = {}) => target.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse", ...init }));
const press = (key: string) => document.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
const shown = () => {
  const tip = document.querySelector<HTMLElement>("[data-app-tip][data-open]");
  return tip ? tip.querySelector("span")!.textContent : null;
};
const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);
/** Past the fade of a tooltip that leaves. */
const fade = () => wait(60);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "requestAnimationFrame", "cancelAnimationFrame", "performance", "Date"] });
  document.documentElement.dataset.reducedMotion = "true";
  document.body.innerHTML = `
    <button id="one" title="Attach a file"><svg></svg></button>
    <button id="two" title="Record a note"><svg></svg></button>
    <button id="same" title="Send">Send</button>
    <div id="row" title="Two tickets"><button id="in-row">Open</button></div>
    <embed id="frame" title="A page">
    <p id="else">nothing</p>`;
  uninstall = installTipLayer(document);
});

afterEach(() => {
  uninstall();
  vi.useRealTimers();
  delete document.documentElement.dataset.reducedMotion;
});

describe("the one tooltip", () => {
  it("never draws over a tall block of words, and leaves that one to the system", async () => {
    const row = $("row");
    const box = vi.spyOn(row, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 400, 300));
    over(row);
    await wait(TIP_DELAY_MS * 4);
    expect([shown(), row.getAttribute("title")]).toEqual([null, "Two tickets"]);
    box.mockReturnValue(new DOMRect(0, 0, 400, 40));
    over($("else"));
    over(row);
    await wait(TIP_DELAY_MS);
    expect(shown()).toBe("Two tickets");
  });

  it("waits, then shows at once on the next control, and waits again after a pause", async () => {
    over($("one"));
    await wait(TIP_DELAY_MS - 1);
    expect([shown(), $("one").getAttribute("title")]).toEqual([null, "Attach a file"]);
    await wait(1);
    expect([shown(), $("one").getAttribute("title"), $("one").getAttribute("aria-label")]).toEqual(["Attach a file", "", "Attach a file"]);
    over($("else"));
    expect([shown(), $("one").getAttribute("title"), $("one").hasAttribute("aria-label")]).toEqual([null, "Attach a file", false]);
    await wait(TIP_WARM_MS - 50);
    over($("two"));
    await wait(20);
    expect(shown()).toBe("Record a note");
    over($("else"));
    await wait(TIP_WARM_MS + 10);
    over($("one"));
    await wait(TIP_DELAY_MS - 50);
    expect(shown()).toBeNull();
  });

  it("touches no control a pointer only crosses", async () => {
    const writes = vi.spyOn(Element.prototype, "setAttribute");
    for (let i = 0; i < 20; i++) { over($("one")); over($("two")); over($("else")); }
    await wait(TIP_DELAY_MS * 2);
    expect([shown(), writes.mock.calls.length]).toEqual([null, 0]);
    writes.mockRestore();
  });

  it("keeps one tooltip while the pointer moves inside a control", async () => {
    over($("in-row"));
    await wait(200);
    over($("row"));
    await wait(100);
    expect(shown()).toBe("Two tickets");
  });

  it("goes when the pointer reaches a link with a card of its own inside the control", async () => {
    $("in-row").setAttribute("data-own-card", "");
    over($("row"));
    await wait(TIP_DELAY_MS);
    expect(shown()).toBe("Two tickets");
    over($("in-row"));
    await fade();
    expect(shown()).toBeNull();
  });

  it("has nothing for a finger, a frame, a held button or a repeated text, whose system tooltip goes too", async () => {
    over($("one"), { pointerType: "touch" });
    await wait(400);
    expect(shown()).toBeNull();
    over($("frame"));
    await wait(400);
    expect([shown(), $("frame").getAttribute("title")]).toEqual([null, "A page"]);
    over($("one"), { buttons: 1 });
    await wait(400);
    expect([shown(), $("one").getAttribute("title")]).toEqual([null, "Attach a file"]);
    // the drag ends there: the system's tooltip has nothing to show either
    $("one").dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
    expect($("one").getAttribute("title")).toBe("");
    over($("same"));
    await wait(400);
    expect([shown(), $("same").getAttribute("title")]).toEqual([null, ""]);
    over($("else"));
    expect($("same").getAttribute("title")).toBe("Send");
  });

  it.each([
    ["a press", () => $("one").dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }))],
    ["Escape", () => press("Escape")],
    ["typing", () => press("a")],
    ["a scroll around it", () => document.body.dispatchEvent(new Event("scroll"))],
    ["a resize", () => window.dispatchEvent(new Event("resize"))],
  ])("goes at %s and stays away until the pointer comes back", async (_, act) => {
    over($("one"));
    await wait(TIP_DELAY_MS);
    act();
    await wait(1000);
    over($("one"));
    await wait(1000);
    expect([shown(), $("one").getAttribute("title")]).toEqual([null, ""]);
    over($("else"));
    expect($("one").getAttribute("title")).toBe("Attach a file");
    over($("one"));
    await wait(TIP_DELAY_MS);
    expect(shown()).toBe("Attach a file");
  });

  it("stays through a modifier key and a scroll elsewhere", async () => {
    over($("one"));
    await wait(TIP_DELAY_MS);
    press("Meta");
    $("row").dispatchEvent(new Event("scroll"));
    expect(shown()).toBe("Attach a file");
  });

  it("follows what the app writes while the title is taken", async () => {
    over($("one"));
    await wait(TIP_DELAY_MS);
    $("one").setAttribute("title", "Attach a photo");
    await wait(0);
    expect([shown(), $("one").getAttribute("title"), $("one").getAttribute("aria-label")]).toEqual(["Attach a photo", "", "Attach a photo"]);
    $("one").setAttribute("aria-label", "Photo");
    await wait(0);
    over($("else"));
    // the name the app wrote is the app's
    expect([$("one").getAttribute("title"), $("one").getAttribute("aria-label")]).toEqual(["Attach a photo", "Photo"]);
    over($("one"));
    await wait(TIP_DELAY_MS);
    $("one").removeAttribute("title");
    await fade();
    expect([shown(), $("one").hasAttribute("title")]).toEqual([null, false]);
    over($("else"));
    expect($("one").hasAttribute("title")).toBe(false);
  });

  it("gives every title back when it is removed", async () => {
    over($("one"));
    await wait(TIP_DELAY_MS);
    uninstall();
    expect([document.querySelector("[data-app-tip]"), $("one").getAttribute("title"), $("one").hasAttribute("aria-label")]).toEqual([null, "Attach a file", false]);
  });
});

it("ignores a hovering pen", async () => {
  over($("one"), { pointerType: "pen" });
  await wait(TIP_DELAY_MS);
  expect(shown()).toBeNull();
});

it("tracks an added and restored title under a resting pointer", async () => {
  const target = $("in-row");
  $("row").removeAttribute("title");
  over(target);
  for (const title of ["Open thread", "Open file"]) {
    $("row").title = title;
    await wait(TIP_DELAY_MS + 10);
    expect(shown()).toBe(title);
    $("row").removeAttribute("title");
    await fade();
    expect(shown()).toBeNull();
  }
});

it("suppresses both visual tooltips but preserves the name while hidden", async () => {
  localStorage.setItem("sagax.tooltips.v1", "off");
  try {
    over($("one"));
    await wait(TIP_DELAY_MS);
    expect(shown()).toBeNull();
    expect($("one").getAttribute("title")).toBe("");
    expect($("one").getAttribute("aria-label")).toBe("Attach a file");
  } finally {
    localStorage.removeItem("sagax.tooltips.v1");
  }
});

it("stops checking the contents of a long message once its title cannot match", () => {
  const bubble = document.createElement("div");
  bubble.title = "10:30";
  bubble.innerHTML = "<section><p>Report</p><table><tbody><tr><td>14</td></tr></tbody></table></section>";
  const check = vi.fn(() => true);
  Object.defineProperty(bubble.querySelector("table")!, "checkVisibility", { value: check });
  document.body.append(bubble);
  try {
    expect(holdTitle(bubble).standIn).toBe("aria-description");
    expect(bubble.getAttribute("aria-description")).toBe("10:30");
    expect(check).not.toHaveBeenCalled();
  } finally {
    bubble.remove();
  }
});

it("still recognizes a title assembled from visible words and alternative text", () => {
  const row = document.createElement("div");
  row.title = "Report 14";
  row.innerHTML = '<span>Report</span><span aria-hidden="true">extra</span><img alt="14">';
  document.body.append(row);
  try {
    expect(holdTitle(row).standIn).toBeNull();
  } finally {
    row.remove();
  }
});

describe("the chord in the tooltip", () => {
  const caps = () => [...document.querySelectorAll("[data-app-tip] > kbd > kbd")].map((key) => key.textContent);
  afterEach(() => interfaceLayoutChoice.set("sagax"));

  it("is drawn as key caps in the layout that asks for them, and stays in the words elsewhere", async () => {
    $("one").title = "Search (⌘K)";
    over($("one"));
    await wait(TIP_DELAY_MS);
    expect([shown(), caps()]).toEqual(["Search (⌘K)", []]);
    over($("else"));
    await fade();
    interfaceLayoutChoice.set("grok");
    over($("one"));
    await wait(TIP_DELAY_MS);
    expect([shown(), caps()]).toEqual(["Search", ["⌘", "K"]]);
    // a control without a chord shows none of the last one's
    over($("two"));
    await wait(TIP_DELAY_MS);
    expect([shown(), caps()]).toEqual(["Record a note", []]);
  });
});

it("skips visibility reads for titles that scroll past the pointer", async () => {
  const child = $("in-row");
  const visible = vi.fn(() => true);
  Object.defineProperty(child, "checkVisibility", { value: visible });
  over(child);
  document.body.dispatchEvent(new Event("scroll"));
  over($("else"));
  await wait(TIP_DELAY_MS);
  expect(visible).not.toHaveBeenCalled();
  expect($("row").title).toBe("Two tickets");

  over(child);
  document.body.dispatchEvent(new Event("scroll"));
  await wait(TIP_DELAY_MS);
  expect(shown()).toBeNull();
  expect($("row").title).toBe("");
  expect($("row").getAttribute("aria-description")).toBe("Two tickets");
});
