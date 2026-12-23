// @vitest-environment happy-dom
// Closing a key card, or retrying a failed resume, updates the same card
// the thread already drew. That second render must call the same hooks as
// the first and then draw nothing: a successful decline has no line to keep.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { createElement } from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Message } from "@/state/store";

vi.mock("@/state/store", async (original) => ({
  ...await original<typeof import("@/state/store")>(),
  useStore: () => ({ dispatch: vi.fn(), state: { config: undefined } }),
}));

import { SecretRequestCard } from "./SecretRequestCard";

const secretCard = (secret: Record<string, unknown>): Message => ({
  id: "secret-card",
  role: "bot",
  kind: "secret",
  at: 1,
  text: "A key is required.",
  secret: {
    target: "openaiImageApiKey",
    label: "Demo API key",
    description: "A stand-in key for the example service.",
    placeholder: "sk-…",
    helpUrl: "https://example.test/keys",
    requestKey: "request-key-1",
    ...secret,
  },
});

const card = (secret: Record<string, unknown>) => createElement(SecretRequestCard, {
  botId: "bot-1",
  threadId: "thread-1",
  message: secretCard(secret),
});

describe("SecretRequestCard close and retry", () => {
  let root: Root;
  let container: HTMLDivElement;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it("draws nothing after the open card is dismissed", () => {
    act(() => { root.render(card({})); });
    expect(container.textContent).toContain("Save securely");
    act(() => { root.render(card({ dismissed: true, resumed: true })); });
    expect(container.innerHTML).toBe("");
  });

  it("draws nothing after a failed decline is resumed", () => {
    act(() => {
      root.render(card({ dismissed: true, resumed: false, error: "The bot could not be resumed." }));
    });
    expect(container.textContent).toContain("Try again");
    act(() => { root.render(card({ dismissed: true, resumed: true })); });
    expect(container.innerHTML).toBe("");
  });
});
