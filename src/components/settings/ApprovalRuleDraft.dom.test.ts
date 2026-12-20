// @vitest-environment happy-dom
// The confirmation step names the bot from the preview response. A phrase
// the person typed can differ from that name when the bot is not in the
// list this screen already has.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { setLocale } from "@/lib/i18n";
import { api } from "@/state/store";
import { ApprovalRuleDraft } from "./ApprovalRuleDraft";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const preview = vi.hoisted(() => ({
  body: {
    draft: { behavior: "ask" as const, botId: "bot-ledger", tool: "Read", target: { kind: "any" as const } },
    missing: [] as string[],
    scope: {},
    botName: "Ledger",
  },
}));

vi.mock("@/state/store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/state/store")>();
  return { ...actual, api: vi.fn(async () => preview.body) };
});

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  setLocale("en");
  vi.mocked(api).mockClear();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  setLocale("en");
});

it("shows the server bot name on the confirmation when the typed phrase differs", async () => {
  const sentence = 'Ask tool Read on any target for bot "quill"';
  await act(async () => {
    root.render(createElement(ApprovalRuleDraft, {
      behavior: "ask",
      bots: [],
      onClose: () => {},
      onSaved: () => {},
    }));
  });
  const form = host.querySelector<HTMLFormElement>("form")!;
  const input = form.querySelector<HTMLInputElement>("input")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, sentence);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => { form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  expect(vi.mocked(api)).toHaveBeenCalledWith("/api/approval-rules/preview", {
    method: "POST", body: JSON.stringify({ sentence }),
  });
  const bots = [...form.querySelectorAll("dt")].find((node) => node.textContent?.startsWith("Bots"));
  expect(bots?.parentElement?.querySelector("dd")?.textContent).toBe("Ledger");
});
