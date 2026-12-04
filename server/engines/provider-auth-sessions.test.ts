import { describe, expect, it, vi } from "vitest";
import { ProviderAuthSessions } from "./provider-auth-sessions.ts";
import type { ProviderAuthenticationStart } from "../contracts.ts";

function fixture() {
  const auth: ProviderAuthenticationStart = {
    phase: "waiting", flowId: "random-flow", authorizationUrl: "https://auth.openai.com/codex/device",
    userCode: "ABCD-12345", expiresAt: new Date(Date.now() + 60_000).toISOString(),
  };
  const instance = {
    instanceId: "codex", startAuthentication: vi.fn(async () => auth),
    getAuthentication: vi.fn(async () => auth),
    cancelAuthentication: vi.fn(async () => {}),
    completeAuthentication: vi.fn(async () => {}),
    signOut: vi.fn(async () => {}),
  };
  return { sessions: new ProviderAuthSessions(), instance, auth };
}

describe("provider login ownership", () => {
  it("says when a sign-in finished, whichever way it finished, and not while it waits (#3315)", async () => {
    const heard: string[] = [];
    const { instance, auth } = fixture();
    const sessions = new ProviderAuthSessions({ signedIn: (instanceId) => heard.push(instanceId) });
    await sessions.start(instance, "owner");
    await sessions.status("codex", "owner", "random-flow");
    expect(heard, "still waiting").toEqual([]);
    instance.getAuthentication.mockResolvedValueOnce({ ...auth, phase: "succeeded" });
    await sessions.status("codex", "owner", "random-flow");
    expect(heard).toEqual(["codex"]);
    await sessions.start(instance, "owner");
    await sessions.complete("codex", "owner", "random-flow", "https://localhost/callback?code=1");
    expect(heard).toEqual(["codex", "codex"]);
    instance.startAuthentication.mockResolvedValueOnce({ ...auth, phase: "succeeded" });
    await sessions.start(instance, "owner");
    expect(heard).toEqual(["codex", "codex", "codex"]);
  });
  it("forgets only the replaced provider's login reservation", async () => {
    const { sessions, instance } = fixture();
    const sibling = { ...instance, instanceId: "other" };
    await sessions.start(instance, "owner");
    await sessions.start(sibling, "owner");
    sessions.clearInstance("codex");
    await expect(sessions.status("codex", "owner", "random-flow")).rejects.toMatchObject({ status: 404 });
    await expect(sessions.status("other", "owner", "random-flow")).resolves.toMatchObject({ phase: "waiting" });
    await expect(sessions.start(instance, "another owner")).resolves.toMatchObject({ phase: "waiting" });
  });
  it("does not disclose, complete, or cancel another admin's device flow", async () => {
    const { sessions, instance } = fixture();
    await sessions.start(instance, "owner");
    await expect(sessions.start(instance, "other")).rejects.toMatchObject({ status: 409 });
    await expect(sessions.status("codex", "other", "random-flow")).rejects.toMatchObject({ status: 404 });
    await expect(sessions.complete("codex", "other", "random-flow", "callback")).rejects.toMatchObject({ status: 404 });
    await expect(sessions.cancel("codex", "other", "random-flow")).rejects.toMatchObject({ status: 404 });
    expect(instance.getAuthentication).not.toHaveBeenCalled();
    expect(instance.cancelAuthentication).not.toHaveBeenCalled();
    expect(instance.completeAuthentication).not.toHaveBeenCalled();
  });

  it("requires an exact flow id even for the initiating admin", async () => {
    const { sessions, instance, auth } = fixture();
    await sessions.start(instance, "owner");
    await expect(sessions.status("codex", "owner", "stale")).rejects.toMatchObject({ status: 404 });
    await expect(sessions.cancel("codex", "owner", "")).rejects.toMatchObject({ status: 404 });
    expect(await sessions.status("codex", "owner", "random-flow")).toEqual(auth);
    await sessions.cancel("codex", "owner", "random-flow");
    expect(instance.cancelAuthentication).toHaveBeenCalledOnce();
  });

  it("reserves ownership before the asynchronous CLI start", async () => {
    const { sessions, instance, auth } = fixture();
    let ready!: (value: ProviderAuthenticationStart) => void;
    instance.startAuthentication.mockImplementation(() => new Promise((resolve) => { ready = resolve; }));
    const first = sessions.start(instance, "owner");
    await expect(sessions.start(instance, "owner")).rejects.toMatchObject({ status: 409 });
    await expect(sessions.start(instance, "other")).rejects.toMatchObject({ status: 409 });
    ready(auth);
    await first;
    expect(instance.startAuthentication).toHaveBeenCalledOnce();
  });

  it("cancels pending startup when its admin is revoked", async () => {
    const { sessions, instance, auth } = fixture();
    let ready!: (value: ProviderAuthenticationStart) => void;
    instance.startAuthentication.mockImplementation(() => new Promise((resolve) => { ready = resolve; }));
    const starting = sessions.start(instance, "owner");
    sessions.revokeOwner("owner");
    ready(auth);
    await expect(starting).rejects.toMatchObject({ status: 409 });
    expect(instance.cancelAuthentication).toHaveBeenCalledOnce();
  });

  it("revokes only the target owner's flow", async () => {
    const { sessions, instance } = fixture();
    await sessions.start(instance, "owner");
    sessions.revokeOwner("other");
    expect(instance.cancelAuthentication).not.toHaveBeenCalled();
    sessions.revokeOwner("owner");
    await expect(sessions.status("codex", "owner", "random-flow")).rejects.toMatchObject({ status: 404 });
    await vi.waitFor(() => expect(instance.cancelAuthentication).toHaveBeenCalledOnce());
  });

  it("preserves the browser-callback provider flow for its owner", async () => {
    const { sessions, instance } = fixture();
    await sessions.start(instance, "owner");
    await sessions.complete("codex", "owner", "random-flow", "callback");
    expect(instance.completeAuthentication).toHaveBeenCalledWith("random-flow", "callback");
    // The outcome stays readable by its owner right after the code is sent
    // (the sign-in card asks for it), and nobody else waits for the slot.
    await expect(sessions.status("codex", "owner", "random-flow")).resolves.toMatchObject({ flowId: "random-flow" });
    await expect(sessions.status("codex", "other", "random-flow")).rejects.toMatchObject({ status: 404 });
    await expect(sessions.start(instance, "other")).resolves.toMatchObject({ phase: "waiting" });
  });

  it("keeps the original flow recoverable when same-owner resume fails", async () => {
    const { sessions, instance, auth } = fixture();
    await sessions.start(instance, "owner");
    instance.startAuthentication.mockRejectedValueOnce(new Error("temporary failure"));
    await expect(sessions.start(instance, "owner")).rejects.toThrow("temporary failure");
    expect(await sessions.status("codex", "owner", "random-flow")).toEqual(auth);
    await sessions.cancel("codex", "owner", "random-flow");
    expect(instance.cancelAuthentication).toHaveBeenCalledOnce();
  });

  it("releases another admin immediately after confirmed cancellation", async () => {
    const { sessions, instance } = fixture();
    await sessions.start(instance, "owner");
    await sessions.cancel("codex", "owner", "random-flow");
    await expect(sessions.start(instance, "other")).resolves.toMatchObject({ phase: "waiting" });
  });

  it("releases another admin after a terminal status is observed", async () => {
    const { sessions, instance } = fixture();
    await sessions.start(instance, "owner");
    instance.getAuthentication.mockResolvedValue({ phase: "succeeded", flowId: "random-flow", authorizationUrl: null, expiresAt: null });
    await sessions.status("codex", "owner", "random-flow");
    await expect(sessions.start(instance, "other")).resolves.toMatchObject({ phase: "waiting" });
  });
});

describe("obsolete provider sign-in results", () => {
  it.each(["cancel", "signOut"] as const)("does not announce success after a late poll returns past %s", async (action) => {
    const heard: string[] = [];
    const { instance, auth } = fixture();
    const sessions = new ProviderAuthSessions({ signedIn: (instanceId) => heard.push(instanceId) });
    await sessions.start(instance, "owner");
    let finish!: (value: typeof auth) => void;
    instance.getAuthentication.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    const poll = sessions.status("codex", "owner", "random-flow");
    if (action === "cancel") await sessions.cancel("codex", "owner", "random-flow");
    else await sessions.signOut(instance, "owner");
    finish({ ...auth, phase: "succeeded" });
    await expect(poll).rejects.toMatchObject({ status: 404 });
    expect(heard).toEqual([]);
  });

  it.each(["owner", "instance", "fleet"] as const)("does not announce a callback completion after revoking the %s", async (what) => {
    const heard: string[] = [];
    const { instance } = fixture();
    const sessions = new ProviderAuthSessions({ signedIn: (instanceId) => heard.push(instanceId) });
    await sessions.start(instance, "owner");
    let finish!: () => void;
    instance.completeAuthentication.mockImplementation(() => new Promise<undefined>((resolve) => { finish = () => resolve(undefined); }));
    const completing = sessions.complete("codex", "owner", "random-flow", "https://localhost/callback?code=x");
    if (what === "owner") sessions.revokeOwner("owner");
    else if (what === "instance") sessions.clearInstance("codex");
    else sessions.clear();
    finish();
    await expect(completing).rejects.toMatchObject({ status: 404 });
    expect(heard).toEqual([]);
  });

  it("releases failed startup and does not retain already-signed-in flows", async () => {
    const { sessions, instance } = fixture();
    instance.startAuthentication.mockRejectedValueOnce(new Error("missing CLI"));
    await expect(sessions.start(instance, "owner")).rejects.toThrow("missing CLI");
    instance.startAuthentication.mockResolvedValue({ phase: "succeeded", flowId: null, authorizationUrl: null, expiresAt: null });
    await sessions.start(instance, "other");
    await sessions.start(instance, "owner");
  });

  it("rejects stale polling after fleet disposal", async () => {
    const { sessions, instance } = fixture();
    await sessions.start(instance, "owner");
    sessions.clear();
    await expect(sessions.status("codex", "owner", "random-flow")).rejects.toMatchObject({ status: 404 });
  });
});

describe("provider sign-out", () => {
  it("never pulls away a sign-in another admin is completing", async () => {
    const { sessions, instance } = fixture();
    await sessions.start(instance, "owner");
    await expect(sessions.signOut(instance, "other")).rejects.toMatchObject({ status: 409 });
    expect(instance.signOut).not.toHaveBeenCalled();
    // The admin who started the flow may abandon it and sign out.
    await sessions.signOut(instance, "owner");
    expect(instance.cancelAuthentication).toHaveBeenCalledOnce();
    expect(instance.signOut).toHaveBeenCalledOnce();
    await expect(sessions.status("codex", "owner", "random-flow")).rejects.toMatchObject({ status: 404 });
  });

  it("holds new sign-ins until the credential is removed", async () => {
    const { sessions, instance } = fixture();
    let done!: () => void;
    instance.signOut.mockImplementation(() => new Promise<void>((resolve) => { done = resolve; }));
    const signingOut = sessions.signOut(instance, "owner");
    await expect(sessions.start(instance, "other")).rejects.toMatchObject({ status: 409 });
    await expect(sessions.signOut(instance, "other")).rejects.toMatchObject({ status: 409 });
    done();
    await signingOut;
    await expect(sessions.start(instance, "other")).resolves.toMatchObject({ phase: "waiting" });
  });

  it("releases the slot when the provider's sign-out fails and needs provider support", async () => {
    const { sessions, instance } = fixture();
    instance.signOut.mockRejectedValueOnce(new Error("Codex could not remove the sign-in on this server."));
    await expect(sessions.signOut(instance, "owner")).rejects.toThrow("could not remove");
    await expect(sessions.start(instance, "owner")).resolves.toMatchObject({ phase: "waiting" });
    const { signOut: _unsupported, ...plain } = instance;
    await expect(sessions.signOut(plain, "owner")).rejects.toMatchObject({ status: 404 });
  });
});
