// The transcript viewport shared by 1:1 chats and rooms: which rows mount,
// when the pane follows the bottom, and how it holds still while rows are
// prepended. Run against a small stand-in for React's hooks (the suite has
// no DOM) and a scroller whose height is its mounted row count.
import type { DependencyList } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const react = vi.hoisted(() => {
  type Committed = { deps?: DependencyList; cleanup?: void | (() => void) };
  type Pending = { slot: number; layout: boolean; deps?: DependencyList; run: () => void | (() => void) };
  const runtime = { slots: [] as unknown[], cursor: 0, dirty: false, pending: [] as Pending[], phase: "render" };
  const same = (a?: DependencyList, b?: DependencyList) =>
    Boolean(a && b && a.length === b.length && a.every((value, index) => Object.is(value, b[index])));
  const effect = (layout: boolean) => (run: () => void | (() => void), deps?: DependencyList) => {
    const slot = runtime.cursor++;
    if (same((runtime.slots[slot] as Committed | undefined)?.deps, deps)) return;
    runtime.pending.push({ slot, layout, deps, run });
  };
  const memo = <T,>(factory: () => T, deps: DependencyList): T => {
    const slot = runtime.cursor++;
    const held = runtime.slots[slot] as { value: T; deps: DependencyList } | undefined;
    if (held && same(held.deps, deps)) return held.value;
    const value = factory();
    runtime.slots[slot] = { value, deps };
    return value;
  };
  const hooks = {
    useState<T>(initial: T | (() => T)) {
      const slot = runtime.cursor++;
      if (!runtime.slots[slot]) {
        const cell = {
          value: typeof initial === "function" ? (initial as () => T)() : initial,
          set: (next: T | ((current: T) => T)) => {
            const value = typeof next === "function" ? (next as (current: T) => T)(cell.value) : next;
            if (Object.is(value, cell.value)) return;
            cell.value = value;
            runtime.dirty = true;
          },
        };
        runtime.slots[slot] = cell;
      }
      const cell = runtime.slots[slot] as { value: T; set: (next: T | ((current: T) => T)) => void };
      return [cell.value, cell.set] as const;
    },
    useRef<T>(initial: T) {
      const slot = runtime.cursor++;
      return (runtime.slots[slot] ??= { current: initial }) as { current: T };
    },
    useMemo: memo,
    useCallback: <T,>(callback: T, deps: DependencyList) => memo(() => callback, deps),
    useEffect: effect(false),
    useLayoutEffect: effect(true),
  };
  /** Render until state settles: a render-phase update re-renders before
   * committing, as React does; layout effects run before passive ones. */
  function render(draw: () => void, commit: () => void) {
    for (let pass = 0; pass < 20; pass++) {
      runtime.cursor = 0;
      runtime.dirty = false;
      runtime.pending = [];
      draw();
      if (runtime.dirty) continue;
      commit();
      const pending = [...runtime.pending.filter((e) => e.layout), ...runtime.pending.filter((e) => !e.layout)];
      for (const { slot, deps, run, layout } of pending) {
        runtime.phase = layout ? "layout" : "passive";
        (runtime.slots[slot] as Committed | undefined)?.cleanup?.();
        runtime.slots[slot] = { deps, cleanup: run() };
      }
      runtime.phase = "idle";
      if (!runtime.dirty) return;
    }
    throw new Error("render did not settle");
  }
  return { runtime, hooks, render };
});
vi.mock("react", async (original) => ({ ...await original<typeof import("react")>(), ...react.hooks }));

const store = vi.hoisted(() => ({
  selectStream: undefined as undefined | ((state: { streaming: Record<string, string> }) => unknown),
  state: {
    focusMessage: null as null | { threadId: string; messageId: string; matchText?: string; segment?: true; nonce: number; consumed: boolean },
    loadingOlder: {} as Record<string, true>,
  },
  dispatch: (() => {}) as (action: unknown) => void,
}));
vi.mock("@/state/store", () => ({ useStore: () => store }));
// Scrolling a search hit into view needs the real DOM; the window around it
// is what this suite checks.
vi.mock("@/lib/focus-message", () => ({ useFocusMessage: () => {} }));

vi.mock("@/state/store-selector", async () => {
  const { useStore } = await import("@/state/store");
  return {
    useStoreSelector: (select: (state: import("@/state/store").AppState) => unknown) => select(useStore().state),
    useStoreDispatch: () => useStore().dispatch,
    // Empty on purpose: this suite checks the instant jump. A glide starts
    // only while a reply is being written, and none of these cases is one.
    useStreamSelector: (select: NonNullable<typeof store.selectStream>) => { store.selectStream = select; return select({ streaming: {} }); },
  };
});

import { keepReadPlace } from "@/lib/kept-read-place";
import { useTranscriptViewport } from "./use-transcript-viewport";

type Row = { id: string; role?: "user" | "bot"; sendId?: string };
const rows = (count: number, from = 0): Row[] => Array.from({ length: count }, (_, index) => ({ id: `m${from + index}` }));

const ROW = 50;
class Scroller {
  rows = 0;
  extra = 0;
  scrollTop = 0;
  clientHeight = 400;
  clientWidth = 400;
  calls: ScrollToOptions[] = [];
  /** What the pane holds, and whether a page is drawn over it. */
  inside = new Set<unknown>();
  inert = false;
  contains(node: unknown) { return this.inside.has(node); }
  closest(selector: string) { return selector === "[inert]" && this.inert ? this : null; }
  /** Which effect phase issued each scrollTo (layout runs before paint). */
  phases: string[] = [];
  get scrollHeight() {
    return this.rows * ROW + this.extra;
  }
  get bottom() {
    return Math.max(0, this.scrollHeight - this.clientHeight);
  }
  /** Where the pane sits on screen: moves when a banner shows above it. */
  paneTop = 0;
  getBoundingClientRect() {
    return { top: this.paneTop };
  }
  private listeners = new Map<string, Set<(event?: unknown) => void>>();
  addEventListener(type: string, listener: (event?: unknown) => void) {
    this.listeners.set(type, (this.listeners.get(type) ?? new Set()).add(listener));
  }
  removeEventListener(type: string, listener: (event?: unknown) => void) {
    this.listeners.get(type)?.delete(listener);
  }
  fire(type: string, event?: unknown) {
    for (const listener of this.listeners.get(type) ?? []) listener(event);
  }
  /** The browser's scroll event, after a move. */
  scrolled() {
    this.fire("scroll");
  }
  scrollTo(options: ScrollToOptions) {
    this.calls.push(options);
    this.phases.push(react.runtime.phase);
    this.scrollTop = Math.max(0, Math.min(options.top ?? this.scrollTop, this.bottom));
  }
}

class FakeElement {
  parentElement: FakeElement | null = null;
  scrollHeight = 0;
  clientHeight = 0;
  scrollTop = 0;
  constructor(readonly tag = "div", readonly role?: string) {}
  closest(selector: string): FakeElement | null {
    const parts = selector.split(",").map((part) => part.trim());
    const matches = (node: FakeElement) => parts.includes(node.tag) || Boolean(node.role && parts.includes(`[role="${node.role}"]`));
    if (matches(this)) return this;
    return this.parentElement?.closest(selector) ?? null;
  }
}

type Props = Parameters<typeof useTranscriptViewport<Row>>[0];
let scroller: Scroller;
let frames: FrameRequestCallback[];
let keyListeners: Set<(event: Partial<KeyboardEvent>) => void>;
let observers: number;
/** The ResizeObserver callbacks, and what each one watches. */
let resizeWatch: { callback: () => void; targets: unknown[]; boxes: (ResizeObserverBoxOptions | undefined)[] }[];
let dispatched: unknown[];

function mount(initial: Partial<Props> = {}) {
  let props: Props = { ownerId: "bot", threadId: "thread", messages: rows(10), pinOn: [false], ...initial };
  let result!: ReturnType<typeof useTranscriptViewport<Row>>;
  const draw = () => {
    result = useTranscriptViewport(props);
  };
  // what React's commit does before layout effects: attach refs, lay out rows
  // (a browser clamps scrollTop when the content gets shorter)
  const commit = () => {
    result.scrollRef.current = scroller as unknown as HTMLDivElement;
    result.transcriptRef.current = {} as HTMLDivElement;
    scroller.rows = result.windowedMessages.length;
    scroller.scrollTop = Math.min(scroller.scrollTop, scroller.bottom);
  };
  const flushFrames = () => {
    const queued = frames;
    frames = [];
    for (const frame of queued) frame(0);
  };
  react.render(draw, commit);
  return {
    get current() {
      return result;
    },
    rerender(next: Partial<Props>) {
      props = { ...props, ...next };
      react.render(draw, commit);
    },
    /** A user event: handlers run, then React re-renders, then the frame. */
    act(handler: () => void) {
      handler();
      react.render(draw, commit);
      flushFrames();
    },
  };
}

beforeEach(() => {
  react.runtime.slots = [];
  scroller = new Scroller();
  frames = [];
  keyListeners = new Set();
  observers = 0;
  resizeWatch = [];
  dispatched = [];
  store.state.focusMessage = null;
  store.state.loadingOlder = {};
  store.dispatch = (action) => dispatched.push(action);
  vi.stubGlobal("window", {
    addEventListener: (_: string, listener: (event: Partial<KeyboardEvent>) => void) => keyListeners.add(listener),
    removeEventListener: (_: string, listener: (event: Partial<KeyboardEvent>) => void) => keyListeners.delete(listener),
  });
  vi.stubGlobal("requestAnimationFrame", (frame: FrameRequestCallback) => frames.push(frame));
  vi.stubGlobal("ResizeObserver", class {
    watch: { callback: () => void; targets: unknown[]; boxes: (ResizeObserverBoxOptions | undefined)[] };
    constructor(callback: () => void) {
      observers++;
      this.watch = { callback, targets: [], boxes: [] };
      resizeWatch.push(this.watch);
    }
    observe(target: unknown, options?: ResizeObserverOptions) {
      this.watch.targets.push(target);
      this.watch.boxes.push(options?.box);
    }
    disconnect() {
      resizeWatch = resizeWatch.filter((watch) => watch !== this.watch);
    }
  });
  vi.stubGlobal("IntersectionObserver", class {
    constructor() {}
    observe() {}
    disconnect() {}
  });
  // The few DOM classes the hook tests a gesture's target against: an element
  // matches a selector by its tag or role, and has no scrollable ancestor.
  vi.stubGlobal("Element", FakeElement);
  vi.stubGlobal("HTMLElement", FakeElement);
  vi.stubGlobal("HTMLTextAreaElement", class extends FakeElement { constructor() { super("textarea"); } });
  vi.stubGlobal("HTMLInputElement", class extends FakeElement { constructor() { super("input"); } });
  vi.stubGlobal("getComputedStyle", () => ({ overflowY: "visible" }));
  return () => vi.unstubAllGlobals();
});

const press = (key: string, target: unknown = {}) => {
  for (const listener of keyListeners) listener({ key, target } as unknown as KeyboardEvent);
};

describe("transcript viewport", () => {
  it("opens on the last message before paint, not after the first frame", () => {
    const view = mount({ ownerId: "room-a", threadId: "room-a-main", messages: rows(30) });
    expect(view.current.following).toBe(true);
    expect(scroller.scrollTop).toBe(scroller.bottom);
    expect(scroller.phases[0]).toBe("layout");
  });

  it("keeps following when settling rows move the scroll position, and the growth re-pins the end", () => {
    const view = mount({ messages: rows(30) });
    expect(view.current.following).toBe(true);
    const left = scroller.scrollTop;
    // A link opens against estimated row sizes. The real rows then change
    // the scroll height and the browser reports a lower position, still
    // short of the last message. That is layout, not the reader scrolling up.
    scroller.extra = 240;
    scroller.scrollTop = left - 80;
    view.act(() => view.current.scrollHandlers.onScroll());
    expect(view.current.following).toBe(true);
    for (const watch of resizeWatch) {
      if (watch.targets.includes(scroller)) watch.callback();
    }
    expect(scroller.scrollTop).toBe(scroller.bottom);
  });

  it("hides the jump pill once a jump settles on the bottom, even when the last step clamped upward", () => {
    const view = mount({ messages: rows(30) });
    scroller.scrollTop = 400;
    view.act(() => view.current.scrollHandlers.onScroll());
    expect(view.current.following).toBe(false);
    // The content above the fold was shorter than its estimate, so the
    // browser clamps onto the real end from a higher scroll offset.
    scroller.extra = -900;
    scroller.scrollTop = scroller.bottom;
    view.act(() => view.current.scrollHandlers.onScroll());
    // Still there once the rows had their frame to give the place back.
    view.act(() => { for (let count = 0; count < 2; count++) for (const step of frames.splice(0)) step(0); });
    expect(scroller.scrollTop).toBe(scroller.bottom);
    expect(view.current.following).toBe(true);
  });

  it("does not follow the end while a shorter thread is still giving the reader's place back", () => {
    const view = mount({ messages: rows(30) });
    scroller.scrollTop = 400;
    view.act(() => view.current.scrollHandlers.onScroll());
    scroller.extra = -900;
    scroller.scrollTop = scroller.bottom;
    view.act(() => view.current.scrollHandlers.onScroll());
    expect(view.current.following).toBe(false);
    // The rows above were measured and the scroller moved with them.
    scroller.scrollTop = scroller.bottom - 100;
    view.act(() => { for (let count = 0; count < 2; count++) for (const step of frames.splice(0)) step(0); });
    expect(view.current.following).toBe(false);
  });

  it("opening a room lands on its last message at once: no smooth scroll, no glide", () => {
    const view = mount({ ownerId: "room-a", threadId: "room-a-main", messages: rows(30) });
    expect(scroller.scrollTop).toBe(scroller.bottom);
    expect(scroller.calls.length).toBeGreaterThan(0);
    expect(scroller.calls.every((call) => call.behavior === undefined || call.behavior === "auto" || call.behavior === "instant")).toBe(true);

    // another room: the same direct landing
    scroller.calls = [];
    view.rerender({ ownerId: "room-b", threadId: "room-b-main", messages: rows(24) });
    expect(scroller.scrollTop).toBe(scroller.bottom);
    expect(scroller.calls.some((call) => call.behavior === "smooth")).toBe(false);
  });

  it("Jump to latest jumps instead of gliding under reduced motion", () => {
    vi.stubGlobal("window", {
      addEventListener: (_: string, listener: (event: Partial<KeyboardEvent>) => void) => keyListeners.add(listener),
      removeEventListener: (_: string, listener: (event: Partial<KeyboardEvent>) => void) => keyListeners.delete(listener),
      matchMedia: (query: string) => ({ matches: query === "(prefers-reduced-motion: reduce)" }),
    });
    const view = mount({ messages: rows(30) });
    scroller.calls = [];
    view.act(() => view.current.jumpToLatest());
    expect(scroller.calls.at(-1)?.behavior).toBe("auto");
  });

  it("goes to the end when the live topic is asked for", () => {
    const view = mount({ messages: rows(30) });
    view.act(() => view.current.scrollHandlers.onWheel({ deltaY: -40, deltaX: 0 } as never));
    scroller.scrollTop = 100;
    store.state.focusMessage = { threadId: "thread", messageId: "", segment: true, nonce: 1, consumed: false };
    view.act(() => {});
    expect(view.current.following).toBe(true);
    expect(scroller.scrollTop).toBe(scroller.bottom);
    expect(dispatched).toContainEqual({ type: "focusMessageConsumed", nonce: 1 });
  });

  it("follows new rows to the bottom until the reader scrolls up", () => {
    const view = mount({ messages: rows(10) });
    expect(view.current.following).toBe(true);
    expect(scroller.scrollTop).toBe(scroller.bottom);

    view.rerender({ messages: rows(11) });
    expect(scroller.scrollTop).toBe(11 * ROW - 400);

    // the composer growing (or a busy flip) re-pins a following reader too
    scroller.extra = 80;
    view.rerender({ pinOn: [true] });
    expect(scroller.scrollTop).toBe(11 * ROW + 80 - 400);

    view.act(() => view.current.scrollHandlers.onWheel({ deltaY: -40, deltaX: 0 } as never));
    expect(view.current.following).toBe(false);
    const reading = scroller.scrollTop;
    view.rerender({ messages: rows(12) });
    expect(scroller.scrollTop).toBe(reading);
  });

  it("stays where the reader opens something in a row, as it grows (#10173)", () => {
    const view = mount({ messages: rows(10) });
    const reading = scroller.scrollTop;
    view.act(() => scroller.fire("sagax:reader-opens"));
    expect(view.current.following).toBe(false);
    view.rerender({ messages: rows(12) });
    expect(scroller.scrollTop).toBe(reading);
  });

  it("follows a late dock inset and keeps a reader's position after detaching", () => {
    const view = mount({ messages: rows(30) });
    const watch = resizeWatch.find(({ targets }) => targets.includes(view.current.transcriptRef.current))!;
    const transcript = watch.targets.indexOf(view.current.transcriptRef.current);
    expect(watch.boxes[transcript]).toBe("border-box");

    // The content box is unchanged. The padding under the last row grows.
    scroller.extra = 72;
    watch.callback();
    expect(scroller.scrollTop).toBe(scroller.bottom);

    view.act(() => view.current.scrollHandlers.onWheel({ deltaY: -80, deltaX: 0 } as never));
    scroller.scrollTop -= 100;
    const reading = scroller.scrollTop;
    scroller.extra += 72;
    watch.callback();
    expect(scroller.scrollTop).toBe(reading);

    view.act(() => view.current.jumpToLatest());
    expect(scroller.scrollTop).toBe(scroller.bottom);
  });

  it("keeps the bottom in view when the pane gets shorter, and a reader's rows still when it moves", () => {
    const view = mount({ messages: rows(30) });
    const paneResized = () => {
      for (const watch of resizeWatch) if (watch.targets.includes(scroller)) watch.callback();
    };
    expect(scroller.scrollTop).toBe(scroller.bottom);

    // a banner shows above the transcript: the pane is pushed down and gets
    // shorter, and a following reader still sees the end of the turn
    scroller.paneTop = 92;
    scroller.clientHeight = 308;
    paneResized();
    expect(scroller.scrollTop).toBe(scroller.bottom);

    // reading higher up: the banner going away moves the pane up by as much,
    // and the rows being read stay where they are on screen
    view.act(() => view.current.scrollHandlers.onWheel({ deltaY: -40, deltaX: 0 } as never));
    scroller.scrollTop = 500;
    scroller.paneTop = 0;
    scroller.clientHeight = 400;
    paneResized();
    expect(view.current.following).toBe(false);
    expect(scroller.scrollTop).toBe(500 - 92);
  });

  describe("a reader who does not follow (#10559)", () => {
    const resized = () => {
      for (const watch of resizeWatch) watch.callback();
    };
    const frame = () => {
      for (const step of frames.splice(0)) step(0);
    };
    /** At the end, with follow off: they took the scrollbar there. */
    const releasedAtEnd = () => {
      const view = mount({ messages: rows(30) });
      scroller.scrolled();
      view.act(() =>
        view.current.scrollHandlers.onPointerDown({ target: scroller, nativeEvent: { offsetX: 404 } } as never),
      );
      expect(view.current.following).toBe(false);
      expect(scroller.scrollTop).toBe(scroller.bottom);
      return view;
    };
    const narrow = () => {
      scroller.clientWidth -= 140;
      scroller.extra += 300;
      resized();
    };

    it("keeps the end in view when the pane narrows and the rows wrap taller", () => {
      releasedAtEnd();
      narrow();
      expect(scroller.scrollTop).toBe(scroller.bottom);
      // and again, as a panel slides in over several frames
      narrow();
      expect(scroller.scrollTop).toBe(scroller.bottom);
    });

    it("keeps the end in view when the pane only gets shorter", () => {
      releasedAtEnd();
      scroller.clientHeight -= 120;
      resized();
      expect(scroller.scrollTop).toBe(scroller.bottom);
      // and when it gets taller while the rows grow with it
      scroller.clientHeight += 40;
      scroller.extra += 300;
      resized();
      expect(scroller.scrollTop).toBe(scroller.bottom);
    });

    it("keeps the end when the message box grows a frame after the pane narrowed, and no longer than that", () => {
      releasedAtEnd();
      narrow();
      scroller.extra += 36;
      frame();
      scroller.scrolled();
      resized();
      expect(scroller.scrollTop).toBe(scroller.bottom);
      const reading = scroller.scrollTop;
      for (let count = 0; count < 10; count++) frame();
      expect(frames).toHaveLength(0);
      scroller.extra += 300;
      resized();
      expect(scroller.scrollTop).toBe(reading);
    });

    it("does not take the end it kept for the reader's own scroll: a growing reply still leaves them there", () => {
      const view = releasedAtEnd();
      narrow();
      view.act(() => view.current.scrollHandlers.onScroll());
      expect(view.current.following).toBe(false);
      for (let count = 0; count < 10; count++) frame();
      const reading = scroller.scrollTop;
      scroller.extra += 300;
      resized();
      expect(scroller.scrollTop).toBe(reading);
      // their own scroll to the end follows again
      scroller.scrollTop = scroller.bottom;
      view.act(() => view.current.scrollHandlers.onScroll());
      expect(view.current.following).toBe(true);
    });

    it("follows again when they scroll back to the end the pane kept for them", () => {
      const view = releasedAtEnd();
      narrow();
      view.act(() => view.current.scrollHandlers.onScroll());
      view.act(() => {
        scroller.scrollTop -= 200;
        view.current.scrollHandlers.onScroll();
      });
      view.act(() => {
        scroller.scrollTop = scroller.bottom;
        view.current.scrollHandlers.onScroll();
      });
      expect(view.current.following).toBe(true);
    });

    it("keeps their place when the pane narrows after they scrolled up", () => {
      releasedAtEnd();
      scroller.scrollTop = 500;
      scroller.scrolled();
      narrow();
      expect(scroller.scrollTop).toBe(500);
    });

    it("lets them leave the end while the pane is still narrowing", () => {
      releasedAtEnd();
      scroller.clientWidth -= 20;
      scroller.extra += 40;
      scroller.scrollTop -= 60;
      scroller.scrolled();
      const reading = scroller.scrollTop;
      resized();
      expect(scroller.scrollTop).toBe(reading);
    });

    it("is not pulled by a reply that grows, nor afterwards by a narrower pane", () => {
      releasedAtEnd();
      const reading = scroller.scrollTop;
      scroller.extra += 300;
      resized();
      expect(scroller.scrollTop).toBe(reading);
      // the last line is below the fold now: they are no longer at the end
      narrow();
      expect(scroller.scrollTop).toBe(reading);
    });

    it("stays on their row when earlier rows mount above it", () => {
      const view = mount({ messages: rows(300) });
      scroller.scrollTop = 200;
      scroller.scrolled();
      view.act(() => view.current.showEarlier());
      const reading = scroller.scrollTop;
      expect(reading).toBe(200 + 120 * ROW);
      resized();
      expect(scroller.scrollTop).toBe(reading);
    });

    it("stays on their row when an older page arrives, even as the pane narrows", () => {
      const view = mount({ messages: rows(50, 100) });
      scroller.scrollTop = 300;
      scroller.scrolled();
      view.act(() => view.current.loadOlder());
      view.rerender({ messages: [...rows(50, 50), ...rows(50, 100)] });
      const reading = scroller.scrollTop;
      expect(reading).toBe(300 + 50 * ROW);
      scroller.clientWidth -= 20;
      resized();
      expect(scroller.scrollTop).toBe(reading);
    });
  });

  it("does not read the glide's late scroll event as the return of a reader who took the bar (#10866)", () => {
    const view = mount({ messages: rows(30) });
    const grab = () => view.act(() =>
      view.current.scrollHandlers.onPointerDown({ target: scroller, nativeEvent: { offsetX: 404 } } as never));
    const scrollTo = (top: number) => view.act(() => {
      scroller.scrollTop = top;
      view.current.scrollHandlers.onScroll();
    });
    scrollTo(scroller.bottom - 1);
    scroller.scrollTop = scroller.bottom; // the glide's last step, its event still to come
    grab();
    scrollTo(scroller.bottom);
    expect(view.current.following).toBe(false);
    // their own way back to the end does follow again
    scrollTo(200);
    scrollTo(scroller.bottom);
    expect(view.current.following).toBe(true);
  });

  it.each([
    { press: "a click", ms: 120, drag: 0, away: 0, follows: true },
    { press: "a press held without moving", ms: 900, drag: 0, away: 0, follows: false },
    { press: "a quick drag away from the end", ms: 120, drag: -60, away: 0, follows: false },
    { press: "a click by a reader already higher up", ms: 120, drag: 0, away: 300, follows: false },
  ])("$press on the drawn thumb while the reply grows: follows again is $follows (#10866)", ({ ms, drag, away, follows }) => {
    const view = mount({ messages: rows(30) });
    const held = (detail: boolean, timeStamp: number) => view.act(() => scroller.fire("sagax:bar-held", { detail, timeStamp }));
    if (away) view.act(() => { press("PageUp"); scroller.scrollTop -= away; view.current.scrollHandlers.onScroll(); });
    held(true, 1_000);
    expect(view.current.following).toBe(false);
    view.act(() => { if (drag) { scroller.scrollTop += drag; view.current.scrollHandlers.onScroll(); } });
    const place = scroller.scrollTop;
    scroller.extra = 66; // three lines written under the press
    held(false, 1_000 + ms);
    expect(view.current.following).toBe(follows);
    expect(scroller.scrollTop).toBe(follows ? scroller.bottom : place);
  });

  it("treats scrollbar grabs, scroll keys and a dragging finger as leaving the bottom", () => {
    const view = mount({ messages: rows(30) });
    view.act(() =>
      view.current.scrollHandlers.onPointerDown({ target: scroller, nativeEvent: { offsetX: 404 } } as never),
    );
    expect(view.current.following).toBe(false);

    // scrolling back down to the end resumes following
    view.act(() => {
      scroller.scrollTop = 200;
      view.current.scrollHandlers.onScroll();
    });
    expect(view.current.following).toBe(false);
    view.act(() => {
      scroller.scrollTop = scroller.bottom;
      view.current.scrollHandlers.onScroll();
    });
    expect(view.current.following).toBe(true);

    // ArrowUp in the composer edits; outside it, it scrolls
    view.act(() => press("ArrowUp", new HTMLTextAreaElement()));
    expect(view.current.following).toBe(true);
    view.act(() => press("PageUp"));
    expect(view.current.following).toBe(false);

    view.act(() => view.current.scrollHandlers.onWheel({ deltaY: 30, deltaX: 0 } as never));
    expect(view.current.following).toBe(true);
    view.act(() => view.current.scrollHandlers.onTouchStart({ touches: [{ clientY: 100 }] } as never));
    view.act(() => view.current.scrollHandlers.onTouchMove({ touches: [{ clientY: 110 }] } as never));
    expect(view.current.following).toBe(false);
  });

  it("End follows the growing tail again, unless the key belongs to a control", () => {
    const view = mount({ messages: rows(30) });
    view.act(() => press("PageUp"));
    scroller.scrollTop -= 300;
    view.act(() => view.current.scrollHandlers.onScroll());
    const held = scroller.scrollTop;
    for (const target of [new HTMLTextAreaElement(), new HTMLInputElement(), new FakeElement("div", "menu")]) {
      view.act(() => press("End", target));
      expect(view.current.following).toBe(false);
      expect(scroller.scrollTop).toBe(held);
    }

    const preventDefault = vi.fn();
    view.act(() => {
      for (const listener of keyListeners) listener({ key: "End", preventDefault });
      scroller.extra += 32;
    });
    expect(view.current.following).toBe(true);
    expect(preventDefault).toHaveBeenCalledOnce();
    expect(scroller.scrollTop).toBe(scroller.bottom);
  });

  it("leaves End to another pane, a player, a modified key and a page over the chat", () => {
    const view = mount({ messages: rows(30) });
    view.act(() => press("PageUp"));
    scroller.scrollTop -= 300;
    view.act(() => view.current.scrollHandlers.onScroll());
    const held = scroller.scrollTop;
    const send = (event: Record<string, unknown>) => view.act(() => {
      for (const listener of keyListeners) listener({ target: {}, preventDefault: vi.fn(), ...event } as unknown as KeyboardEvent);
    });
    const stays = () => {
      expect(view.current.following).toBe(false);
      expect(scroller.scrollTop).toBe(held);
    };
    for (const modifier of ["ctrlKey", "metaKey", "altKey", "shiftKey"]) { send({ key: "End", [modifier]: true }); stays(); }
    vi.stubGlobal("document", { body: null });
    const player = new FakeElement("video");
    Object.assign(player, { tagName: "VIDEO" });
    scroller.inside.add(player);
    send({ key: "End", target: player });
    stays();
    // the last press was in the other pane of a split view
    send({ type: "pointerdown", target: new FakeElement() });
    send({ key: "End" });
    stays();
    const row = new FakeElement();
    scroller.inside.add(row);
    send({ type: "pointerdown", target: row });
    scroller.inert = true;
    send({ key: "End" });
    stays();
    scroller.inert = false;
    send({ key: "End" });
    expect(view.current.following).toBe(true);
    expect(scroller.scrollTop).toBe(scroller.bottom);
  });

  it("ignores gestures that cannot move the transcript, and a send brings the reader back to the bottom", async () => {
    // a short chat has nothing to scroll: an upward wheel, swipe or key keeps following
    const short = mount({ messages: rows(4) });
    short.act(() => short.current.scrollHandlers.onWheel({ deltaY: -40, deltaX: 0 } as never));
    short.act(() => press("PageUp"));
    short.act(() => short.current.scrollHandlers.onTouchStart({ touches: [{ clientY: 100 }] } as never));
    short.act(() => short.current.scrollHandlers.onTouchMove({ touches: [{ clientY: 140 }] } as never));
    expect(short.current.following).toBe(true);

    react.runtime.slots = [];
    scroller = new Scroller();
    const view = mount({ messages: rows(30) });
    expect(view.current.following).toBe(true);
    // momentum noise and a mostly horizontal swipe are not a scroll up
    view.act(() => view.current.scrollHandlers.onWheel({ deltaY: -1, deltaX: 0 } as never));
    view.act(() => view.current.scrollHandlers.onWheel({ deltaY: -20, deltaX: 60 } as never));
    expect(view.current.following).toBe(true);
    // trackpad bounce while resting at the bottom is not a scroll up
    view.act(() => view.current.scrollHandlers.onWheel({ deltaY: -8, deltaX: 0 } as never));
    expect(view.current.following).toBe(true);
    // once the pane has actually moved up, follow lets go
    scroller.scrollTop = scroller.bottom - 40;
    view.act(() => view.current.scrollHandlers.onScroll());
    expect(view.current.following).toBe(false);
    view.act(() => {
      scroller.scrollTop = scroller.bottom;
      view.current.scrollHandlers.onScroll();
    });
    expect(view.current.following).toBe(true);
    // a code block that can still scroll up takes the wheel itself
    const pane = new FakeElement("pre");
    Object.assign(pane, { scrollHeight: 600, clientHeight: 200, scrollTop: 100 });
    const line = new FakeElement("span");
    line.parentElement = pane;
    vi.stubGlobal("getComputedStyle", (node: FakeElement) => ({ overflowY: node === pane ? "auto" : "visible" }));
    view.act(() => view.current.scrollHandlers.onWheel({ deltaY: -40, deltaX: 0, target: line } as never));
    expect(view.current.following).toBe(true);
    // the arrow keys of a menu, a listbox or a dialog move their selection
    for (const role of ["menu", "listbox", "dialog"]) {
      view.act(() => press("ArrowUp", new FakeElement("div", role)));
      expect(view.current.following).toBe(true);
    }
    view.act(() => press("Home", new HTMLInputElement()));
    expect(view.current.following).toBe(true);

    // the reader scrolls up, then sends: follow is on again and the reply shows
    view.act(() => view.current.scrollHandlers.onWheel({ deltaY: -40, deltaX: 0 } as never));
    expect(view.current.following).toBe(false);
    scroller.scrollTop = 200;
    view.rerender({ messages: [...rows(30), { id: "sent", role: "user" }] });
    await Promise.resolve();
    view.rerender({});
    expect(view.current.following).toBe(true);
    expect(scroller.scrollTop).toBe(scroller.bottom);
    // a bot row that follows the send keeps the reader at the bottom
    view.rerender({ messages: [...rows(30), { id: "sent", role: "user" }, { id: "reply", role: "bot" }] });
    expect(scroller.scrollTop).toBe(scroller.bottom);
  });

  it("mounts only the last window of a long thread and re-tails it when another thread opens", () => {
    const view = mount({ messages: rows(300) });
    expect(view.current.windowedMessages).toHaveLength(120);
    expect(view.current.hiddenCount).toBe(180);

    view.act(() => view.current.showEarlier());
    expect(view.current.hiddenCount).toBe(60);

    // opening a thread mounts one window, even when the person last wrote
    // long before its end
    view.rerender({ threadId: "other", messages: [{ id: "ask", role: "user" }, ...rows(299, 1_001)] });
    expect(view.current.transcriptKey).toBe("bot:other");
    expect(view.current.hiddenCount).toBe(180);
    // the whole window at once: its rows are virtualized (VirtualRow, #2755),
    // no idle steps that re-render it after the switch
    expect(view.current.windowedMessages).toHaveLength(120);
    expect(view.current.windowedMessages[0]?.id).toBe("m1180");
  });

  it("keeps the window bounded while the reader follows new rows", () => {
    const view = mount({ messages: rows(300) });
    for (let total = 301; total <= 900; total++) {
      view.rerender({ messages: rows(total) });
      expect(view.current.windowedMessages.length).toBeLessThanOrEqual(120);
      // rows leaving at the top leave a following reader at the bottom
      expect(scroller.scrollTop).toBe(scroller.bottom);
    }
    expect(view.current.windowedMessages[0]?.id).toBe("m780");
    expect(view.current.windowedMessages.at(-1)?.id).toBe("m899");
    expect(view.current.hiddenCount).toBe(780);
  });

  it("keeps the person's newest message mounted while a long turn follows it", () => {
    // tool steps draw nothing by default, so a turn can add far more rows
    // than the window holds while the question is still all there is to see
    let thread: Row[] = [...rows(30), { id: "ask", role: "user" }];
    const view = mount({ messages: thread });
    for (let step = 0; step < 150; step++) {
      thread = [...thread, { id: `step${step}`, role: "bot" }];
      view.rerender({ messages: thread });
      expect(view.current.windowedMessages.map((row) => row.id)).toContain("ask");
      expect(scroller.scrollTop).toBe(scroller.bottom);
    }
    expect(view.current.windowedMessages[0]?.id).toBe("ask");
    expect(view.current.windowedMessages).toHaveLength(151);

    // the next message ends that turn's hold, and the window is one window again
    view.rerender({ messages: [...thread, { id: "ask2", role: "user" }] });
    expect(view.current.windowedMessages).toHaveLength(120);
    expect(view.current.windowedMessages.at(-1)?.id).toBe("ask2");
  });

  it("keeps the person's newest message mounted when many steps arrive at once", () => {
    const asked: Row[] = [...rows(30), { id: "ask", role: "user" }];
    const view = mount({ messages: asked });
    // a reconnect catching up delivers the turn's steps in one update
    view.rerender({ messages: [...asked, ...rows(150, 100)] });
    expect(view.current.windowedMessages[0]?.id).toBe("ask");
    expect(scroller.scrollTop).toBe(scroller.bottom);
  });

  it("keeps the window to two windows while one long stretch follows a single message", () => {
    // a long computer-use turn, or bots answering each other in a room: the
    // person wrote once and every row since then draws
    let thread: Row[] = [{ id: "ask", role: "user" }];
    const view = mount({ messages: thread });
    for (let step = 0; step < 600; step++) {
      thread = [...thread, { id: `step${step}`, role: "bot" }];
      view.rerender({ messages: thread });
      expect(view.current.windowedMessages.length).toBeLessThanOrEqual(2 * 120);
      expect(view.current.following).toBe(true);
      expect(scroller.scrollTop).toBe(scroller.bottom);
      // the question stays while the turn fits in one more window
      if (thread.length <= 2 * 120) expect(view.current.windowedMessages[0]?.id).toBe("ask");
    }
    expect(view.current.windowedMessages).toHaveLength(120);
    expect(view.current.windowedMessages.at(-1)?.id).toBe("step599");
  });

  it("does not hold for a message that is already above the window", () => {
    // opened (or Jump to latest) in the middle of a long turn: the question
    // is behind Show earlier, so there is nothing on screen to hold
    let thread: Row[] = [...rows(30), { id: "ask", role: "user" }, ...rows(200, 1_000)];
    const view = mount({ messages: thread });
    expect(view.current.hiddenCount).toBe(111);
    for (let step = 0; step < 300; step++) {
      thread = [...thread, { id: `step${step}`, role: "bot" }];
      view.rerender({ messages: thread });
      expect(view.current.windowedMessages.length).toBeLessThanOrEqual(120);
      expect(scroller.scrollTop).toBe(scroller.bottom);
    }
    expect(view.current.windowedMessages.at(-1)?.id).toBe("step299");
  });

  it("holds the reader's rows and grows the window once they have scrolled away", () => {
    const view = mount({ messages: rows(300) });
    view.act(() => view.current.scrollHandlers.onWheel({ deltaY: -40, deltaX: 0 } as never));
    scroller.scrollTop = 2_000;
    for (let total = 301; total <= 900; total++) view.rerender({ messages: rows(total) });
    expect(view.current.hiddenCount).toBe(180);
    expect(view.current.windowedMessages).toHaveLength(720);
    expect(scroller.scrollTop).toBe(2_000);
  });

  it("slides back to the latest window when the reader returns to the bottom", () => {
    const view = mount({ messages: rows(300) });
    view.act(() => view.current.showEarlier());
    view.rerender({ messages: rows(301) });
    expect(view.current.hiddenCount).toBe(60);

    view.act(() => {
      scroller.scrollTop = scroller.bottom;
      view.current.scrollHandlers.onScroll();
    });
    expect(view.current.following).toBe(true);
    expect(view.current.hiddenCount).toBe(181);
    expect(scroller.scrollTop).toBe(scroller.bottom);
  });

  it("shows the tail of a thread that shrinks under the window, following or not", () => {
    const view = mount({ messages: rows(300) });
    view.rerender({ messages: rows(400) });
    view.rerender({ messages: rows(150) });
    expect(view.current.hiddenCount).toBe(30);
    expect(view.current.windowedMessages).toHaveLength(120);

    view.act(() => press("PageUp"));
    view.rerender({ messages: rows(20) });
    expect(view.current.hiddenCount).toBe(0);
    expect(view.current.windowedMessages).toHaveLength(20);
  });

  it("re-tails a following window when the thread shrinks but still reaches past its start", () => {
    // a branch switch can shorten the thread without dropping below the
    // window's start; the person's newest message may now sit before it
    const view = mount({ messages: rows(300) });
    view.rerender({ messages: rows(620) });
    expect(view.current.hiddenCount).toBe(500);

    const branch: Row[] = [...rows(450), { id: "ask", role: "user" }, ...rows(109, 2_000)];
    view.rerender({ messages: branch });
    expect(view.current.hiddenCount).toBe(440);
    expect(view.current.windowedMessages).toHaveLength(120);
    expect(view.current.windowedMessages.map((row) => row.id)).toContain("ask");
    expect(scroller.scrollTop).toBe(scroller.bottom);

    // a reader who has scrolled away keeps the rows they are reading
    view.act(() => press("PageUp"));
    view.rerender({ messages: rows(500) });
    expect(view.current.hiddenCount).toBe(440);
  });

  it("shows earlier rows without moving the row under the reader", () => {
    const view = mount({ messages: rows(300) });
    scroller.scrollTop = 1_000;
    view.act(() => view.current.showEarlier());
    expect(view.current.windowedMessages[0]?.id).toBe("m60");
    expect(scroller.scrollTop).toBe(1_000 + 120 * ROW);
    expect(view.current.following).toBe(false);
  });

  it("keeps the reader's row in place when an older page arrives from the server", () => {
    const view = mount({ messages: rows(50, 100) });
    scroller.scrollTop = 300;
    view.act(() => view.current.loadOlder());
    expect(dispatched).toEqual([{ type: "loadOlderMessages", threadId: "thread" }]);
    expect(view.current.following).toBe(false);

    store.state.loadingOlder = { thread: true };
    view.rerender({});
    expect(view.current.olderPending).toBe(true);

    store.state.loadingOlder = {};
    view.rerender({ messages: [...rows(50, 50), ...rows(50, 100)] });
    expect(view.current.olderPending).toBe(false);
    expect(scroller.scrollTop).toBe(300 + 50 * ROW);
  });

  it("drops a height capture taken in the thread the reader left", () => {
    const view = mount({ messages: rows(50, 100) });
    scroller.scrollTop = 300;
    view.act(() => view.current.loadOlder());
    view.rerender({ threadId: "other", messages: rows(80, 500) });
    // the old thread's prepend is not applied; the new thread is followed
    expect(view.current.following).toBe(true);
    expect(scroller.scrollTop).toBe(scroller.bottom);
    expect(scroller.scrollTop).not.toBe(300);
  });

  it("drops the capture on a switch even when the next thread opens on the same first row", () => {
    const view = mount({ messages: rows(50, 100) });
    scroller.scrollTop = 300;
    view.act(() => view.current.loadOlder());
    // Same window and first row: the thread change still drops the old
    // capture and follows the new transcript to its bottom.
    view.rerender({ threadId: "other" });
    expect(scroller.scrollTop).toBe(scroller.bottom);
    expect(view.current.following).toBe(true);
    view.rerender({ threadId: "thread", messages: [...rows(50, 50), ...rows(50, 100)] });
    expect(view.current.following).toBe(true);
    expect(scroller.scrollTop).toBe(scroller.bottom);
  });

  it("pages to a search result once per cursor, including after a failed request (#11561)", () => {
    const view = mount({ messages: rows(150, 300), hasMore: true });
    store.state.focusMessage = { threadId: "thread", messageId: "m10", matchText: "Amber", nonce: 1, consumed: false };
    view.rerender({});
    const page = { type: "loadOlderMessages", threadId: "thread" };
    expect(dispatched).toEqual([page]);
    store.state.loadingOlder.thread = true;
    view.rerender({});
    delete store.state.loadingOlder.thread;
    view.rerender({ messages: rows(151, 300) });
    expect(dispatched).toEqual([page]);
    view.rerender({ messages: rows(301, 150) });
    expect(dispatched).toEqual([page, page]);
    view.rerender({ messages: rows(451), hasMore: false });
    expect(view.current.windowedMessages.map(row => row.id)).toContain("m10");
    expect(view.current.windowedMessages).toHaveLength(120);
    expect(dispatched).toHaveLength(2);
  });

  it("keeps the rows on screen when a page nobody scrolled for arrives (#11561)", () => {
    const view = mount({ messages: rows(150, 300), hasMore: true });
    view.act(() => press("PageUp"));
    const shown = () => view.current.windowedMessages.map(row => row.id);
    const before = shown();
    view.rerender({ messages: rows(300, 150) });
    expect(shown()).toEqual(before);
    // landed on a result: a page still on its way leaves it in the window
    store.state.focusMessage = { threadId: "thread", messageId: "m160", matchText: "Amber", nonce: 1, consumed: false };
    view.rerender({});
    const landed = shown();
    expect(landed).toContain("m160");
    view.rerender({ messages: rows(450) });
    expect(shown()).toEqual(landed);
  });

  it("opens a bounded window around a search result and pages forward from it", () => {
    store.state.focusMessage = { threadId: "thread", messageId: "m10", nonce: 1, consumed: false };
    const view = mount({ messages: rows(300) });
    expect(view.current.windowedMessages.map((row) => row.id)).toContain("m10");
    expect(view.current.windowedMessages).toHaveLength(120);
    expect(view.current.laterCount).toBe(180);
    expect(view.current.following).toBe(false);

    view.act(() => view.current.showLater());
    expect(view.current.laterCount).toBe(60);
  });

  it("keeps a search result's window when the reader scrolls to its end", () => {
    store.state.focusMessage = { threadId: "thread", messageId: "m10", nonce: 1, consumed: false };
    const view = mount({ messages: rows(300) });
    view.act(() => {
      scroller.scrollTop = scroller.bottom;
      view.current.scrollHandlers.onScroll();
    });
    expect(view.current.following).toBe(true);
    view.rerender({ messages: rows(301) });
    expect(view.current.windowedMessages[0]?.id).toBe("m0");
    expect(view.current.laterCount).toBe(181);
  });

  it("stays on a search result when its message shrinks for a frame while it opens (#10764)", () => {
    const view = mount({ messages: rows(30) });
    store.state.focusMessage = { threadId: "thread", messageId: "m25", nonce: 1, consumed: false };
    view.rerender({});
    // the browser clamps the jump onto the shorter content, then the row is back
    scroller.extra = -400;
    scroller.scrollTop = scroller.bottom;
    const landed = scroller.scrollTop;
    view.act(() => view.current.scrollHandlers.onScroll());
    expect(view.current.following).toBe(false);
    scroller.extra = 0;
    for (const watch of resizeWatch) watch.callback();
    expect(scroller.scrollTop).toBe(landed);
    // the reader's own scroll to the end still follows
    view.act(() => {
      scroller.scrollTop = scroller.bottom;
      view.current.scrollHandlers.onScroll();
    });
    expect(view.current.following).toBe(true);
  });

  it("stays on a search result when the pane is resized while the jump rests on a temporary end", () => {
    // the end was the reader's before the jump, and is reached again by it
    for (const scrolledBefore of [false, true]) {
      const view = mount({ messages: rows(30) });
      scroller.scrolled();
      store.state.focusMessage = { threadId: "thread", messageId: "m25", nonce: scrolledBefore ? 2 : 1, consumed: false };
      view.rerender({});
      scroller.extra = -400;
      scroller.scrollTop = scroller.bottom;
      const landed = scroller.scrollTop;
      view.act(() => view.current.scrollHandlers.onScroll());
      if (scrolledBefore) scroller.scrolled();
      scroller.extra = 0;
      scroller.clientHeight -= 60;
      for (const watch of resizeWatch) watch.callback();
      expect(view.current.following).toBe(false);
      expect(scroller.scrollTop).toBe(landed);
      // the resize is over
      for (let count = 0; count < 10; count++) for (const step of frames.splice(0)) step(0);
      // the reader's own scroll to the end is a place they chose again
      view.act(() => {
        view.current.scrollHandlers.onWheel({ deltaY: 40, deltaX: 0 } as never);
        scroller.scrollTop = scroller.bottom;
        view.current.scrollHandlers.onScroll();
      });
      scroller.scrolled();
      view.act(() => view.current.scrollHandlers.onPointerDown({ target: scroller, nativeEvent: { offsetX: 404 } } as never));
      scroller.clientHeight -= 60;
      for (const watch of resizeWatch) watch.callback();
      expect(scroller.scrollTop).toBe(scroller.bottom);
      react.runtime.slots = [];
      resizeWatch = [];
      scroller = new Scroller();
      store.state.focusMessage = null;
    }
  });

  it("stays on a search result far up a thread when the pane is resized before the jump settles", () => {
    const view = mount({ messages: rows(300) });
    scroller.scrolled();
    const before = scroller.scrollTop;
    store.state.focusMessage = { threadId: "thread", messageId: "m150", nonce: 1, consumed: false };
    view.rerender({});
    // more rows are mounted: the match can sit lower in the pane than the end did
    scroller.extra = 6000;
    const landed = scroller.scrollTop = before + 200;
    scroller.clientHeight -= 60;
    for (const watch of resizeWatch) watch.callback();
    expect(scroller.scrollTop).toBe(landed);
  });

  it("stays on a cited passage when that ask is sent, and still follows a later message", () => {
    const view = mount({ messages: rows(30) });
    view.act(() => view.current.scrollHandlers.onWheel({ deltaY: -40, deltaX: 0 } as never));
    expect(view.current.following).toBe(false);
    keepReadPlace("cited");
    view.rerender({ messages: [...rows(30), { id: "optimistic-cited", role: "user", sendId: "cited" }] });
    expect(view.current.following).toBe(false);
    view.rerender({ messages: [...rows(30), { id: "saved-cited", role: "user", sendId: "cited" }] });
    expect(view.current.following).toBe(false);
    view.rerender({ messages: [...rows(30), { id: "saved-cited", role: "user", sendId: "cited" }, { id: "sent", role: "user" }] });
    expect(view.current.following).toBe(true);
  });

  it("keeps a bounded window when the new row is an ask about the passage on screen", () => {
    store.state.focusMessage = { threadId: "thread", messageId: "m10", nonce: 1, consumed: false };
    const view = mount({ messages: rows(300) });
    expect(view.current.laterCount).toBeGreaterThan(0);
    expect(view.current.following).toBe(false);
    const later = view.current.laterCount;
    keepReadPlace("passage");
    view.rerender({ messages: [...rows(300), { id: "optimistic-passage", role: "user", sendId: "passage" }] });
    expect(view.current.following).toBe(false);
    expect(view.current.laterCount).toBe(later + 1);
    expect(view.current.windowedMessages.at(-1)?.id).not.toBe("optimistic-passage");
  });

  it("opens the live tail when sending from a bounded search result", () => {
    store.state.focusMessage = { threadId: "thread", messageId: "m10", nonce: 1, consumed: false };
    const view = mount({ messages: rows(300) });
    expect(view.current.laterCount).toBeGreaterThan(0);
    view.rerender({ messages: [...rows(300), { id: "sent", role: "user" }] });
    expect(view.current.windowedMessages.at(-1)?.id).toBe("sent");
    expect(view.current.laterCount).toBe(0);
    expect(view.current.following).toBe(true);
    expect(scroller.scrollTop).toBe(scroller.bottom);
  });

  it("jumps back to the latest rows and resumes following", () => {
    const view = mount({ messages: rows(300) });
    view.act(() => view.current.showEarlier());
    expect(view.current.following).toBe(false);

    view.act(() => view.current.jumpToLatest());
    expect(view.current.following).toBe(true);
    expect(view.current.hiddenCount).toBe(180);
    expect(scroller.calls.at(-1)).toEqual({ top: 120 * ROW, behavior: "smooth" });
  });

  it("re-arms following when another bot or room opens", () => {
    const view = mount({ messages: rows(30) });
    view.act(() => press("PageUp"));
    expect(view.current.following).toBe(false);
    view.rerender({ ownerId: "other-bot", threadId: "other", messages: rows(30, 100) });
    expect(view.current.following).toBe(true);
  });

  it("re-arms following when the same bot opens another thread", () => {
    const view = mount({ messages: rows(30) });
    view.act(() => press("PageUp"));
    scroller.scrollTop = 200;
    scroller.calls = [];
    expect(view.current.following).toBe(false);
    view.rerender({ threadId: "other", messages: rows(30, 100) });
    expect(view.current.transcriptKey).toBe("bot:other");
    expect(view.current.following).toBe(true);
    expect(scroller.scrollTop).toBe(scroller.bottom);
    expect(scroller.calls).toHaveLength(1);
  });

  it("still stops following when a search jump lands in the thread just opened", () => {
    const view = mount({ messages: rows(300) });
    view.act(() => press("PageUp"));
    scroller.calls = [];
    store.state.focusMessage = { threadId: "other", messageId: "m10", nonce: 1, consumed: false };
    view.rerender({ threadId: "other", messages: rows(300) });
    expect(view.current.following).toBe(false);
    expect(view.current.windowedMessages.map((row) => row.id)).toContain("m10");
    expect(scroller.calls).toHaveLength(0);
  });

  it("watches the transcript for growth only while it is on screen", () => {
    const view = mount({ messages: rows(10), transcriptShown: false });
    expect(observers).toBe(0);
    view.rerender({ transcriptShown: true });
    expect(observers).toBe(1);
  });

  it("automatically expands earlier windowed messages when user scrolls near the top", () => {
    const view = mount({ messages: rows(300) });
    expect(view.current.hiddenCount).toBe(180);

    // Leave the bottom and scroll near the top (<= AUTO_EXPAND_TOP_THRESHOLD)
    view.act(() => {
      scroller.scrollTop = 200;
      view.current.scrollHandlers.onWheel({ deltaY: -40, deltaX: 0 } as never);
      view.current.scrollHandlers.onScroll();
    });

    // Automatically expanded earlier messages without clicking a button
    expect(view.current.hiddenCount).toBe(60);
  });

  it("does not request history from trackpad bounce at the bottom of a short transcript", () => {
    const view = mount({ messages: rows(10), hasMore: true });
    expect(scroller.scrollTop).toBeLessThan(250);
    view.act(() => view.current.scrollHandlers.onWheel({ deltaY: -8, deltaX: 0 } as never));
    expect(view.current.following).toBe(true);
    expect(dispatched).toEqual([]);

    view.rerender({ messages: rows(11) });
    expect(scroller.scrollTop).toBe(scroller.bottom);

    view.act(() => view.current.scrollHandlers.onWheel({ deltaY: -80, deltaX: 0 } as never));
    expect(view.current.following).toBe(false);
    expect(dispatched).toEqual([{ type: "loadOlderMessages", threadId: "thread" }]);
  });

  it("loads older history on a strong upward gesture at the bottom of a page that never overflows, and not on a bounce (#6909)", () => {
    // The server pages older history: a short first page leaves the pane with
    // nothing to scroll, so follow never leaves on its own. The reader who
    // pulls up to read back must still get the next page.
    const view = mount({ messages: rows(4), hasMore: true });
    expect(scroller.scrollHeight).toBeLessThan(scroller.clientHeight);
    // A bounce at the bottom of a page that fits the pane is not a request.
    view.act(() => view.current.scrollHandlers.onWheel({ deltaY: -8, deltaX: 0 } as never));
    expect(dispatched).toEqual([]);

    // The reader pulling up to read back is one. The load is the one that
    // the overflow cases assert on.
    view.act(() => view.current.scrollHandlers.onWheel({ deltaY: -80, deltaX: 0 } as never));
    expect(dispatched).toEqual([{ type: "loadOlderMessages", threadId: "thread" }]);

    // While the page is in flight the store holds the request, so another
    // strong gesture does not ask for a second one.
    store.state.loadingOlder = { thread: true };
    view.rerender({});
    view.act(() => view.current.scrollHandlers.onWheel({ deltaY: -80, deltaX: 0 } as never));
    expect(dispatched).toHaveLength(1);
  });

  it("automatically loads older messages from server when at top of window and hasMore is true", () => {
    const view = mount({ messages: rows(50), hasMore: true });
    expect(view.current.hiddenCount).toBe(0);

    view.act(() => {
      scroller.scrollTop = 150;
      view.current.scrollHandlers.onWheel({ deltaY: -40, deltaX: 0 } as never);
      view.current.scrollHandlers.onScroll();
    });

    expect(dispatched).toEqual([{ type: "loadOlderMessages", threadId: "thread" }]);
  });

  it("calls onLoadOlder for a side transcript instead of the store", () => {
    const onLoadOlder = vi.fn();
    const view = mount({ messages: rows(50), hasMore: true, onLoadOlder, loadingOlder: false });
    expect(view.current.hiddenCount).toBe(0);

    view.act(() => {
      scroller.scrollTop = 150;
      view.current.scrollHandlers.onWheel({ deltaY: -40, deltaX: 0 } as never);
      view.current.scrollHandlers.onScroll();
    });

    expect(onLoadOlder).toHaveBeenCalledTimes(1);
    expect(dispatched).toEqual([]);
  });
});

it("keeps the shell, header, composer and edge fades subscribed only to reply presence", () => {
  mount();
  const select = (thread: string) => store.selectStream!({ streaming: { thread, other: "busy" } });
  expect(select("")).toBe(false);
  expect(select("a")).toBe(true);
  expect(select("a second piece")).toBe(select("a"));
});
