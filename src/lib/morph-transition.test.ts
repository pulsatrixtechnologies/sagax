import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("react-dom", () => ({ flushSync: (run: () => void) => run() }));

const morph = await import("./morph-transition");
const pages = await import("./open-page");

interface FakeElement {
  id: string;
  names: Record<string, string>;
  connected: boolean;
  box: { width: number; height: number; top: number; left: number; bottom: number; right: number };
  kids: FakeElement[];
  isConnected: boolean;
  style: { setProperty: (name: string, value: string) => void; removeProperty: (name: string) => void; opacity: string };
  dataset: DOMStringMap;
  getBoundingClientRect: () => FakeElement["box"];
  querySelector: (selector: string) => FakeElement | null;
  contains: (node: Node) => boolean;
  getAttribute: (name: string) => string | null;
  focus: ReturnType<typeof vi.fn>;
  animate: ReturnType<typeof vi.fn>;
  ownerDocument: Document | null;
  parent: FakeElement | null;
  closest: (selector: string) => FakeElement | null;
  querySelectorAll: (selector: string) => FakeElement[];
}

function asEl(el: FakeElement): HTMLElement {
  return el as unknown as HTMLElement;
}

function parts(surface: FakeElement, title: FakeElement | null = null, image: FakeElement | null = null) {
  return { surface: asEl(surface), title: title ? asEl(title) : null, image: image ? asEl(image) : null };
}

function element(id: string): FakeElement {
  const kids: FakeElement[] = [];
  const el = {
    id,
    names: {} as Record<string, string>,
    connected: true,
    box: { width: 120, height: 40, top: 10, left: 10, bottom: 50, right: 130 },
    kids,
    isConnected: true,
    style: {
      setProperty(name: string, value: string) { el.names[name] = value; },
      removeProperty(name: string) { delete el.names[name]; },
      opacity: "",
    },
    dataset: {} as DOMStringMap,
    getBoundingClientRect() { return el.box; },
    querySelector(selector: string) {
      const all = walk(el);
      return all.find((node) => matches(node, selector)) ?? null;
    },
    getAttribute(name: string) { return el.dataset[name] ?? null; },
    contains(node: Node) { return walk(el).includes(node as unknown as FakeElement); },
    closest(selector: string) {
      let node: FakeElement | null = el;
      while (node) {
        if (matches(node, selector)) return node;
        node = node.parent;
      }
      return null;
    },
    querySelectorAll(selector: string) {
      return walk(el).filter((node) => node !== el && matches(node, selector));
    },
    focus: vi.fn(),
    animate: vi.fn(() => ({ finished: Promise.resolve() })),
    ownerDocument: null as Document | null,
    parent: null as FakeElement | null,
  } as unknown as FakeElement;
  Object.defineProperty(el, "isConnected", { get() { return el.connected; } });
  return el;
}

function walk(root: FakeElement): FakeElement[] {
  return [root, ...root.kids.flatMap(walk)];
}

function matches(node: FakeElement, selector: string): boolean {
  return selector.split(",").some((part) => matchOne(node, part.trim()));
}

function matchOne(node: FakeElement, sel: string): boolean {
  if (sel.includes("][")) {
    const parts = sel.split("][").map((piece, index, all) => {
      let item = piece;
      if (index === 0) item = item.replace(/^\[/, "");
      if (index === all.length - 1) item = item.replace(/\]$/, "");
      return `[${item}]`;
    });
    return parts.every((piece) => matchOne(node, piece));
  }
  if (sel.startsWith("[") && sel.endsWith("]")) {
    const body = sel.slice(1, -1);
    const [attr, raw] = body.split("=");
    if (!raw) return node.dataset[attr!.replace(/^data-/, "")] !== undefined || node.id === attr;
    const value = raw.replace(/^"|"$/g, "");
    const key = attr!.replace(/^data-/, "");
    return node.dataset[key] === value || node.id === value;
  }
  if (sel === "img" || sel === "svg" || sel === "span.truncate") return node.id === sel || node.dataset.tag === sel;
  return node.id === sel;
}

function tag(el: FakeElement, name: string, value = ""): FakeElement {
  const key = name.replace(/^data-/, "");
  el.dataset[key] = value;
  return el;
}

function nest(parent: FakeElement, child: FakeElement): FakeElement {
  parent.kids.push(child);
  child.parent = parent;
  child.ownerDocument = parent.ownerDocument;
  return child;
}

function nameOf(el: FakeElement | null): string {
  return el?.names["view-transition-name"] ?? "";
}

describe("morph transition", () => {
  let reduced = false;
  let started: Array<() => void>;
  let dataset: Record<string, string>;
  let raf: Array<(time: number) => void>;

  afterEach(() => {
    morph.resetMorph();
    pages.resetOpenPage();
    vi.unstubAllGlobals();
  });

  function install() {
    reduced = false;
    started = [];
    dataset = {};
    raf = [];
    const doc = {
      visibilityState: "visible",
      documentElement: { dataset },
      startViewTransition(update: () => void) {
        started.push(update);
        update();
        return { finished: Promise.resolve(), ready: Promise.resolve() };
      },
      querySelector: (_selector: string): FakeElement | null => null,
      querySelectorAll: () => [] as HTMLElement[],
      activeElement: null as Element | null,
    };
    vi.stubGlobal("document", doc);
    vi.stubGlobal("window", {
      matchMedia: () => ({ matches: reduced }),
      requestAnimationFrame: (fn: (time: number) => void) => { raf.push(fn); return 1; },
      innerWidth: 1200,
      innerHeight: 800,
      location: { pathname: "/app" },
    });
    vi.stubGlobal("requestAnimationFrame", (fn: (time: number) => void) => { raf.push(fn); return 1; });
    vi.stubGlobal("location", { pathname: "/app" });
    return doc;
  }

  const kinds = [
    ["page-card", "page:cardpage1"],
    ["record", "record:desk:ticket:1001"],
    ["pinned-page", "page:pinnedpg1"],
    ["library", "page:library1"],
    ["bot", "bot:nova"],
  ] as const;

  it.each(kinds)("%s sets names on the source, moves them to the window, then clears both", async (kind, id) => {
    const source = element("source");
    const title = nest(source, tag(element("title"), "data-morph-title"));
    const image = nest(source, tag(element("image"), "data-morph-image"));
    const dest = element("dest");
    const destTitle = nest(dest, tag(element("dest-title"), "data-morph-title"));
    const destImage = nest(dest, tag(element("dest-image"), "data-morph-image"));
    const doc = install();
    let before = "";
    doc.startViewTransition = (update: () => void) => {
      before = nameOf(source);
      started.push(update);
      update();
      return { finished: Promise.resolve(), ready: Promise.resolve() };
    };
    const surfaceName = `morph-surface-${id.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 64)}`;
    const result = morph.playMorphOpen({
      id,
      source: parts(source, title, image),
      destination: () => parts(dest, destTitle, destImage),
      update: () => {},
      inApp: true,
    });
    expect(result).toBe("morph");
    expect(started).toHaveLength(1);
    expect(before).toBe(surfaceName);
    expect(nameOf(source)).toBe("");
    expect(nameOf(dest)).toBe(surfaceName);
    // The still-visible title has its own snapshot so it cannot duplicate the moving title.
    expect(nameOf(title)).toBe(`morph-title-${id.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 64)}-resting`);
    expect(nameOf(destTitle)).toContain("morph-title-");
    expect(nameOf(destImage)).toContain("morph-image-");
    expect(dataset.morph).toBe("open");
    await Promise.resolve();
    expect(nameOf(dest)).toBe("");
    expect(nameOf(destTitle)).toBe("");
    expect(nameOf(destImage)).toBe("");
    expect(dataset.morph).toBeUndefined();
    expect(kind).toBeTruthy();
  });

  it("close morphs back onto the card and returns focus only when asked", async () => {
    const doc = install();
    const source = element("source");
    const opener = element("opener");
    const dest = element("dest");
    let before = "";
    doc.startViewTransition = (update: () => void) => {
      before = nameOf(dest);
      update();
      return { finished: Promise.resolve(), ready: Promise.resolve() };
    };
    morph.playMorphClose({
      id: "page:cardpage1",
      source: parts(source),
      destination: () => parts(dest),
      update: () => {},
      inApp: true,
      restoreFocus: true,
      opener: asEl(opener),
    });
    expect(before).toContain("morph-surface-");
    expect(nameOf(source)).toContain("morph-surface-");
    expect(nameOf(dest)).toBe("");
    expect(opener.focus).not.toHaveBeenCalled();
    raf[0]?.(0);
    expect(opener.focus).toHaveBeenCalledWith({ preventScroll: true });
    await Promise.resolve();
    expect(nameOf(source)).toBe("");
  });

  it("does not return focus when the card keeps its own handler", () => {
    install();
    const source = element("source");
    const opener = element("opener");
    morph.playMorphClose({
      id: "record:desk_ticket_1",
      source: parts(source),
      destination: () => parts(element("dest")),
      update: () => {},
      inApp: true,
      restoreFocus: false,
      opener: asEl(opener),
    });
    raf[0]?.(0);
    expect(opener.focus).not.toHaveBeenCalled();
  });

  it("reduced motion fades and never starts a view transition", () => {
    install();
    reduced = true;
    const dest = element("dest");
    let updated = false;
    const result = morph.playMorphOpen({
      id: "page:cardpage1",
      source: parts(element("source")),
      destination: () => parts(dest),
      update: () => { updated = true; },
      inApp: true,
    });
    expect(result).toBe("fade");
    expect(started).toEqual([]);
    expect(updated).toBe(true);
    expect(dest.animate).toHaveBeenCalledWith(
      [{ opacity: 0 }, { opacity: 1 }],
      expect.objectContaining({ duration: 120, easing: "linear" }),
    );
    expect(nameOf(dest)).toBe("");
  });

  it("a card that left the screen closes with a fade and no shared name", () => {
    install();
    const source = element("source");
    source.connected = false;
    const dest = element("dest");
    let updated = false;
    const result = morph.playMorphClose({
      id: "page:library1",
      source: parts(source),
      destination: () => parts(dest),
      update: () => { updated = true; },
      inApp: true,
    });
    expect(result).toBe("fade");
    expect(started).toEqual([]);
    expect(updated).toBe(false);
    expect(nameOf(source)).toBe("");
    expect(nameOf(dest)).toBe("");
    expect(dest.animate).toHaveBeenCalledWith(
      [{ opacity: 1 }, { opacity: 0 }],
      expect.objectContaining({ duration: 120, easing: "linear", fill: "forwards" }),
    );
  });

  it("an own window fades instead of morphing", () => {
    install();
    const dest = element("dest");
    const result = morph.playMorphOpen({
      id: "page:cardpage1",
      source: parts(element("source")),
      destination: () => parts(dest),
      update: () => {},
      inApp: false,
    });
    expect(result).toBe("fade");
    expect(started).toEqual([]);
    expect(dest.animate).toHaveBeenCalled();
  });

  it("the page panel opens through the armed card and a menu arms nothing", async () => {
    const doc = install();
    const card = element("card");
    const dest = tag(element("panel"), "data-page-panel", "cardpage1");
    doc.querySelector = (selector: string) => selector.includes("cardpage1") ? dest : null;
    morph.armPageMorph("page-card", "cardpage1", asEl(card), asEl(card), true);
    pages.openPagePanel({ pageId: "cardpage1", botId: "bot", threadId: "thread", title: "Notes" });
    expect(pages.currentOpenPage()).toBeNull();
    await Promise.resolve();
    expect(pages.currentOpenPage()?.pageId).toBe("cardpage1");
    expect(started).toHaveLength(1);
    await Promise.resolve();
    expect(dataset.morph).toBeUndefined();
    morph.armPageMorph("page-card", "cardpage1", null, null, true);
    expect(morph.morphSession(morph.pageMorphId("cardpage1"))?.kind).toBe("page-card");
  });

  it("a page sent to its own window drops the armed morph", () => {
    install();
    vi.stubGlobal("location", { pathname: "/artifact-window" });
    const card = element("card");
    morph.armPageMorph("page-card", "cardpage1", asEl(card), asEl(card), true);
    morph.disarmMorph(morph.pageMorphId("cardpage1"));
    expect(morph.morphSession(morph.pageMorphId("cardpage1"))).toBeNull();
    expect(morph.isOwnAppWindow()).toBe(true);
  });

  // Exercise the source and menu decisions directly. The gallery covers the
  // actual click wiring, which a substring match on component files cannot verify.
  it.each(["page-card", "pinned-page", "library"] as const)("arms only the clicked %s", (kind) => {
    install();
    const card = element("card");
    const id = morph.pageMorphId("cardpage1");
    morph.armPageMorph(kind, "cardpage1", null, null, false);
    expect(morph.morphSession(id)).toBeNull();
    morph.armPageMorph(kind, "cardpage1", asEl(card), asEl(card), true);
    expect(morph.morphSession(id)?.kind).toBe(kind);
    expect(morph.morphSession(id)?.source.surface).toBe(card);
  });

  it("removes an inert window on the fade deadline even without Web Animations", () => {
    install();
    vi.useFakeTimers();
    try {
      reduced = true;
      const dest = element("panel");
      Reflect.deleteProperty(dest, "animate");
      const update = vi.fn();
      morph.playMorphClose({ id: "page:cardpage1", source: parts(element("card")),
        destination: () => parts(dest), update, inApp: true });
      expect(asEl(dest).inert).toBe(true);
      vi.advanceTimersByTime(119);
      expect(update).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1);
      expect(update).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });

  it("a rename during the fade still closes that opening, and a newer open clears the fade", async () => {
    // The close matches the opening, not the page object. A title update must not bail out,
    // and a newer open must not keep the old fade's transparent fill.
    const doc = install();
    reduced = true;
    vi.useFakeTimers();
    const dest = tag(element("panel"), "data-page-panel", "cardpage1");
    doc.querySelector = (selector: string) => selector.includes("cardpage1") ? dest : null;
    let resolveFinished: () => void = () => {};
    const cancel = vi.fn();
    dest.animate = vi.fn(() => ({
      finished: new Promise<void>((resolve) => { resolveFinished = resolve; }),
      cancel,
    }));
    const page = { pageId: "cardpage1", botId: "bot", threadId: "thread", title: "Notes" };
    pages.openPagePanel(page);
    const opening = pages.currentOpenPage()?.openingId;
    morph.armPageMorph("page-card", "cardpage1", asEl(element("card")), null, false);
    pages.closePagePanel();
    expect(pages.currentOpenPage()?.openingId).toBe(opening);
    pages.renameOpenPage("cardpage1", "Renamed");
    expect(pages.currentOpenPage()?.title).toBe("Renamed");
    expect(pages.currentOpenPage()?.openingId).toBe(opening);
    resolveFinished();
    await Promise.resolve();
    await Promise.resolve();
    expect(pages.currentOpenPage()).toBeNull();

    pages.openPagePanel(page);
    morph.armPageMorph("page-card", "cardpage1", asEl(element("card")), null, false);
    let resolveNext: () => void = () => {};
    dest.animate = vi.fn(() => ({
      finished: new Promise<void>((resolve) => { resolveNext = resolve; }),
      cancel,
    }));
    pages.closePagePanel();
    morph.disarmMorph(morph.pageMorphId("cardpage1"));
    pages.openPagePanel({ ...page, title: "Next" });
    expect(pages.currentOpenPage()?.title).toBe("Next");
    resolveNext();
    await Promise.resolve();
    await Promise.resolve();
    expect(pages.currentOpenPage()?.title).toBe("Next");
    expect(dest.style.opacity).toBe("");
    expect(cancel).toHaveBeenCalled();
    vi.useRealTimers();
  });

  it("a menu, the command palette and settings stay plain, and a team map uses its own card", () => {
    const doc = install();
    const menu = tag(element("menu"), "role", "menu");
    const item = nest(menu, element("item"));
    let updated = false;
    expect(morph.openBotMorph("nova", () => { updated = true; }, asEl(item))).toBe("plain");
    expect(updated).toBe(true);
    expect(started).toEqual([]);

    const palette = tag(element("palette"), "data-command-palette", "");
    const input = nest(palette, element("input"));
    doc.activeElement = asEl(input) as unknown as Element;
    updated = false;
    expect(morph.openBotMorph("nova", () => { updated = true; })).toBe("plain");
    expect(updated).toBe(true);

    const settings = tag(element("settings"), "data-settings-surface", "");
    const button = nest(settings, element("button"));
    expect(morph.openBotMorph("nova", () => {}, asEl(button))).toBe("plain");

    const sidebar = tag(element("sidebar"), "data-sidebar-bot-row", "nova");
    const map = tag(element("map"), "data-team-map", "");
    const card = nest(map, tag(element("card"), "data-org-card", ""));
    card.dataset["bot-id"] = "nova";
    const pop = nest(map, tag(element("pop"), "data-team-map-popover", ""));
    const opener = nest(pop, element("opener"));
    // The popover may unmount. The control to restore is the originating card.
    map.ownerDocument = doc as unknown as Document;
    doc.querySelectorAll = () => [asEl(sidebar)] as unknown as HTMLElement[];
    expect(morph.openBotMorph("nova", () => {}, asEl(opener), asEl(card))).toBe("morph");
    expect(morph.morphSession("bot:nova")?.source.surface).toBe(asEl(card));
    expect(morph.botMorphOpener("nova")).toBe(asEl(card));
    morph.closeBotMorph("nova", () => {});
    raf[0]?.(0);
    expect(card.focus).toHaveBeenCalledWith({ preventScroll: true });
  });

  it("clears superseded tags without removing tags a newer morph owns", async () => {
    const doc = install();
    const finish: Array<() => void> = [];
    doc.startViewTransition = (update: () => void) => {
      update();
      return { finished: new Promise<void>((resolve) => { finish.push(resolve); }), ready: Promise.resolve() };
    };
    const first = element("first");
    const second = element("second");
    const shared = element("shared");
    for (const [id, source, destination] of [
      ["record:first", first, shared],
      ["record:second", shared, second],
      ["record:third", shared, shared],
    ] as const) {
      morph.playMorphOpen({ id, source: parts(source), destination: () => parts(destination), update: () => {}, inApp: true });
    }
    finish[0]!();
    finish[1]!();
    await Promise.resolve();
    expect(nameOf(second)).toBe("");
    expect(nameOf(shared)).toContain("record_third");
    finish[2]!();
    await Promise.resolve();
    expect(nameOf(shared)).toBe("");
  });

  it("keeps the new opener when two links to the same record hand off", () => {
    const doc = install();
    const id = "record:desk:ticket:1001";
    const first = element("first");
    const next = element("next");
    const windowFrame = element("window");
    morph.morphRecordSwitch(id, "closed", "pinned", asEl(first), () => asEl(windowFrame), () => {});
    const pending: Array<() => void> = [];
    doc.startViewTransition = (update: () => void) => {
      pending.push(update);
      return { finished: Promise.resolve(), ready: Promise.resolve() };
    };
    morph.morphRecordSwitch(id, "pinned", "closed", asEl(first), () => asEl(windowFrame), () => {});
    morph.morphRecordSwitch(id, "closed", "pinned", asEl(next), () => asEl(windowFrame), () => {});
    pending.forEach((apply) => apply());
    expect(morph.morphSession(id)?.source.surface).toBe(asEl(next));
  });

  it("tags the positioned record frame inside the hover portal", () => {
    const portal = element("portal");
    const frame = nest(portal, tag(element("frame"), "data-record-card-body"));
    const title = nest(frame, tag(element("title"), "data-record-title"));
    expect(morph.recordParts(asEl(portal))).toEqual(parts(frame, title));
  });

  it("tags the product's mark through its data-morph-image, not any image or svg", () => {
    // #7434: the mark element is replaced when the icon arrives while the
    // transition runs, and Chromium ends the transition early when its
    // snapshot node leaves the DOM. Only the marked mark is tagged, so the
    // grow runs its whole duration whatever the icon does.
    const chip = element("chip");
    const mark = nest(chip, tag(element("mark"), "data-morph-image"));
    const chipTitle = nest(chip, tag(element("chip-title"), "data-morph-title"));
    const chipParts = morph.recordParts(asEl(chip));
    expect(chipParts.surface).toBe(asEl(chip));
    expect(chipParts.image).toBe(asEl(mark));
    expect(chipParts.title).toBe(asEl(chipTitle));

    // A mark the card does not mark (any head image or svg): nothing is tagged.
    const body = nest(element("card"), tag(element("body"), "data-record-card-body"));
    const head = nest(body, tag(element("head"), "data-record-head"));
    const cardTitle = nest(body, tag(element("card-title"), "data-morph-title"));
    const plainMark = element("plain-mark");
    plainMark.dataset.tag = "img";
    nest(head, plainMark);
    expect(morph.recordParts(asEl(body))).toEqual(parts(body, cardTitle, null));
    const marked = tag(element("marked-mark"), "data-morph-image");
    nest(head, marked);
    expect(morph.recordParts(asEl(body))).toEqual(parts(body, cardTitle, marked));
  });

  it("marks a record morph so the shared window timing applies", () => {
    install();
    const source = element("source");
    morph.armMorph({ id: "record:desk_ticket_1", kind: "record", source: parts(source), opener: null, restoreFocus: false });
    morph.playMorphOpen({
      id: "record:desk_ticket_1",
      source: parts(source),
      destination: () => parts(element("dest")),
      update: () => {},
      inApp: true,
    });
    expect(dataset.morph).toBe("open");
    expect(dataset.morphKind).toBe("record");
  });
});
