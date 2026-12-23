// The superseded state is the credential card's equivalent of an expired
// proposal: the request that created it is dead, so the card must stop
// offering entry (form, dismiss, retry) and say what replaced it.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Message } from "@/state/store";

const dispatch = vi.fn();
vi.mock("@/state/store", async (original) => ({
  ...await original<typeof import("@/state/store")>(),
  useStore: () => ({ dispatch, state: { config: undefined } }),
}));

import { SecretRequestCard } from "./SecretRequestCard";

const secretCard = (secret: Record<string, unknown>): Message => ({
  id: "secret-card",
  role: "bot",
  kind: "secret",
  at: 1,
  text: "Securely provide the OpenAI API key.",
  secret: {
    target: "openaiImageApiKey",
    label: "OpenAI API key",
    description: "Generate a key at platform.openai.com. Scout can use it but never read it back.",
    placeholder: "sk-…",
    helpUrl: "https://platform.openai.com/api-keys",
    requestKey: "request-key-1",
    ...secret,
  },
});

const view = (secret: Record<string, unknown>) => renderToStaticMarkup(createElement(SecretRequestCard, {
  botId: "bot-1",
  threadId: "thread-1",
  message: secretCard(secret),
}));

beforeEach(() => {
  vi.stubGlobal("window", {});
  dispatch.mockReset();
});

describe("SecretRequestCard superseded requests", () => {
  it("still offers entry while the newest request is pending", () => {
    const html = view({});
    expect(html).toContain("Save securely");
    expect(html).toContain("never added to chat.");
  });

  it("stops offering entry and names its replacement once superseded", () => {
    const html = view({ superseded: true });
    expect(html).toContain("Superseded");
    expect(html).toContain("replaced by a newer one for the same key");
    expect(html).toContain("Superseded by a newer request");
    expect(html).not.toContain("Save securely");
    expect(html).not.toContain("type=\"password\"");
    expect(html).not.toContain("Not now");
    expect(html).not.toContain("Waiting to resume safely");
  });
});

describe("SecretRequestCard on a page reached through a desktop paired to another computer", () => {
  const remote = (secret: Record<string, unknown>) => {
    vi.stubGlobal("window", { ogb: { remoteClient: { active: true } } });
    return view(secret);
  };

  it("offers the field for a custom secret the server keeps", () => {
    const html = remote({
      target: "customSecret",
      label: "Mailbox password",
      delivery: "ref",
      placeholder: "",
      helpUrl: "",
      reason: "To check mail.",
    });
    expect(html).toContain('type="password"');
    expect(html).not.toContain("must be saved on the host computer");
  });

  it("sends a key the host computer keeps in its own encrypted store to that computer", () => {
    const html = remote({ target: "boxToken", label: "Boat token" });
    expect(html).toContain("must be saved on the host computer");
    expect(html).not.toContain('type="password"');
  });
});

describe("SecretRequestCard ask card", () => {
  it("waits as a compact ask card with a masked field", () => {
    const html = view({});
    expect(html).toContain('data-ask-card="pending"');
    expect(html).toContain("text-accent-text");
    expect(html).toContain('type="password"');
    expect(html).toContain('autoComplete="new-password"');
  });

  it("keeps the note lock from shrinking when the line is narrow", () => {
    const html = view({});
    const note = html.match(/<span class="flex items-center gap-1">([\s\S]*?)<\/span>/);
    expect(note?.[1] ?? "").toContain("shrink-0");
  });

  it("folds into one line that names the key once it is saved and the bot resumed", () => {
    const html = view({ provided: true, resumed: true });
    expect(html).toContain('data-ask-card="settled"');
    expect(html).toContain("OpenAI API key saved securely");
    expect(html).toContain("Bot resumed without seeing the key");
    expect(html).not.toContain("<input");
    expect(html).not.toContain("<form");
  });

  it("keeps a retry on the line when resuming after the save failed", () => {
    const html = view({ provided: true, error: "The bot could not be resumed." });
    expect(html).toContain('data-ask-card="settled"');
    expect(html).toContain("Try again");
    expect(html).toContain("The bot could not be resumed.");
    expect(html).not.toContain('type="password"');
  });

  it("shows a custom secret card with the delivery note and no help link", () => {
    const html = view({
      target: "customSecret",
      label: "Stripe secret key",
      reason: "To create a webhook for the shop.",
      delivery: "ref",
      placeholder: "sk_live_…",
      helpUrl: "",
      description: "To create a webhook for the shop. Scout gets a one-use reference for Sagax's own tools and never sees it.",
    });
    expect(html).toContain("Stripe secret key");
    expect(html).toContain("To create a webhook for the shop.");
    expect(html).toContain("one use by its own tools");
    expect(html).toContain('type="password"');
    expect(html).not.toContain("Where to get this key");
  });
});

describe("SecretRequestCard help link", () => {
  it("links to a web page the server names", () => {
    const html = view({});
    expect(html).toContain("Where to get this key");
    expect(html).toContain('href="https://platform.openai.com/api-keys"');
  });

  it("shows no link when the address the server names is not a web page", () => {
    for (const refused of ["data:text/html,<p>demo</p>", "demo-app://run", "file:///tmp/demo", "javascript:alert(1)", "not a url"]) {
      const html = view({ helpUrl: refused });
      expect(html, refused).not.toContain("Where to get this key");
      expect(html, refused).not.toContain("demo-app:");
      expect(html, refused).toContain("Save securely");
    }
  });
});
