// @vitest-environment happy-dom
// M-20261216-012, lot L1d: a claude.ai artifact read live in the bot panel.
// The frame is the widget sandbox ("allow-scripts" only, never
// "allow-same-origin") open to the Internet (D-20261216-039) and away from
// Sagax (no fetch, no frame, no form); the thin header carries the title,
// the open comments, Open in the browser and the Sagax copy; every failure
// draws something (never an empty frame). The chat card's Open reads it in
// the panel only with the switch on; off, it goes to the browser as before.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setLocale } from "@/lib/i18n";
import { resetClaudeArtifactStore } from "@/lib/claude-artifacts";
import { currentSideArtifact, registerSideHost, resetOpenPage } from "@/lib/open-page";
import { OPEN_WEB_WIDGET_CSP, WIDGET_CSP, WIDGET_SANDBOX, buildOpenWebDocument, buildWidgetDocument } from "@/lib/rich-blocks";
import { ClaudeArtifactPanelView } from "./ClaudeArtifactPanelView";
import { ClaudeArtifactCard } from "./ClaudeArtifactCard";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const URL_A = "https://claude.ai/artifact/AbCdEf123456";
const artifact = { url: URL_A, title: "Quarter plan", botId: "nimbus", threadId: "t-nimbus" };
const PAGE_HTML = '<!doctype html><html><head><script src="https://cdn.example.com/chart.js"></script></head><body><h1>Quarter plan</h1><img src="https://images.example.com/a.png"></body></html>';

type Reply = { status?: number; body: unknown };
let routes: Record<string, () => Reply>;
let fetchMock: ReturnType<typeof vi.fn>;
let root: Root | null = null;

const json = ({ status = 200, body }: Reply) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

beforeEach(() => {
  setLocale("en");
  localStorage.clear();
  Object.defineProperty(window, "innerWidth", { configurable: true, value: 1280 });
  resetClaudeArtifactStore();
  routes = {};
  fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
    const path = String(input).split("?")[0]!;
    const route = routes[`${init?.method ?? "GET"} ${path}`];
    return json(route ? route() : { status: 404, body: { error: "not_found" } });
  });
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = "";
  resetOpenPage();
  vi.unstubAllGlobals();
});

async function flush() {
  for (let i = 0; i < 8; i++) await act(async () => { await Promise.resolve(); });
}

async function mount(element: ReturnType<typeof createElement>) {
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(element));
  await flush();
  return host;
}

const view = (extra: Record<string, unknown> = {}) => createElement(ClaudeArtifactPanelView, { artifact, onBack: () => {}, onClose: () => {}, ...extra });
const calls = (path: string) => fetchMock.mock.calls.filter(([input]) => String(input).split("?")[0] === path);

describe("the open-to-the-Internet frame policy (D-20261216-039)", () => {
  it("loads https scripts, styles, fonts and images, and never reaches out by fetch, frame or form", () => {
    const parts = OPEN_WEB_WIDGET_CSP.split("; ");
    expect(parts).toContain("default-src 'none'");
    for (const kind of ["script-src", "style-src", "img-src", "font-src", "media-src"]) {
      expect(parts.find((part) => part.startsWith(`${kind} `)), kind).toContain("https:");
    }
    for (const closed of ["connect-src 'none'", "frame-src 'none'", "worker-src 'none'", "object-src 'none'", "form-action 'none'", "base-uri 'none'"]) {
      expect(parts).toContain(closed);
    }
    expect(OPEN_WEB_WIDGET_CSP).not.toContain("'self'");
    expect(OPEN_WEB_WIDGET_CSP).not.toContain("http:");
    // every other widget keeps the closed policy
    expect(buildWidgetDocument("<p>x</p>", "light")).toContain(WIDGET_CSP);
    expect(buildWidgetDocument("<p>x</p>", "light")).not.toContain(OPEN_WEB_WIDGET_CSP);
  });

  it("puts the policy before any byte of the page, and none of Sagax's theme or kit", () => {
    const doc = buildOpenWebDocument('<script src="https://cdn.example.com/a.js"></script><p>x</p>');
    const policy = doc.indexOf(`content="${OPEN_WEB_WIDGET_CSP}"`);
    expect(policy).toBeGreaterThan(0);
    expect(policy).toBeLessThan(doc.indexOf("cdn.example.com"));
    expect(doc).not.toContain("sagax-theme");
    expect(doc).not.toContain("sagax-kit");
    // links still go to the browser through the parent
    expect(doc).toContain("omb-widget-open");
  });
});

describe("ClaudeArtifactPanelView", () => {
  it("draws the live page in the sandbox under a thin header", async () => {
    routes["GET /api/claude-artifacts/page"] = () => ({ body: { url: URL_A, title: "Quarter plan", owned: true, html: PAGE_HTML } });
    routes["GET /api/claude-artifacts/comments"] = () => ({ body: { threads: [
      { id: "c1", status: "open", text: "fix the goal", replies: [] },
      { id: "c2", status: "open", text: "and the date", replies: [] },
      { id: "c3", status: "resolved", text: "old", replies: [] },
    ] } });
    const host = await mount(view());
    const frame = host.querySelector<HTMLIFrameElement>("iframe[data-claude-artifact-frame]");
    expect(frame, "the live page").not.toBeNull();
    expect(frame!.getAttribute("sandbox")).toBe(WIDGET_SANDBOX);
    expect(frame!.getAttribute("sandbox")).not.toContain("allow-same-origin");
    const doc = frame!.getAttribute("srcdoc") ?? "";
    expect(doc).toContain(`content="${OPEN_WEB_WIDGET_CSP}"`);
    expect(doc).not.toContain(`content="${WIDGET_CSP}"`);
    expect(doc).toContain("https://cdn.example.com/chart.js");
    expect(String(calls("/api/claude-artifacts/page")[0]?.[0])).toContain(encodeURIComponent(URL_A));
    const header = host.querySelector("[data-page-header]")!;
    expect(header.textContent).toContain("Quarter plan");
    expect(header.querySelector('[data-claude-artifact-comment-count="2"]'), "two open comments").not.toBeNull();
    const open = header.querySelector<HTMLAnchorElement>("a[data-claude-artifact-open]")!;
    expect(open.getAttribute("href")).toBe(URL_A);
    expect(open.getAttribute("aria-label")).toBe("Open in browser");
    expect(header.querySelector("[data-claude-artifact-copy]")?.getAttribute("aria-label")).toBe("Request a Sagax copy");
    expect(header.querySelector("[data-side-reader-back]")).not.toBeNull();
    expect(header.querySelector("[data-page-close]")).not.toBeNull();
  });

  it("Back and X are the reader's own", async () => {
    routes["GET /api/claude-artifacts/page"] = () => ({ body: { url: URL_A, title: "Quarter plan", owned: false, html: PAGE_HTML } });
    const onBack = vi.fn();
    const onClose = vi.fn();
    const host = await mount(view({ onBack, onClose }));
    act(() => host.querySelector<HTMLElement>("[data-side-reader-back]")!.click());
    act(() => host.querySelector<HTMLElement>("[data-page-close]")!.click());
    expect(onBack).toHaveBeenCalledOnce();
    expect(onClose).toHaveBeenCalledOnce();
    expect(calls("/api/claude-artifacts/comments"), "not owned: no comments read").toHaveLength(0);
  });

  it("the Sagax copy asks the bot in the reading's conversation", async () => {
    routes["GET /api/claude-artifacts/page"] = () => ({ body: { url: URL_A, title: "Quarter plan", owned: false, html: PAGE_HTML } });
    routes["POST /api/claude-artifacts/copy"] = () => ({ body: { ok: true } });
    const host = await mount(view());
    await act(async () => host.querySelector<HTMLElement>("[data-claude-artifact-copy]")!.click());
    await flush();
    const sent = fetchMock.mock.calls.find(([input, init]) => String(input) === "/api/claude-artifacts/copy" && init?.method === "POST");
    expect(JSON.parse(String(sent?.[1]?.body))).toEqual({ url: URL_A, botId: "nimbus", threadId: "t-nimbus", destination: "sagax" });
  });

  it("another account's page is the consent card, never an empty frame", async () => {
    routes["GET /api/claude-artifacts/page"] = () => ({ body: { url: URL_A, blocked: "other_account", account: "engine@example.com" } });
    const host = await mount(view());
    expect(host.querySelector("iframe")).toBeNull();
    expect(host.querySelector("[data-claude-artifact-consent]")).not.toBeNull();
    expect(host.textContent).toContain("engine@example.com");
  });

  it("without a Claude connection: the Reconnect line", async () => {
    routes["GET /api/claude-artifacts/page"] = () => ({ status: 409, body: { error: "claude_not_signed_in" } });
    routes["GET /api/claude-artifacts/summary"] = () => ({ status: 409, body: { error: "claude_not_signed_in" } });
    const host = await mount(view());
    expect(host.querySelector("iframe")).toBeNull();
    expect(host.textContent).toContain("not signed in to claude.ai");
    expect(host.textContent).toContain("Reconnect the account");
  });

  it("a read error: the summary, Retry and Open in the browser; Retry reads again", async () => {
    let fail = true;
    routes["GET /api/claude-artifacts/page"] = () => fail
      ? { status: 502, body: { error: "boom" } }
      : { body: { url: URL_A, title: "Quarter plan", owned: false, html: PAGE_HTML } };
    routes["GET /api/claude-artifacts/summary"] = () => ({ body: { url: URL_A, title: "Quarter plan", owned: false, summary: "Three goals for the quarter." } });
    const host = await mount(view());
    expect(host.querySelector("iframe")).toBeNull();
    expect(host.textContent).toContain("could not be read");
    expect(host.textContent).toContain("Three goals for the quarter.");
    const browser = host.querySelector<HTMLAnchorElement>('[data-claude-artifact-unavailable] a[data-claude-artifact-open="browser"]');
    expect(browser?.textContent).toBe("Open in browser");
    fail = false;
    await act(async () => host.querySelector<HTMLElement>("[data-claude-artifact-retry]")!.click());
    await flush();
    expect(host.querySelector("iframe[data-claude-artifact-frame]")).not.toBeNull();
    expect(calls("/api/claude-artifacts/page")).toHaveLength(2);
  });

  it("over the cap: the summary and Open in the browser, no frame and no Retry", async () => {
    routes["GET /api/claude-artifacts/page"] = () => ({ status: 413, body: { error: "claude_artifact_page_too_large" } });
    routes["GET /api/claude-artifacts/summary"] = () => ({ body: { url: URL_A, title: "Quarter plan", owned: false, summary: "Three goals for the quarter." } });
    const host = await mount(view());
    expect(host.querySelector("iframe")).toBeNull();
    expect(host.textContent).toContain("too large to show here");
    expect(host.textContent).toContain("Three goals for the quarter.");
    expect(host.querySelector("[data-claude-artifact-retry]")).toBeNull();
    expect(host.querySelector('[data-claude-artifact-unavailable] a[data-claude-artifact-open="browser"]')).not.toBeNull();
  });
});

describe("the chat card's Open (M-20261216-012)", () => {
  const card = () => createElement(ClaudeArtifactCard, { url: URL_A, title: "Quarter plan", copyConversation: { botId: "nimbus", threadId: "t-nimbus" } });
  const clickOpen = (host: HTMLElement) => {
    const link = host.querySelector<HTMLAnchorElement>("a[data-claude-artifact-open]")!;
    const prevented = vi.fn();
    window.addEventListener("click", (event) => { prevented(event.defaultPrevented); event.preventDefault(); }, { once: true });
    act(() => link.click());
    return prevented;
  };

  beforeEach(() => {
    routes["GET /api/claude-artifacts/summary"] = () => ({ body: { url: URL_A, title: "Quarter plan", owned: false } });
  });

  it("off: Open goes to the browser as before, even with the bot's conversation on screen", async () => {
    registerSideHost("nimbus");
    const host = await mount(card());
    expect(clickOpen(host)).toHaveBeenCalledWith(false);
    expect(currentSideArtifact()).toBeNull();
  });

  it("on: Open reads the live page in the bot's panel", async () => {
    localStorage.setItem("sagax.sidePanelLibrary.v1", "on");
    registerSideHost("nimbus");
    const host = await mount(card());
    expect(clickOpen(host)).toHaveBeenCalledWith(true);
    expect(currentSideArtifact()).toMatchObject({ url: URL_A, title: "Quarter plan", botId: "nimbus", threadId: "t-nimbus" });
  });

  it("on but narrow: the browser, today's path", async () => {
    localStorage.setItem("sagax.sidePanelLibrary.v1", "on");
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 900 });
    registerSideHost("nimbus");
    const host = await mount(card());
    expect(clickOpen(host)).toHaveBeenCalledWith(false);
    expect(currentSideArtifact()).toBeNull();
  });
});
