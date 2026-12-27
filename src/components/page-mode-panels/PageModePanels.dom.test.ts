// @vitest-environment happy-dom
// The side panels of an open page's modes (M-20261212-003): one shell, and
// what a person relies on in each mode. The header says the mode's name and
// holds no close of its own (M-20261212-007: the page's bar ends the mode),
// an empty mode says so, a read that failed says so and can be tried again,
// and every action is a control the keyboard reaches.
import { createElement } from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MessageSquare } from "lucide-react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const calls: Array<{ path: string; init?: RequestInit }> = [];
/** What each read answers; a test that wants a failure sets `fail`. */
let answers: { comments: unknown[]; readers: unknown; systems: unknown[]; source: string };
let fail: (path: string) => boolean;
/** While set, the comments and the readers' comments reads wait on it. */
let hold: Promise<void> | null;

vi.mock("@/state/store", () => ({
  api: vi.fn(async (path: string, init?: RequestInit) => {
    calls.push({ path, init });
    if (fail(path)) throw new Error("refused");
    if (hold && (path.endsWith("/comments") || path.endsWith("/reader-comments"))) await hold;
    if (path.endsWith("/source")) return { version: { kind: "design" }, content: answers.source };
    if (path.endsWith("/reader-comments")) return answers.readers;
    if (path.endsWith("/comments")) return { comments: answers.comments };
    if (path === "/api/pages/design-systems") return { systems: answers.systems };
    return { ok: true };
  }),
  ApiError: class ApiError extends Error {},
}));

import { t } from "@/lib/i18n";
import type { PublishedPageSummary } from "../../../shared/published-pages";
import { PageAnnotationsPanel } from "./PageAnnotationsPanel";
import { PageCommentsPanel } from "./PageCommentsPanel";
import { PageDesignSystemPanel } from "./PageDesignSystemPanel";
import { PageEditorPanel } from "./PageEditorPanel";
import { PAGE_PANEL_EXIT_MS, PageModePanel, type PanelShell } from "./PageModePanel";
import { PageModeSide } from "./PageModeSide";
import { PageVersionsPanel } from "./PageVersionsPanel";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const version = (n: number, state = "proposed") => ({ n, kind: "design", title: "Harbor notes", createdAt: n * 60_000, state, bytes: 12, botId: "b1" });
const page = {
  id: "abcdefgh12345678", title: "Harbor notes", status: "published", access: "link", expiresAt: null,
  currentVersion: 2, botId: "b1", threadId: "t1", createdAt: 1, updatedAt: 1, expired: false, comments: 0,
  versions: [version(1), version(2, "published"), version(3, "declined")],
} as unknown as PublishedPageSummary;

let root: Root | null = null;
let host: HTMLElement;
const call = vi.fn(async (...args: [string, RequestInit]) => ({ ok: true, page, version: 4, comment: { id: "c9", at: 1, text: "Kept" }, ...(args[1].method ? { usedMethod: args[1].method } : {}) }));
const shell = (name: string, closing = false): PanelShell => ({ name, motion: { closing, exitProps: closing ? { inert: true, "aria-hidden": true } : {} } });

beforeEach(() => {
  calls.length = 0;
  call.mockClear();
  fail = () => false;
  hold = null;
  answers = { comments: [], readers: { comments: [], enabled: false, allowed: true }, systems: [], source: '<body data-sagax-design-system="ledger"><p>Harbor notes</p></body>' };
  host = document.createElement("div");
  host.setAttribute("data-page-surface", "abcdefgh12345678");
  host.innerHTML = '<button data-page-more="">Options</button><div data-mount=""></div>';
  document.body.append(host);
  root = createRoot(host.querySelector("[data-mount]")!);
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  vi.useRealTimers();
  document.body.innerHTML = "";
});

const flush = async () => { for (let i = 0; i < 8; i += 1) await act(async () => { await Promise.resolve(); }); };
async function render(element: ReturnType<typeof createElement>) {
  act(() => root!.render(element));
  await flush();
}
const side = () => host.querySelector<HTMLElement>("[data-page-side]")!;
const named = (label: string) => [...side().querySelectorAll<HTMLElement>("button, textarea, [role=switch]")].find((item) => (item.getAttribute("aria-label") ?? item.textContent) === label);
const click = (item: Element | null | undefined) => act(() => (item as HTMLElement).click());
/** The person types into a field the app controls. */
const type = (field: HTMLTextAreaElement, value: string) => act(() => {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, value);
  field.dispatchEvent(new Event("input", { bubbles: true }));
});

/** The header a person relies on: the mode's name, and no close of its own
 * (M-20261212-007: the page's bar ends the mode with Done and Escape). */
function expectHeader(name: string) {
  expect(side().getAttribute("role")).toBe("region");
  expect(side().getAttribute("aria-label")).toBe(name);
  expect(side().querySelector("[data-page-side-name]")?.textContent).toBe(name);
  expect(side().querySelector("[data-page-side-close]")).toBeNull();
  expect(side().querySelector("[data-page-side-header] button")).toBeNull();
}

/** Every action of the panel is a real control, in the tab order. */
function expectKeyboardReach(atLeast: number) {
  const controls = [...side().querySelectorAll<HTMLElement>("button, textarea, input, select, [role=switch]")];
  expect(controls.length).toBeGreaterThanOrEqual(atLeast);
  for (const control of controls) {
    expect(control.getAttribute("tabindex")).not.toBe("-1");
    // a name of its own, or its label's (a switch row)
    if (control instanceof HTMLButtonElement) expect((control.getAttribute("aria-label") || control.textContent || control.closest("label")?.textContent || "").trim()).not.toBe("");
  }
  // nothing clickable hides in a plain element
  expect(side().querySelector("div[onclick], span[onclick], li[onclick], [role=button]:not(button)")).toBeNull();
}

describe("the one shell of a page's mode panels", () => {
  it("names the mode, holds its body and its foot, and takes the focus when it opens", async () => {
    await render(createElement(PageModePanel, { ...shell("Comments"), panel: "comments", icon: MessageSquare, count: 3, footer: createElement("button", { type: "button" }, "Add"), children: createElement("p", null, "Body") }));
    expect(document.activeElement).toBe(side());
    expect(side().querySelector("[data-page-side-count]")?.textContent).toBe("3");
    expect(side().querySelector("[data-page-side-body]")?.textContent).toBe("Body");
    expect(side().querySelector("[data-page-side-footer] button")?.textContent).toBe("Add");
    expect(side().className).toContain("animate-panel-in");
    expectHeader("Comments");
  });

  it("a panel that leaves is only a picture: inert, hidden, no longer the page's side, and the focus goes back to Options", async () => {
    // the panel has no close of its own (M-20261212-007); the person's focus
    // is on one of its controls when the mode ends
    await render(createElement(PageModePanel, { ...shell("Comments"), panel: "comments", icon: MessageSquare, footer: createElement("button", { type: "button" }, "Add"), children: null }));
    side().querySelector<HTMLButtonElement>("[data-page-side-footer] button")!.focus();
    await render(createElement(PageModePanel, { ...shell("Comments", true), panel: "comments", icon: MessageSquare, footer: createElement("button", { type: "button" }, "Add"), children: null }));
    expect(host.querySelector("[data-page-side]")).toBeNull();
    const leaving = host.querySelector<HTMLElement>("[data-page-side-leaving]")!;
    expect(leaving.getAttribute("data-page-side-leaving")).toBe("comments");
    expect(leaving.hasAttribute("inert")).toBe(true);
    expect(leaving.getAttribute("aria-hidden")).toBe("true");
    expect(leaving.className).toContain("animate-panel-out");
    expect(leaving.className).toContain("pointer-events-none");
    expect(document.activeElement).toBe(host.querySelector("[data-page-more]"));
  });

  it("stays mounted for its way out, then is gone; another mode takes its place at once", async () => {
    vi.useFakeTimers();
    const props = { page, pageId: page.id, title: page.title, version: 2, shown: page.versions[1], busy: false, call: call as never, annotations: [], setAnnotations: () => {}, sent: false, onSendNotes: () => {}, onPage: () => {}, onPick: () => {}, onSaved: () => {} };
    await render(createElement(PageModeSide, { ...props, panel: "versions" }));
    expect(side().getAttribute("data-page-side")).toBe("versions");
    await render(createElement(PageModeSide, { ...props, panel: "annotate" }));
    expect(side().getAttribute("data-page-side")).toBe("annotate");
    expect(host.querySelector("[data-page-versions-list]")).toBeNull();
    await render(createElement(PageModeSide, { ...props, panel: null }));
    expect(host.querySelector("[data-page-side]")).toBeNull();
    expect(host.querySelector("[data-page-side-leaving]")?.getAttribute("data-page-side-leaving")).toBe("annotate");
    await act(async () => { vi.advanceTimersByTime(PAGE_PANEL_EXIT_MS + 1); });
    expect(host.querySelector("[data-page-side-leaving]")).toBeNull();
  });
});

describe("Comments", () => {
  const panel = () => createElement(PageCommentsPanel, { shell: shell(t("pages.comments.title")), pageId: page.id, version: 2, count: 0, call: call as never, onCount: () => {} });

  it("says there is no comment yet, and keeps the composer at the foot", async () => {
    await render(panel());
    expect(side().querySelector("[data-page-side-empty]")?.textContent).toContain(t("pages.comments.empty"));
    const field = side().querySelector<HTMLTextAreaElement>("[data-page-side-footer] textarea")!;
    expect(field.getAttribute("aria-label")).toBe(t("pages.comments.add"));
    // the field keeps its drag handle for a long draft, beside its growth
    expect(field.className).toContain("resize-y");
    expect(side().querySelector<HTMLButtonElement>("[data-page-comment-add]")!.disabled).toBe(true);
    expect(side().querySelector("[role=switch]")?.closest("label")?.textContent).toContain(t("pages.readers.title"));
    expectKeyboardReach(3);
    expectHeader(t("pages.comments.title"));
  });

  it("draws each comment as a card with its passage, and a reader's comment with Approve and Delete", async () => {
    answers.comments = [{ id: "c1", at: 60_000, text: "Add the September figures.", version: 2, anchor: { tag: "h2", text: "Sales", path: "body > h2" } }];
    answers.readers = { enabled: true, allowed: true, comments: [{ id: "r1", at: 60_000, name: "Ada", text: "Clear.", status: "pending" }] };
    await render(panel());
    expect(side().querySelector("[data-page-side-empty]")).toBeNull();
    expect(side().querySelector("[data-page-side-count]")?.textContent).toBe("1");
    const card = side().querySelector("[data-page-comment]")!;
    expect(card.textContent).toContain("Add the September figures.");
    expect(card.querySelector("[data-page-side-quote]")?.getAttribute("title")).toBe("body > h2");
    expect(card.querySelector("[data-page-side-quote]")?.textContent).toBe("Salesh2");
    expect(named(t("pages.comments.delete"))).toBeDefined();
    const approve = side().querySelector<HTMLButtonElement>("[data-reader-comment-approve]")!;
    expect(approve.getAttribute("aria-label")).toBe(t("pages.readers.approve"));
    expect(approve.textContent).toBe(t("pages.readers.approveShort"));
    click(approve);
    await flush();
    expect(call).toHaveBeenCalledWith("/reader-comments/r1/approve", expect.objectContaining({ method: "POST" }));
  });

  it("says when the comments could not be read, and Try again reads them again", async () => {
    fail = (path) => path.endsWith("/comments");
    await render(panel());
    const notice = side().querySelector("[data-page-side-notice='danger']")!;
    expect(notice.getAttribute("role")).toBe("alert");
    expect(notice.textContent).toContain(t("pages.comments.loadFailed"));
    expect(side().querySelector("[data-page-side-empty]")).toBeNull();
    fail = () => false;
    click(side().querySelector("[data-page-side-retry]"));
    await flush();
    expect(side().querySelector("[data-page-side-notice]")).toBeNull();
    expect(side().querySelector("[data-page-side-empty]")).not.toBeNull();
  });

  it("holds the readers' comments read apart: its loading, its failure, and its own Try again", async () => {
    let release = () => {};
    hold = new Promise<void>((done) => { release = done; });
    await render(panel());
    // both reads are on their way: each shows its loading of its own
    expect(side().querySelector("[data-page-side-loading]")).not.toBeNull();
    expect(side().querySelector("[data-page-readers] [data-page-side-loading]")).not.toBeNull();
    release();
    await flush();
    expect(side().querySelector("[role=switch]")).not.toBeNull();
    // a read of the readers' comments that fails says so on its own, and
    // its Try again reads it again
    await render(createElement("div"));
    fail = (path) => path.endsWith("/reader-comments");
    await render(panel());
    const notice = side().querySelector("[data-page-readers] [data-page-side-notice='danger']")!;
    expect(notice.getAttribute("role")).toBe("alert");
    expect(notice.textContent).toContain(t("pages.readers.loadFailed"));
    expect(side().querySelector("[role=switch]")).toBeNull();
    fail = () => false;
    click(notice.querySelector("[data-page-side-retry]"));
    await flush();
    expect(side().querySelector("[data-page-readers] [data-page-side-notice]")).toBeNull();
    expect(side().querySelector("[role=switch]")).not.toBeNull();
  });

  it("hides the stale actions once a reader's comment changed and the next read fails, and Try again reads without acting again", async () => {
    vi.useFakeTimers();
    answers.readers = { enabled: true, allowed: true, comments: [{ id: "r1", at: 60_000, name: "Ada", text: "Clear.", status: "pending" }] };
    await render(panel());
    click(side().querySelector<HTMLButtonElement>("[data-reader-comment-approve]")!);
    await flush();
    expect(call).toHaveBeenCalledWith("/reader-comments/r1/approve", expect.objectContaining({ method: "POST" }));
    // the approval went through; the read that follows it fails
    fail = (path) => path.endsWith("/reader-comments");
    await act(async () => { await Promise.resolve(); vi.advanceTimersByTime(0); });
    // the stale Approve is gone and the failed read says so
    const notice = side().querySelector("[data-page-readers] [data-page-side-notice='danger']")!;
    expect(notice.textContent).toContain(t("pages.readers.loadFailed"));
    expect(side().querySelector("[data-reader-comment-approve]")).toBeNull();
    // Try again reads the readers' comments again and acts nothing
    fail = () => false;
    click(notice.querySelector("[data-page-side-retry]"));
    await flush();
    expect(side().querySelector("[data-page-readers] [data-page-side-notice]")).toBeNull();
    expect(side().querySelector("[role=switch]")).not.toBeNull();
    // the approval is not repeated: no second action, only the read that
    // failed is asked for again
    expect(call.mock.calls.map(([path]) => path).filter((path) => path.endsWith("/approve"))).toHaveLength(1);
    expect(call.mock.calls.map(([, init]) => init.method ?? "GET")).toEqual(["POST"]);
  });

  it("shows the shape of what is coming while the comments are read", async () => {
    let release = () => {};
    hold = new Promise<void>((done) => { release = done; });
    await render(panel());
    expect(side().querySelector("[data-page-side-loading] [role=status]")?.textContent).toContain(t("pages.panel.loading"));
    release();
    await flush();
    expect(side().querySelector("[data-page-side-loading]")).toBeNull();
  });
});

describe("Annotate", () => {
  const notes = [{ n: 1, note: "", anchor: { tag: "h1", text: "Harbor notes", path: "body > h1" } }];
  const panel = (annotations = notes, extra: Record<string, unknown> = {}) => createElement(PageAnnotationsPanel, {
    shell: shell(t("pages.mode.annotate")), annotations, setAnnotations: vi.fn(), sent: false, busy: false, message: "About the page", onSend: vi.fn(), onComment: vi.fn(async () => true), ...extra,
  });

  it("says what to do while there is no note, and Send waits for one", async () => {
    await render(panel([]));
    const empty = side().querySelector("[data-page-side-empty]")!;
    expect(empty.textContent).toContain(t("pages.annotate.empty"));
    expect(empty.querySelector("[role=status]")?.textContent).toBe(t("pages.annotate.hint"));
    expect(side().querySelector<HTMLButtonElement>("[data-page-annotation-send]")!.disabled).toBe(true);
    expectHeader(t("pages.mode.annotate"));
  });

  it("draws each note with its passage, its field, Remove and Keep as a comment, and folds the message away", async () => {
    const onSend = vi.fn();
    await render(panel(notes, { onSend }));
    expect(side().querySelector("ol")?.getAttribute("aria-label")).toBe(t("pages.annotate.count", { count: "1" }));
    const note = side().querySelector("[data-page-annotation='1']")!;
    expect(note.querySelector("textarea")?.getAttribute("aria-label")).toBe(t("pages.annotate.note", { n: "1" }));
    // the note's field keeps its drag handle for a long draft, beside its growth
    expect(note.querySelector("textarea")!.className).toContain("resize-y");
    expect(named(t("pages.annotate.remove"))).toBeDefined();
    expect(note.querySelector("[data-page-annotation-keep]")?.textContent).toBe(t("pages.annotate.asComment"));
    const fold = named(t("pages.annotate.messagePreview"))!;
    expect(fold.getAttribute("aria-expanded")).toBe("false");
    expect(side().querySelector("[data-page-annotation-message]")).toBeNull();
    click(fold);
    expect(fold.getAttribute("aria-expanded")).toBe("true");
    expect(side().querySelector("[data-page-annotation-message]")?.textContent).toBe("About the page");
    click(side().querySelector("[data-page-annotation-send]"));
    expect(onSend).toHaveBeenCalledTimes(1);
    expectKeyboardReach(4);
  });

  it("takes the kept mark off a note once the note's text was edited", async () => {
    let list = notes;
    const rerender = () => render(createElement(PageAnnotationsPanel, {
      shell: shell(t("pages.mode.annotate")), annotations: list,
      setAnnotations: (update: (current: typeof notes) => typeof notes) => { list = update(list); },
      sent: false, busy: false, message: "About the page", onSend: vi.fn(), onComment: vi.fn(async () => true),
    }));
    await rerender();
    const note = side().querySelector("[data-page-annotation='1']")!;
    const keep = note.querySelector<HTMLButtonElement>("[data-page-annotation-keep]")!;
    click(keep);
    await flush();
    expect(keep.querySelector("svg.lucide-check")).not.toBeNull();
    type(note.querySelector<HTMLTextAreaElement>("textarea")!, "something else now");
    rerender();
    expect(keep.querySelector("svg.lucide-check")).toBeNull();
    expect(keep.querySelector("svg.lucide-message-square")).not.toBeNull();
  });
});

describe("Versions", () => {
  it("lists the versions newest first, marks the one shown and what each one is, and a pick shows it", async () => {
    const onPick = vi.fn();
    await render(createElement(PageVersionsPanel, { shell: shell(t("pages.mode.versions")), page, version: 2, onPick }));
    expect(side().querySelector("[data-page-side-count]")?.textContent).toBe("3");
    const rows = [...side().querySelectorAll<HTMLButtonElement>("[data-page-version]")];
    expect(rows.map((row) => row.getAttribute("data-page-version"))).toEqual(["3", "2", "1"]);
    expect(rows.map((row) => row.getAttribute("aria-pressed"))).toEqual(["false", "true", "false"]);
    expect(rows[0].textContent).toContain(t("pages.status.declined"));
    expect(rows[1].textContent).toContain(t("pages.status.published"));
    click(rows[2]);
    expect(onPick).toHaveBeenCalledWith(1);
    expectKeyboardReach(3);
    expectHeader(t("pages.mode.versions"));
  });
});

describe("Edit", () => {
  const panel = () => createElement(PageEditorPanel, { shell: shell(t("pages.edit")), pageId: page.id, version: 2, page, busy: false, call: call as never, onSaved: vi.fn() });

  it("holds the kind, the content and both ways to save at the foot", async () => {
    await render(panel());
    expect(side().querySelector("[data-open-board]")).toBeTruthy();
    expect(side().querySelector<HTMLTextAreaElement>("[data-page-editor]")!.value).toContain("Harbor notes");
    expect(named(t("pages.editor.kind"))?.getAttribute("aria-haspopup")).toBe("listbox");
    const foot = side().querySelector("[data-page-side-footer]")!;
    expect(foot.querySelector("[data-page-editor-save]")?.textContent).toBe(t("pages.editor.save"));
    expect(foot.querySelector("[data-page-editor-publish]")?.textContent).toBe(t("pages.editor.savePublish", { access: t("pages.access.link") }));
    click(foot.querySelector("[data-page-editor-save]"));
    await flush();
    expect(call).toHaveBeenCalledWith("/versions", expect.objectContaining({ method: "POST" }));
    expect(foot.querySelector("[data-page-editor-saved]")?.getAttribute("role")).toBe("status");
    expectKeyboardReach(4);
    expectHeader(t("pages.edit"));
  });

  it("says when the content could not be read; the editor still opens and Try again reads it again", async () => {
    fail = (path) => path.endsWith("/source");
    await render(panel());
    expect(side().querySelector("[data-page-side-notice='danger']")?.textContent).toContain(t("pages.editor.loadFailed"));
    expect(side().querySelector<HTMLTextAreaElement>("[data-page-editor]")!.value).toBe("");
    fail = () => false;
    click(side().querySelector("[data-page-side-retry]"));
    await flush();
    expect(side().querySelector("[data-page-side-notice]")).toBeNull();
    expect(side().querySelector<HTMLTextAreaElement>("[data-page-editor]")!.value).toContain("Harbor notes");
  });

  it("keeps a draft the person typed, and its kind, across a failed and a successful retry", async () => {
    fail = (path) => path.endsWith("/source");
    await render(panel());
    click(named(t("pages.editor.kind")));
    const options = [...document.body.querySelectorAll<HTMLElement>("[role=option]")];
    click(options[1]);
    await flush();
    expect(named(t("pages.editor.kind"))?.textContent).toContain(t("pages.kind.markdown"));
    type(side().querySelector<HTMLTextAreaElement>("[data-page-editor]")!, "a draft of my own");
    click(side().querySelector("[data-page-side-retry]"));
    await flush();
    expect(side().querySelector("[data-page-side-notice='danger']")).not.toBeNull();
    expect(side().querySelector<HTMLTextAreaElement>("[data-page-editor]")!.value).toBe("a draft of my own");
    fail = () => false;
    click(side().querySelector("[data-page-side-retry]"));
    await flush();
    expect(side().querySelector("[data-page-side-notice]")).toBeNull();
    expect(side().querySelector<HTMLTextAreaElement>("[data-page-editor]")!.value).toBe("a draft of my own");
    expect(named(t("pages.editor.kind"))?.textContent).toContain(t("pages.kind.markdown"));
  });
});

describe("Design system", () => {
  const panel = () => createElement(PageDesignSystemPanel, { shell: shell(t("pages.designSystem")), version: 2, page, busy: false, call: call as never, onSaved: vi.fn() });

  it("lists the systems, checks the one in use, and only the person's own can be removed", async () => {
    answers.systems = [
      { id: "ledger", name: "Ledger", summary: "Dense tables", tokens: { "--bg": "#000", "--accent": "#0a0" }, own: false },
      { id: "nimbus", name: "Nimbus kit", tokens: { "--bg": "#fff" }, own: true },
    ];
    await render(panel());
    const rows = [...side().querySelectorAll<HTMLButtonElement>("[data-design-systems] button[aria-pressed]")];
    expect(rows.map((row) => row.getAttribute("aria-pressed"))).toEqual(["true", "false"]);
    expect(rows[0].textContent).toContain("Dense tables");
    expect(rows[1].textContent).toContain(t("pages.designSystem.own"));
    expect(side().querySelectorAll("[data-design-system-remove]")).toHaveLength(1);
    expect(named(t("pages.designSystem.remove"))).toBeDefined();
    click(rows[1]);
    await flush();
    expect(call).toHaveBeenCalledWith("/versions", expect.objectContaining({ body: expect.stringContaining('"designSystem":"nimbus"') }));
    expectKeyboardReach(3);
    expectHeader(t("pages.designSystem"));
  });

  it("keeps the picks unavailable while the version's source could not be read, until Try again succeeds", async () => {
    answers.systems = [{ id: "ledger", name: "Ledger", tokens: { "--bg": "#000" }, own: false }];
    fail = (path) => path.endsWith("/source");
    await render(panel());
    const pick = () => side().querySelector<HTMLButtonElement>("[data-design-systems] button[aria-pressed]")!;
    expect(pick().disabled).toBe(true);
    click(pick());
    await flush();
    expect(call).not.toHaveBeenCalledWith("/versions", expect.anything());
    fail = () => false;
    click(side().querySelector("[data-page-side-retry]")!);
    await flush();
    expect(side().querySelector("[data-page-side-notice]")).toBeNull();
    expect(pick().disabled).toBe(false);
  });

  it("says when there is none to choose, and when the list could not be read", async () => {
    await render(panel());
    expect(side().querySelector("[data-page-side-empty]")?.textContent).toBe(t("pages.designSystem.empty"));
    fail = (path) => path === "/api/pages/design-systems";
    await render(createElement("div"));
    await render(panel());
    expect(side().querySelector("[data-page-side-notice='danger']")?.textContent).toContain(t("pages.designSystem.loadFailed"));
    expect(side().querySelector("[data-page-side-empty]")).toBeNull();
    expect(side().querySelector("[data-page-side-retry]")).not.toBeNull();
  });
});
