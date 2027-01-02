// @vitest-environment happy-dom
// #11475: rows drawn for the first time during a jump push its target away.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { centerWithin, holdCentered, keepLanding } from "./scroll-within";

const PANE = 400;
const HEIGHT = 5_000;
let scroller: HTMLElement;
/** Where the row starts in the thread, and its height: 100px tall, centred at offset - 150. */
let offset: number;
let frames: FrameRequestCallback[];
let release: () => void;

const rect = (top: number, height: number) => ({ top, height, bottom: top + height }) as DOMRect;
const row = () => {
  const element = document.createElement("div");
  element.getBoundingClientRect = () => rect(offset - scroller.scrollTop, 100);
  scroller.replaceChildren(element);
  return element;
};
const tick = (count: number) => {
  for (let i = 0; i < count; i++) for (const frame of frames.splice(0)) frame(performance.now());
};

beforeEach(() => {
  scroller = document.createElement("div");
  scroller.style.overflowY = "auto";
  document.body.append(scroller);
  Object.defineProperties(scroller, { clientHeight: { value: PANE }, scrollHeight: { value: HEIGHT } });
  scroller.getBoundingClientRect = () => rect(0, PANE);
  scroller.scrollTo = ((options: ScrollToOptions) => { scroller.scrollTop = options.top!; }) as typeof scroller.scrollTo;
  offset = 2_000;
  frames = [];
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => frames.push(callback));
  vi.stubGlobal("cancelAnimationFrame", () => { frames = []; });
});
afterEach(() => { release?.(); vi.unstubAllGlobals(); document.body.replaceChildren(); });

const land = () => {
  let target = row();
  centerWithin(target, "instant");
  release = holdCentered(() => ({ target }));
  return { replace: () => { target = row(); } };
};

describe("a jump holds its target in the middle until the thread rests", () => {
  it("centres it again after the rows above it took their real height", () => {
    land();
    expect(scroller.scrollTop).toBe(1_850);
    tick(2);
    offset = 2_600;
    tick(8);
    expect(scroller.scrollTop).toBe(2_450);
    // and once more, as the rows drawn by that move settle in turn
    offset = 2_700;
    tick(8);
    expect(scroller.scrollTop).toBe(2_550);
  });

  it("centres the words found, not the whole message", () => {
    const target = row();
    const range = { getBoundingClientRect: () => rect(offset + 300 - scroller.scrollTop, 20) } as Range;
    centerWithin(target, "instant");
    release = holdCentered(() => ({ target, range }));
    tick(8);
    expect(scroller.scrollTop).toBe(2_110);
  });

  it("follows a message that a re-render replaced", () => {
    const jump = land();
    offset = 2_300;
    jump.replace();
    tick(8);
    expect(scroller.scrollTop).toBe(2_150);
  });

  it("stops at the thread's end", () => {
    land();
    offset = HEIGHT - 100;
    tick(40);
    expect(scroller.scrollTop).toBe(HEIGHT - PANE);
    expect(frames).toHaveLength(0);
  });

  it("puts its target back before the paint when rows change height", () => {
    expect(keepLanding(scroller)).toBe(false);
    land();
    tick(2);
    offset = 2_600;
    expect(keepLanding(scroller)).toBe(true);
    expect(scroller.scrollTop).toBe(2_450);
    tick(30);
    expect(keepLanding(scroller)).toBe(false);
  });

  it("ends once the thread rested, so a later change is not its own", () => {
    land();
    tick(30);
    expect(frames).toHaveLength(0);
    offset = 3_000;
    tick(10);
    expect(scroller.scrollTop).toBe(1_850);
  });

  it.each(["wheel", "touchstart", "pointerdown", "keydown"])("gives way to the reader (%s)", (gesture) => {
    land();
    tick(1);
    window.dispatchEvent(new Event(gesture));
    offset = 2_600;
    tick(20);
    expect(scroller.scrollTop).toBe(1_850);
  });
});

describe("with ordinary motion the thread glides to the target", () => {
  let drawn: number;
  let gone: boolean;
  let zoom: number;
  beforeEach(() => {
    gone = false;
    zoom = 1;
    Object.defineProperty(scroller, "currentCSSZoom", { get: () => zoom });
  });
  let travel: { playState: string; play(): void; pause(): void; cancel(): void };
  let animate: ReturnType<typeof vi.fn>;
  const glide = () => {
    const thread = document.createElement("div");
    const target = document.createElement("div");
    thread.append(target);
    scroller.replaceChildren(thread);
    drawn = 0;
    thread.getBoundingClientRect = () => rect((drawn - scroller.scrollTop) * zoom, HEIGHT * zoom);
    target.getBoundingClientRect = () => rect((offset + drawn - scroller.scrollTop) * zoom, 100 * zoom);
    travel = { playState: "running", play() { this.playState = "running"; }, pause() { this.playState = "paused"; }, cancel() { this.playState = "idle"; drawn = 0; } };
    animate = vi.fn((frames: { transform: string[] }) => {
      drawn = parseFloat(/-?[\d.]+/.exec(frames.transform[0]!)![0]);
      return travel;
    });
    thread.animate = animate as unknown as typeof thread.animate;
    release = holdCentered(() => gone ? null : { target }, true);
    return target;
  };
  const shown = (target: HTMLElement) => target.getBoundingClientRect().top;

  it("starts where the reader is when the target is near", () => {
    scroller.scrollTop = 1_400;
    const target = glide();
    const before = shown(target);
    tick(1);
    expect(scroller.scrollTop).toBe(1_850);
    expect(shown(target)).toBe(before);
    expect(travel.playState).toBe("paused");
    tick(1);
    expect(travel.playState).toBe("running");
  });

  it("keeps the reader's place on screen until the rows on the way are drawn", () => {
    scroller.scrollTop = 1_400;
    const target = glide();
    const held = document.createElement("div");
    held.dataset.virtualRow = "held";
    held.getBoundingClientRect = () => ({ ...rect(1_800 - scroller.scrollTop, 96), width: 300 });
    const far = held.cloneNode() as HTMLElement;
    far.getBoundingClientRect = () => ({ ...rect(4_000 - scroller.scrollTop, 96), width: 300 });
    target.parentElement!.append(held, far);
    tick(3);
    expect(scroller.scrollTop).toBe(1_400);
    expect(animate).not.toHaveBeenCalled();
    expect(held.style.contentVisibility).toBe("visible");
    expect(far.style.contentVisibility).toBe("");
    held.dataset.virtualRow = "live";
    tick(1);
    expect(scroller.scrollTop).toBe(1_850);
    expect(animate).toHaveBeenCalledOnce();
    release();
    expect(held.style.contentVisibility).toBe("");
  });

  it.each([true, false])("holds its own row drawn before that row has a box again (glide %s)", (animateJump) => {
    scroller.scrollTop = 1_400;
    const target = glide();
    release();
    const row = target.parentElement!;
    row.className = "transcript-row";
    release = holdCentered(() => ({ target }), animateJump);
    expect(row.style.contentVisibility).toBe("visible");
    release();
    expect(row.style.contentVisibility).toBe("");
  });

  it.each(["wheel", "touchstart", "pointerdown", "keydown"])("never leaves when the reader takes over before it does (%s)", (gesture) => {
    scroller.scrollTop = 1_400;
    glide();
    window.dispatchEvent(new Event(gesture));
    tick(20);
    expect(scroller.scrollTop).toBe(1_400);
    expect(animate).not.toHaveBeenCalled();
    expect(frames).toHaveLength(0);
  });

  it("does not wait for ever for a row that is never drawn", () => {
    const target = glide();
    const held = document.createElement("div");
    held.dataset.virtualRow = "held";
    held.getBoundingClientRect = () => ({ ...rect(1_900 - scroller.scrollTop, 96), width: 300 });
    target.parentElement!.append(held);
    tick(20);
    expect(scroller.scrollTop).toBe(1_850);
  });

  it.each([[0, 400], [4_600, -400]])("covers the last height of the pane when it is far (from %i)", (from, way) => {
    scroller.scrollTop = from;
    glide();
    tick(1);
    expect(scroller.scrollTop).toBe(1_850);
    expect(drawn).toBe(way);
  });

  it("keeps to its way while rows take their real height, and holds until it ends", () => {
    scroller.scrollTop = 1_400;
    const target = glide();
    tick(2);
    drawn = 200;
    offset = 2_600;
    keepLanding(scroller);
    expect(shown(target)).toBe(150 + 200);
    tick(40);
    expect(frames).toHaveLength(1);
    drawn = 0;
    travel.playState = "finished";
    tick(1);
    expect(frames).toHaveLength(0);
    expect(shown(target)).toBe(150);
  });

  it("stops where it shows when the reader takes over", () => {
    scroller.scrollTop = 1_400;
    const target = glide();
    tick(2);
    drawn = 200;
    window.dispatchEvent(new Event("wheel"));
    expect(travel.playState).toBe("idle");
    expect(shown(target)).toBe(350);
    expect(frames).toHaveLength(0);
  });

  it("leaves the place of another thread alone when the reader goes there on the way", () => {
    scroller.scrollTop = 1_400;
    const target = glide();
    tick(2);
    drawn = 200;
    expect(shown(target)).toBe(350);
    gone = true;
    scroller.scrollTop = 4_600;
    release();
    expect(travel.playState).toBe("idle");
    expect(scroller.scrollTop).toBe(4_600);
  });

  it("travels the same way on a page the text size zooms", () => {
    zoom = 1.25;
    scroller.scrollTop = 1_400;
    const target = glide();
    const before = shown(target);
    tick(1);
    expect(scroller.scrollTop).toBe(1_850);
    expect(shown(target)).toBeCloseTo(before);
    drawn = 0;
    travel.playState = "finished";
    tick(3);
    expect(scroller.scrollTop).toBe(1_850);
  });
});

describe("the room a target is centred in", () => {
  const place = (height: number, bars: number) => {
    const shell = document.createElement("div");
    const banners = document.createElement("div");
    banners.className = "chat-banners";
    banners.getBoundingClientRect = () => rect(-bars, bars);
    const wrap = document.createElement("div");
    document.body.append(shell);
    shell.append(banners, wrap);
    wrap.append(scroller);
    scroller.style.scrollPaddingTop = "80px";
    scroller.style.scrollPaddingBottom = "100px";
    const target = row();
    target.getBoundingClientRect = () => rect(offset - scroller.scrollTop, height);
    centerWithin(target, "instant");
    return target.getBoundingClientRect().top;
  };

  it("leaves the header's room when no bar is shown", () => expect(place(100, 0)).toBe(80 + 60));
  it("does not leave it twice under the pinned bar", () => {
    expect(place(100, 122)).toBe(100);
    // it fits between the bar and the message box
    expect(place(290, 122)).toBe(5);
  });
  it("shows the start of a message taller than the room", () => {
    expect(place(500, 0)).toBe(80);
    expect(place(500, 122)).toBe(0);
  });
});
