// A paired phone's sealed answer to a secret the bot named itself: opened
// here, kept by the card's own save, and answered once however often the
// phone sends the same envelope again.
import { describe, expect, it, vi } from "vitest";

import { createSaveCustomSecret } from "../host/save-custom-secret.ts";
import { PhoneSecretSubmissionRegistry, type PhoneSecretContext } from "../phone/phone-secret.ts";
import { CUSTOM_SECRET_TARGET } from "../../shared/credential-request.ts";
import type { SecretRequestCardData } from "../../shared/wire.ts";
import { createProvideSecretFromPhone } from "./provideSecretFromPhone.ts";

const VALUE = "fake-door-code";
const CONTEXT: PhoneSecretContext = {
  version: 1, keyId: "k".repeat(22), deviceId: "phone-1", botId: "bot-1", threadId: "thread-1", messageId: "card-1",
  target: CUSTOM_SECRET_TARGET, requestKey: "rk-1", encapsulatedKey: "e".repeat(87), ciphertext: "c".repeat(40),
};

function setup() {
  const card: { id: string; secret: SecretRequestCardData } = {
    id: "card-1",
    secret: { target: CUSTOM_SECRET_TARGET, label: "Door code", description: "", placeholder: "", helpUrl: "", requestKey: "rk-1", delivery: "ref" },
  };
  const kept: string[] = [];
  const submissions = new PhoneSecretSubmissionRegistry();
  const key = (threadId: string, messageId: string, requestKey: string) => `${threadId}:${messageId}:${requestKey}`;
  const resumeSecretCard = vi.fn(() => { card.secret = { ...card.secret, provided: true, resumed: true }; return true; });
  const currentSecretState = () => ({ provided: card.secret.provided === true, resumed: card.secret.resumed === true });
  const save = createSaveCustomSecret({
    secretMessage: () => card as never,
    phoneSubmissionInFlight: (threadId, messageId, requestKey) => submissions.has(key(threadId, messageId, requestKey)),
    turnPrincipal: () => "local",
    answeringPrincipal: () => "local",
    savedValue: () => null,
    keepInVault: () => {},
    keepCardSecret: ({ secret, value }) => { kept.push(value); card.secret = { ...secret, savedAt: 1 }; },
    resumeSecretCard,
    currentSecretState,
    warn: () => {},
  });
  const provide = createProvideSecretFromPhone(() => ({
    cfg: {},
    connectorThread: () => ({}),
    secretMessage: () => card,
    phoneSecretSubmissions: submissions,
    phoneSecretSubmissionKey: key,
    phoneSecrets: { provideCustom: (_context: unknown, keep: (value: string) => unknown) => keep(VALUE), provide: () => { throw new Error("not a provider key"); } },
    resumeSecretCard,
    currentSecretState,
    store: { patchMessage: () => { throw new Error("the card's own save records it"); } },
  }));
  const saveCustom = (input: { value: string; phoneOperationId: string }) => save({ kind: "loopback" } as never, "bot-1", "thread-1", "card-1", input);
  return { card, kept, provide, saveCustom, resumeSecretCard };
}

describe("a secret the bot named, answered from a paired phone", () => {
  it("keeps the value behind the card, resumes the task and never puts it on the card", async () => {
    const { card, kept, provide, saveCustom } = setup();
    await expect(provide(CONTEXT, "phone-1", saveCustom)).resolves.toEqual({ provided: true, resumed: true });
    expect(kept).toEqual([VALUE]);
    expect(JSON.stringify(card)).not.toContain(VALUE);
  });

  it("answers an exact retry as saved and refuses another value", async () => {
    const { kept, provide, saveCustom } = setup();
    await provide(CONTEXT, "phone-1", saveCustom);
    await expect(provide(CONTEXT, "phone-1", saveCustom)).resolves.toEqual({ provided: true, resumed: true });
    await expect(provide({ ...CONTEXT, ciphertext: "d".repeat(40) }, "phone-1", saveCustom)).rejects.toMatchObject({ status: 409 });
    expect(kept).toEqual([VALUE]);
  });

  it("repairs a save whose task was not resumed, without keeping the value twice", async () => {
    const { kept, provide, saveCustom, resumeSecretCard } = setup();
    resumeSecretCard.mockImplementationOnce(() => false);
    await expect(provide(CONTEXT, "phone-1", saveCustom)).rejects.toMatchObject({ status: 409 });
    await expect(provide(CONTEXT, "phone-1", saveCustom)).resolves.toEqual({ provided: true, resumed: true });
    expect(kept).toEqual([VALUE]);
  });

  it("refuses another phone's envelope", async () => {
    const { kept, provide, saveCustom } = setup();
    await expect(provide(CONTEXT, "phone-2", saveCustom)).rejects.toMatchObject({ status: 409 });
    expect(kept).toEqual([]);
  });
});
