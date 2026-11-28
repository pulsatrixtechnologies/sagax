import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { unmatchedPayloadField, WebhookManager, type WebhookManagerOptions } from "./webhooks.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function harness() {
  const dir = mkdtempSync(join(tmpdir(), "sagax-webhook-filter-"));
  dirs.push(dir);
  const queued: Array<Record<string, unknown>> = [];
  let run = 0;
  const options: WebhookManagerOptions = {
    file: join(dir, "webhooks.json"),
    botState: () => "ready",
    enqueue: (input) => {
      queued.push(input);
      return { id: `run-${++run}` };
    },
  };
  return { manager: new WebhookManager(options), options, queued };
}

describe("webhook payload filter (#5643)", () => {
  it("matches dotted fields case-insensitively, searches lists, and names the first field that misses", () => {
    const payload = { action: "Opened", pull_request: { base: { ref: "main" }, draft: false, number: 7 }, labels: [{ name: "bug" }, { name: "ui" }], tags: ["a", "b"] };
    expect(unmatchedPayloadField(undefined, payload)).toBeNull();
    expect(unmatchedPayloadField({ action: "opened", "pull_request.base.ref": "MAIN" }, payload)).toBeNull();
    expect(unmatchedPayloadField({ "pull_request.draft": "false", "pull_request.number": "7" }, payload)).toBeNull();
    expect(unmatchedPayloadField({ "labels.name": "ui", tags: "b", "labels.0.name": "bug" }, payload)).toBeNull();
    expect(unmatchedPayloadField({ action: "opened", "labels.1.name": "bug" }, payload)).toBe("labels.1.name");
    expect(unmatchedPayloadField({ "pull_request.base": "main" }, payload)).toBe("pull_request.base");
    expect(unmatchedPayloadField({ missing: "x" }, payload)).toBe("missing");
    expect(unmatchedPayloadField({ action: "opened" }, "action=opened")).toBe("action");
  });

  it("records a call that does not match as ignored and starts no run; a matching call runs", () => {
    const h = harness();
    const { webhook, secret } = h.manager.create({ name: "Doorbell", prompt: "Answer it", botId: "maus-1", payloadFilter: { " status ": " ring ", "visitor.known": "" } });
    expect(webhook.payloadFilter).toEqual({ status: "ring" });

    expect(h.manager.receive(webhook.endpointId, secret, { payload: { status: "idle" }, deliveryId: "d-1" })).toMatchObject({ ignored: true });
    expect(h.queued).toHaveLength(0);
    expect(h.manager.listAttempts().find((attempt) => attempt.outcome === "ignored")).toMatchObject({
      outcome: "ignored",
      reason: "Field “status” does not match the payload filter",
    });

    expect(h.manager.receive(webhook.endpointId, secret, { payload: { status: "RING" }, deliveryId: "d-2" })).toMatchObject({ duplicate: false });
    expect(h.queued).toHaveLength(1);
  });

  it("keeps the filter across a restart and an unrelated edit, removes it with null or {}", () => {
    const h = harness();
    const { webhook, secret } = h.manager.create({ name: "Doorbell", prompt: "Answer it", botId: "maus-1", payloadFilter: { status: "ring" } });
    const reloaded = new WebhookManager(h.options);
    expect(reloaded.list()[0]!.payloadFilter).toEqual({ status: "ring" });
    expect(reloaded.update(webhook.id, { name: "Front door" })!.payloadFilter).toEqual({ status: "ring" });

    expect(reloaded.update(webhook.id, { payloadFilter: {} })!.payloadFilter).toBeUndefined();
    expect(reloaded.receive(webhook.endpointId, secret, { payload: { status: "idle" }, deliveryId: "d-3" })).not.toMatchObject({ ignored: true });
    expect(reloaded.update(webhook.id, { payloadFilter: { status: "ring" } })!.payloadFilter).toEqual({ status: "ring" });
    expect(reloaded.update(webhook.id, { payloadFilter: null })!.payloadFilter).toBeUndefined();
  });

  it("refuses more than 10 fields", () => {
    const h = harness();
    const payloadFilter = Object.fromEntries(Array.from({ length: 11 }, (_, index) => [`f${index}`, "x"]));
    expect(() => h.manager.create({ name: "Too many", prompt: "x", botId: "maus-1", payloadFilter })).toThrow();
  });
});

describe("webhook sameConversation (#5601)", () => {
  it("stores the option, passes it on enqueue, and clears it when turned off", () => {
    const h = harness();
    const { webhook, secret } = h.manager.create({ name: "Leads", prompt: "Handle it", botId: "maus-1", sameConversation: true });
    expect(webhook.sameConversation).toBe(true);
    expect(h.manager.receive(webhook.endpointId, secret, { payload: { ok: true }, deliveryId: "d-1" })).toMatchObject({ duplicate: false });
    expect(h.queued.at(-1)).toMatchObject({ webhookId: webhook.id, sameConversation: true });
    expect(h.manager.update(webhook.id, { name: "Renamed" })?.sameConversation).toBe(true);
    expect(new WebhookManager(h.options).list().find((candidate) => candidate.id === webhook.id)?.sameConversation).toBe(true);
    expect(h.manager.update(webhook.id, { sameConversation: false })).not.toHaveProperty("sameConversation");
    expect(h.manager.receive(webhook.endpointId, secret, { payload: { ok: true }, deliveryId: "d-2" })).toMatchObject({ duplicate: false });
    expect(h.queued.at(-1)?.sameConversation).toBeUndefined();
  });
});
