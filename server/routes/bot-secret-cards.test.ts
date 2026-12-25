import { expect, it, vi } from "vitest";
import { createBotSecretCardRoutes } from "./bot-secret-cards.ts";
import { companionIdentityHeaders } from "../../companion/src/proxy.ts";
import { PRODUCT_KEY_TARGET } from "../../shared/credential-request.ts";

async function answer(action: string, recipient?: string) {
  const resumeSecretCard = vi.fn(() => true);
  const json = vi.fn();
  const route = createBotSecretCardRoutes({
    secretMessage: () => ({ id: "tile", secret: { target: PRODUCT_KEY_TARGET, provided: action === "resume", product: { for: recipient }, result: { ok: true } } }) as never,
    mayAnswer: () => true,
    getConfig: () => ({} as never),
    phoneSecretSubmissions: new Set<string>(),
    phoneSecretSubmissionKey: () => "slot",
    provideSecretFromPhone: vi.fn(),
    resumeSecretCard,
    currentSecretState: () => ({ provided: true, resumed: true }),
  });
  await route({
    path: `/api/bots/wren/secret-cards/tile/${action}`, method: "POST", json,
    auth: { kind: "session", session: { principalId: "indigo" } },
    readBody: async () => ({ threadId: "atelier" }),
  } as never);
  return { status: json.mock.calls[0]?.[1], resumeSecretCard };
}

it.each(["provided", "resume", "dismiss"])("keeps a named card private on %s", async (action) => {
  const other = await answer(action, "coral");
  expect(other.status).toBe(404);
  expect(other.resumeSecretCard).not.toHaveBeenCalled();
});
it.each(["indigo", undefined])("allows dismissal by the recipient or for a shared card (%s)", async (recipient) => {
  expect((await answer("dismiss", recipient)).status).toBe(200);
});

it("passes a picked saved item through to the custom secret save", async () => {
  const saveCustomSecret = vi.fn(() => ({ status: 200, body: {} }));
  const route = createBotSecretCardRoutes({
    secretMessage: () => null as never,
    mayAnswer: () => true,
    getConfig: () => ({} as never),
    phoneSecretSubmissions: new Set<string>(),
    phoneSecretSubmissionKey: () => "slot",
    provideSecretFromPhone: vi.fn(),
    resumeSecretCard: vi.fn(),
    currentSecretState: () => ({ provided: true, resumed: true }),
    saveCustomSecret,
  });
  const auth = { kind: "session", session: { principalId: "indigo" } };
  await route({
    path: "/api/bots/wren/secret-cards/tile/save", method: "POST", json: vi.fn(),
    req: { headers: { "content-type": "application/json" } },
    auth,
    readBody: async () => ({ threadId: "atelier", itemId: "itm-1" }),
  } as never);
  expect(saveCustomSecret).toHaveBeenCalledWith(auth, "wren", "atelier", "tile", { value: undefined, itemId: "itm-1" });
});

const KEY_ID = "k".repeat(22);
async function provideFromPhone(target: string, saveCustomSecret?: ReturnType<typeof vi.fn>) {
  const json = vi.fn();
  const provideSecretFromPhone = vi.fn(async (_context: unknown, _device: string, saveCustom?: (input: { value: string; phoneOperationId: string }) => Promise<unknown>) => {
    await saveCustom?.({ value: "fake-value", phoneOperationId: "op-1" });
    return { provided: true, resumed: true };
  });
  const route = createBotSecretCardRoutes({
    secretMessage: () => null as never,
    mayAnswer: () => true,
    getConfig: () => ({} as never),
    phoneSecretSubmissions: new Set<string>(),
    phoneSecretSubmissionKey: () => "slot",
    provideSecretFromPhone: provideSecretFromPhone as never,
    resumeSecretCard: vi.fn(),
    currentSecretState: () => ({ provided: true, resumed: true }),
    ...(saveCustomSecret ? { saveCustomSecret: saveCustomSecret as never } : {}),
  });
  const auth = { kind: "loopback", trust: "owner" };
  await route({
    path: "/api/bots/wren/secret-cards/tile/provide", method: "POST", json, auth,
    req: { headers: { "content-type": "application/json", ...companionIdentityHeaders("phone-1") } },
    readBody: async () => ({
      version: 1, threadId: "atelier", keyId: KEY_ID, deviceId: "phone-1", target, requestKey: "rk-1",
      encapsulatedKey: "e".repeat(87), ciphertext: "c".repeat(40),
    }),
  } as never);
  return { status: json.mock.calls[0]?.[1], provideSecretFromPhone, auth };
}

it("takes a secret the bot named from a paired phone, kept as the person who answers", async () => {
  const saveCustomSecret = vi.fn(async () => ({ status: 200, body: {} }));
  const { status, provideSecretFromPhone, auth } = await provideFromPhone("customSecret", saveCustomSecret);
  expect(status).toBe(200);
  expect(provideSecretFromPhone.mock.calls[0]?.[0]).toMatchObject({ botId: "wren", messageId: "tile", threadId: "atelier", target: "customSecret" });
  expect(provideSecretFromPhone.mock.calls[0]?.[1]).toBe("phone-1");
  expect(saveCustomSecret).toHaveBeenCalledWith(auth, "wren", "atelier", "tile", { value: "fake-value", phoneOperationId: "op-1" });
});

it.each(["vaultLogin", PRODUCT_KEY_TARGET, "somethingElse"])("still refuses a sealed value for a card with its own routes (%s)", async (target) => {
  const { status, provideSecretFromPhone } = await provideFromPhone(target);
  expect(status).toBe(400);
  expect(provideSecretFromPhone).not.toHaveBeenCalled();
});
