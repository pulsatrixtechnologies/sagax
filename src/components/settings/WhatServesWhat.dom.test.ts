// @vitest-environment happy-dom
// #5180: Settings > Account > Connected accounts > What serves what
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setLocale } from "@/lib/i18n";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const fixture = vi.hoisted(() => ({
  view: {
    organization: true,
    aspects: [
      { aspect: "text", forms: [
        { form: "personal-account", via: "subscription", rank: 1, state: "active" },
        { form: "personal-key", via: "speaker-key", rank: 2, state: "active" },
        { form: "org-account", via: "org-account", rank: 3, state: "absent" },
        { form: "org-key", via: "org-key", rank: 4, state: "absent" },
      ] },
      { aspect: "phone", forms: [
        { form: "personal-account", via: "grok-account", rank: 1, state: "active" },
        { form: "personal-key", via: "voice-key", rank: 2, state: "held" },
        { form: "org-account", via: "org-account", rank: 3, state: "absent" },
        { form: "org-key", via: "org-key", rank: 4, state: "absent" },
      ] },
    ],
  } as const,
}));

vi.mock("@/state/store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/state/store")>();
  return {
    ...actual,
    api: vi.fn(async (path: string) => {
      if (path === "/api/me/credential-serves") return fixture.view;
      throw new Error(`no answer for ${path}`);
    }),
    useStore: () => ({ state: { bots: [], config: {} }, dispatch: vi.fn() }),
  };
});

describe("WhatServesWhat (#5180)", () => {
  let root: Root;
  let host: HTMLDivElement;

  beforeEach(() => {
    setLocale("en");
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  it("shows each aspect with live states from the serves route", async () => {
    const { WhatServesWhat } = await import("./WhatServesWhat");
    await act(async () => {
      root.render(createElement(WhatServesWhat));
      await Promise.resolve();
      await Promise.resolve();
    });
    const card = host.querySelector('[data-settings-card="providers.serves"]');
    expect(card).toBeTruthy();
    expect(card!.textContent).toContain("What serves what");
    expect(card!.textContent).toContain("Text");
    expect(card!.textContent).toContain("Your Grok account");
    expect(card!.textContent).toContain("active");
    expect(card!.querySelector('[data-serves-form="personal-key"][data-serves-state="held"]')).toBeTruthy();
    expect(card!.textContent).toContain("paid fallback not permitted");
    expect(JSON.stringify(fixture.view)).not.toMatch(/sk-|xai-|grk-/);
  });

  it("uses tutoiement French labels", async () => {
    setLocale("fr");
    const { WhatServesWhat } = await import("./WhatServesWhat");
    await act(async () => {
      root.render(createElement(WhatServesWhat));
      await Promise.resolve();
      await Promise.resolve();
    });
    const card = host.querySelector('[data-settings-card="providers.serves"]');
    expect(card!.textContent).toContain("Ce qui sert quoi");
    expect(card!.textContent).toContain("Ton compte Grok");
    expect(card!.textContent).toContain("retenue");
  });
});
