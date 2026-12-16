import { expect, it, vi } from "vitest";
import { createBotSecretCardRoutes } from "./bot-secret-cards.ts";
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
