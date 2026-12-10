// @vitest-environment happy-dom
// What a person reads under the bot's answer after "make me a page"
// (M-20261210-003, D-20261210-009), with the real catalogs, in English and
// in French: the page card for a page made the page way, and the card of a
// page the artifact store still holds (one that refreshes itself). Neither
// says "Artifact" any more, in a visible word, a tooltip or a label read
// aloud.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

const { ApiError } = vi.hoisted(() => ({
  ApiError: class ApiError extends Error {
    status: number;
    constructor(message: string, status: number) {
      super(message);
      this.status = status;
    }
  },
}));

vi.mock("@/state/store", () => ({
  api: vi.fn(async (path: string) => {
    if (path === "/api/pages/policy") return { linkSharing: true, readerComments: true };
    if (/\/capabilities\?version=\d+$/.test(path)) return { version: 1, capabilities: { data: [], viewer: false, open: false } };
    if (/^\/api\/pages\/[^/]+\/versions\/\d+$/.test(path)) {
      return { version: { n: 1, kind: "html", title: "Team dashboard", state: "proposed", previewPath: "/pages/preview/abcdefgh12345678/1" } };
    }
    if (path.startsWith("/api/pages/")) {
      return {
        page: {
          id: "abcdefgh12345678", title: "Team dashboard", status: "draft", access: "private", expiresAt: null, currentVersion: null,
          botId: "b1", threadId: "t1", createdAt: 1, updatedAt: 1, expired: false, comments: 0,
          versions: [{ n: 1, kind: "html", title: "Team dashboard", createdAt: 1, state: "proposed", bytes: 10, botId: "b1" }],
        },
      };
    }
    if (path.includes("/artifacts/")) return { artifact: { rev: 2 }, versions: [{ rev: 1 }] };
    throw new ApiError("unexpected", 500);
  }),
  useStore: () => ({ state: { groups: [] }, dispatch: vi.fn() }),
  ApiError,
}));
vi.mock("../WidgetFrame", () => ({ useWidgetTheme: () => ({ scheme: "light", css: "", tokens: {} }) }));
vi.mock("@/lib/open-page", () => ({ openPage: vi.fn() }));
vi.mock("@/lib/artifact-events", () => ({ openArtifact: vi.fn(), openArtifactWindow: vi.fn() }));

import { loadLocale } from "@/lib/i18n";
import { forgetVersionCapabilities } from "@/lib/page-capabilities-line";
import type { Message } from "@/state/store";
import { PagePublishCard } from "../PublishedPages";
import { SagaxArtifactChatCard } from "./SagaxArtifactChatCard";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = "";
  forgetVersionCapabilities();
});

/** Every word of a card a person can meet: what is drawn, and each tooltip and label. */
function words(host: HTMLElement): string {
  const attributes = [...host.querySelectorAll("*")].flatMap((element) => ["aria-label", "title", "alt", "placeholder"].map((name) => element.getAttribute(name) ?? ""));
  return [host.textContent ?? "", ...attributes].join(" ");
}

async function mount(element: ReturnType<typeof createElement>): Promise<HTMLElement> {
  const host = document.createElement("div");
  document.body.append(host);
  await act(async () => {
    root = createRoot(host);
    root.render(element);
  });
  for (let i = 0; i < 8; i += 1) await act(async () => { await Promise.resolve(); });
  return host;
}

const pageRow = { id: "m1", at: 1, role: "bot", kind: "text", text: "Page proposed: Team dashboard (version 1). Review it, then choose who can see it before publishing.", pagePublish: { pageId: "abcdefgh12345678", version: 1, title: "Team dashboard" } } as unknown as Message;
const keptRow = { id: "m2", at: 2, role: "bot", kind: "text", text: "Page saved: Open requests", artifactCard: { artifactId: "art_aaaaaaaaaaaa", title: "Open requests", rev: 2 } } as unknown as Message;

describe.each([["en", "Only you"], ["fr", "Toi seul"]])("the cards after « make me a page », in %s", (lang) => {
  it("draws the page card for a page made the page way: private, and no word says Artifact", async () => {
    await loadLocale(lang);
    const host = await mount(createElement(PagePublishCard, { message: pageRow }));
    expect(host.querySelector("[data-page-card=abcdefgh12345678]")).not.toBeNull();
    expect(host.querySelector("[data-artifact-chat-card]")).toBeNull();
    // a draft: nothing shared, nothing published
    expect(host.querySelector("[data-page-card-state]")?.getAttribute("data-page-card-state")).toBe("draft");
    expect(words(host)).toContain("Team dashboard");
    expect(words(host)).not.toMatch(/art[ie]fact/i);
  });

  it("reads « Page » on the card of a page that refreshes itself, never Artifact", async () => {
    await loadLocale(lang);
    const host = await mount(createElement(SagaxArtifactChatCard, { message: keptRow, botId: "b1" }));
    const card = host.querySelector("[data-artifact-chat-card=art_aaaaaaaaaaaa]")!;
    expect(card.getAttribute("aria-label")).toBe("Page Open requests");
    expect(card.querySelector("span.text-ink-secondary")?.textContent).toBe("Page");
    expect(words(host)).not.toMatch(/art[ie]fact/i);
    // what the card could do, it still does: its versions, the side, a window
    expect(host.querySelector("[data-artifact-chat-version]")).not.toBeNull();
    expect(host.querySelector("[data-artifact-chat-beside]")).not.toBeNull();
    expect(host.querySelector("[data-artifact-chat-window]")).not.toBeNull();
  });
});
