// @vitest-environment happy-dom
// #10169: saying no on a card either works or says why it cannot, the buttons
// stay until an answer is recorded, and the server's refusals read in the
// app's language.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { loadLocale } from "@/lib/i18n";
import { plainErrorLine } from "@/lib/plain-error";
import { serverErrorMessage } from "@/lib/server-error-text";
import { dispatchSendEffects } from "@/state/store/dispatch-send";
import type { DispatchEnv } from "@/state/store/dispatch-types";
import { ApiError, BotEditorStore, type Message, type useStore } from "@/state/store";
import { refusedAnswerLine } from "./OutboundCard";
import { VaultRequestCard } from "./VaultRequestCard";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const api = vi.hoisted(() => vi.fn());
vi.mock("@/state/store/api", async (original) => ({ ...await original<typeof import("@/state/store/api")>(), api }));
const dismissCard = vi.hoisted(() => vi.fn());
vi.mock("@/lib/credential-vault", async (original) => ({
  ...await original<typeof import("@/lib/credential-vault")>(),
  dismissCard,
  loadCredentials: vi.fn(async () => ({ items: [] })),
  matchingItems: () => [],
  loadCardOnePassword: vi.fn(async () => ({ available: false, items: [] })),
}));

let host: HTMLDivElement;
let root: Root;
beforeEach(() => { api.mockReset(); dismissCard.mockReset(); host = document.createElement("div"); document.body.append(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); });

it("says why when the vault card cannot be declined", async () => {
  dismissCard.mockRejectedValue(new Error("Only the person this request was made for can answer it."));
  const store = { state: { bots: [], config: {} }, dispatch: vi.fn() } as unknown as ReturnType<typeof useStore>;
  const message = { id: "m-v", role: "bot", kind: "secret", at: 1, secret: { target: "vault-login", vault: { domain: "example.test", principalId: "person" }, label: "example.test", requestKey: "k" } } as unknown as Message;
  await act(async () => { root.render(createElement(BotEditorStore, { value: store, children: createElement(VaultRequestCard, { botId: "b", threadId: "t", message }) })); });
  const close = host.querySelector<HTMLButtonElement>("button[aria-label]")!;
  await act(async () => { close.click(); });
  expect(dismissCard).toHaveBeenCalledOnce();
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("Only the person");
});

it("gives a meeting card its buttons back when the server refuses the answer", async () => {
  api.mockRejectedValue(new ApiError("The meeting notetaker is off.", 403, { code: "meetings_disabled" }));
  const card = { requestId: "req-meet", title: "Join", subtitle: "", options: [], tool: "join_meeting", meetingRequest: { requestId: "req-meet", status: "pending" } };
  const bot = { id: "b", threadId: "t", messages: [{ id: "m-m", role: "bot", kind: "options", at: 1, card }] };
  const rawDispatch = vi.fn();
  const showError = vi.fn();
  dispatchSendEffects({ type: "answerCard", botId: "b", threadId: "t", messageId: "m-m", answer: "Join and take notes" }, {
    rawDispatch, showError, stateRef: { current: { bots: [bot], groups: [] } },
    cardTarget: () => ({ host: bot, card, inRoom: false }),
    waitForExecutionSettings: async () => {}, executionBotsBeforeAction: [],
  } as unknown as DispatchEnv);
  await expect.poll(() => showError).toHaveBeenCalled();
  expect(rawDispatch.mock.calls.map((call) => call[0])).toContainEqual({ type: "decideFailed", threadId: "t", requestId: "req-meet", settle: { answered: undefined }, resumes: true });
});

// #10545: a proposal's answer that the server did not take gives the card its
// buttons back, the same way a request card does (#10169).
it("gives a refused proposal its buttons back", async () => {
  api.mockRejectedValue(new ApiError("Server error.", 500, {}));
  const card = { proactiveProposal: { id: "prop-1" }, options: ["Yes", "No"] };
  const row = { id: "m-p", role: "bot", kind: "options", at: 1, card };
  const bot = { id: "b", threadId: "t", messages: [row] };
  const rawDispatch = vi.fn();
  const showError = vi.fn();
  dispatchSendEffects({ type: "answerCard", botId: "b", threadId: "t", messageId: "m-p", answer: "Yes" }, {
    rawDispatch, showError, stateRef: { current: { bots: [bot], groups: [] } },
    cardTarget: () => ({ host: bot, card, inRoom: false }),
    waitForExecutionSettings: async () => {}, executionBotsBeforeAction: [],
  } as unknown as DispatchEnv);
  await expect.poll(() => showError).toHaveBeenCalled();
  expect(rawDispatch.mock.calls.map((call) => call[0])).toContainEqual({ type: "messagePatched", threadId: "t", message: { ...row, card: { ...card, answered: undefined, answeredText: undefined } } });
});

describe("in French", () => {
  beforeEach(async () => { await loadLocale("fr"); });
  afterEach(async () => { await loadLocale("en"); });

  it("reads the server's refusals by their code", () => {
    for (const code of ["meetings_disabled", "phone_calls_unavailable", "proposal_gone", "remote_session_not_open", "vault_unavailable", "vault_answered", "vault_gone", "widget_gone"]) {
      expect(serverErrorMessage({ code, error: "English words" })).toMatch(/[a-zé]/);
      expect(serverErrorMessage({ code, error: "English words" })).not.toBe("English words");
    }
    expect(serverErrorMessage({ code: "phone_calls_unavailable" })).toBe("Les appels téléphoniques ne sont pas offerts sur ce serveur.");
  });

  it("says that a no did not go through, and why", () => {
    const answered = new ApiError("This purchase was already answered.", 409, { code: "not_pending" });
    expect(refusedAnswerLine(answered, false)).toBe("Le refus n'est pas passé. Cette demande a déjà reçu une réponse.");
    expect(refusedAnswerLine(answered, true)).toBe("Cette demande a déjà reçu une réponse.");
  });

  it("says a provider's passing trouble in one line, without the code", () => {
    const line = 'Claude is overloaded right now (HTTP 529; Claude says: "Overloaded (try later)"). This is usually temporary, so try again in a few minutes.';
    expect(plainErrorLine(line)).toBe("Claude est surchargé pour le moment. Réessaie dans quelques minutes.");
    expect(plainErrorLine("Claude hit a rate limit (HTTP 429). Wait a minute, then run it again.")).toContain("limite de débit");
    expect(plainErrorLine("Claude had a temporary server problem (HTTP 500). Try again in a few minutes.")).toContain("problème temporaire");
    expect(plainErrorLine("The server is overloaded right now.")).toBeUndefined();
  });
});
