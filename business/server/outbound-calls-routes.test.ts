// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Copyright 2026 Pulsatrix Technologies inc. See business/LICENSE and business/ADDITIONAL-PERMISSION.md.
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { parseOutboundCall } from "../../shared/outbound-call.ts";
import { json, readBody } from "../../server/harness/http.ts";
import { OutboundCalls, type OutboundCallRecord } from "./outbound/outbound-calls.ts";
import { requiredScope, type RequestAuth } from "../../server/auth/request-auth.ts";
import { policyFor } from "../../server/tools/tool-policy.ts";
import { createOutboundCallRoutes } from "./outbound-calls-routes.ts";
import { setOrgApprovalPolicySource } from "../../server/rules/custom-rules-org.ts";
import { dispatchRoutes } from "../../server/routes/table.ts";

const cleanups: Array<() => unknown> = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0).reverse()) await cleanup(); });

async function serve(options: { principal?: string | null; gate?: { status: number; body: unknown } | null; stepUp?: { status: number; body: unknown } | null; via?: string; admin?: boolean; takeOver?: (principalId: string, callId: string) => Promise<{ ok: true } | { error: string; status: number; code: string }> } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "sagax-call-routes-"));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  const calls = new OutboundCalls(dir);
  calls.updateSettings({ enabled: true, callbackNumber: "+14385550199" });
  const answered: OutboundCallRecord[] = [];
  const audits: Array<Record<string, unknown>> = [];
  const routes = [createOutboundCallRoutes({
    calls,
    principal: () => options.principal === undefined ? "jean" : options.principal,
    ownerGate: () => options.gate ?? null,
    stepUp: () => options.stepUp ?? null,
    viaPrimary: () => options.via ?? null,
    isAdmin: () => options.admin === true,
    answered: (row) => { answered.push(row); },
    audit: (_auth, _action, detail) => { audits.push(detail); },
    ...(options.takeOver ? { takeOver: options.takeOver } : {}),
  })];
  const auth: RequestAuth = { kind: "loopback", scopes: ["admin", "client"] };
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    const handled = await dispatchRoutes(routes, { req, res, url, path: url.pathname, method: req.method ?? "GET", auth, json, readBody });
    if (!handled) json(res, 404, { from: "inline" });
  });
  cleanups.push(() => new Promise((done) => server.close(done)));
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const call = async (path: string, body?: unknown, method = "POST") => {
    const response = await fetch(base + path, { method, headers: { "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const text = await response.text();
    return { status: response.status, body: text ? JSON.parse(text) : null };
  };
  const request = parseOutboundCall({ to: "+1 514 555 0142", from: "+1 438 555 0100", purpose: "Rendez-vous", message: "Confirmé." });
  if (typeof request === "string") throw new Error(request);
  const opened = calls.open({ principalId: "jean", botId: "bot-a", threadId: "t-1", request });
  return { calls, call, answered, audits, id: opened.record.id };
}

describe("phone call routes", () => {
  it("lists the waiting call and lets its person answer once", async () => {
    const { call, answered, audits, id } = await serve();
    const listed = await call("/api/me/phone-calls");
    expect(listed.body.calls).toEqual([expect.objectContaining({ destination: "+1 514 555 0142", purpose: "Rendez-vous" })]);
    // Always, like Call, wants the number confirmed on the card (#2091)
    expect(await call(`/api/me/phone-calls/${id}/answer`, { decision: "always" })).toMatchObject({ status: 400, body: { code: "confirm_number" } });
    expect(await call(`/api/me/phone-calls/${id}/answer`, { decision: "call", confirmed: true, confirmedTo: "+1 514 555 0142" })).toEqual({ status: 200, body: { status: "approved" } });
    expect(answered.map((row) => row.status)).toEqual(["approved"]);
    expect(JSON.stringify(audits)).not.toContain("5145550142");
    expect(await call(`/api/me/phone-calls/${id}/answer`, { decision: "deny" })).toMatchObject({ status: 409 });
  });

  it("refuses someone else, a bot not asked, and a missing security key", async () => {
    const nobody = await serve({ principal: null });
    expect((await nobody.call("/api/me/phone-calls")).status).toBe(403);
    const gated = await serve({ gate: { status: 403, body: { error: "Only the person answers." } } });
    expect(await gated.call(`/api/me/phone-calls/${gated.id}/answer`, { decision: "call", confirmed: true, confirmedTo: "+1 514 555 0142" })).toMatchObject({ status: 403 });
    const keyed = await serve({ stepUp: { status: 401, body: { code: "step_up_required" } } });
    expect(await keyed.call(`/api/me/phone-calls/${keyed.id}/answer`, { decision: "call", confirmed: true, confirmedTo: "+1 514 555 0142" })).toMatchObject({ status: 401 });
    // declining never needs the key
    expect(await keyed.call(`/api/me/phone-calls/${keyed.id}/answer`, { decision: "deny" })).toMatchObject({ status: 200, body: { status: "denied" } });
    const other = await serve({ principal: "someone" });
    expect(await other.call(`/api/me/phone-calls/${other.id}/answer`, { decision: "call", confirmed: true, confirmedTo: "+1 514 555 0142" })).toMatchObject({ status: 404 });
  });

  it("a Primary Bot allows a call once or always on the person's behalf, or declines it (the maintainer 2026-11-06)", async () => {
    const once = await serve({ via: "Chef" });
    expect(await once.call(`/api/me/phone-calls/${once.id}/answer`, { decision: "call", confirmed: true, confirmedTo: "+1 514 555 0142" })).toEqual({ status: 200, body: { status: "approved" } });
    expect(once.calls.get(once.id)?.via).toBe("Chef");
    const always = await serve({ via: "Chef" });
    expect(await always.call(`/api/me/phone-calls/${always.id}/answer`, { decision: "always", confirmed: true, confirmedTo: "+1 514 555 0142" })).toEqual({ status: 200, body: { status: "approved" } });
    expect(always.calls.standingFor("jean", "+15145550142")).toBe(true);
    const no = await serve({ via: "Chef" });
    expect(await no.call(`/api/me/phone-calls/${no.id}/answer`, { decision: "deny" })).toMatchObject({ status: 200 });
    // the security key still steps up a Primary Bot's Call
    const keyed = await serve({ via: "Chef", stepUp: { status: 401, body: { code: "step_up_required" } } });
    expect(await keyed.call(`/api/me/phone-calls/${keyed.id}/answer`, { decision: "call", confirmed: true, confirmedTo: "+1 514 555 0142" })).toMatchObject({ status: 401 });
  });

  it("#4304: a call with no recording to fetch answers no_recording, never an empty 0:00 body", async () => {
    const { calls, call, id } = await serve();
    calls.recordResult(id, { outcome: "completed", durationSec: 16, endedAt: 1, transcriptHeld: false });
    expect(await call(`/api/me/phone-calls/${id}/recording`, undefined, "GET")).toMatchObject({ status: 404, body: { code: "no_recording" } });
  });

  it("refuses Always while the organization turned Toujours permettre off", async () => {
    setOrgApprovalPolicySource(() => ({ alwaysAllow: false }));
    cleanups.push(() => setOrgApprovalPolicySource(null));
    const { call, calls, id } = await serve({ via: "Chef" });
    expect(await call(`/api/me/phone-calls/${id}/answer`, { decision: "always", confirmed: true, confirmedTo: "+1 514 555 0142" })).toMatchObject({ status: 403, body: { code: "org_always_allow_off" } });
    expect(calls.standingFor("jean", "+15145550142")).toBe(false);
    expect(await call(`/api/me/phone-calls/${id}/answer`, { decision: "call", confirmed: true, confirmedTo: "+1 514 555 0142" })).toMatchObject({ status: 200 });
  });

  it("keeps call creation and confirmation personal and unavailable as agent tools", () => {
    for (const path of ["/api/me/phone-calls", "/api/me/phone-calls/call_0123456789abcdef/answer"]) {
      expect(requiredScope("POST", path)).toBe("client");
      expect(requiredScope("GET", path)).toBe("admin");
    }
    // 062d7c42e added hangup/recording routes and a broad prefix. Check the
    // resolved policy: the specific confirmation route must stay protected.
    const call = "/api/me/phone-calls/call_0123456789abcdef";
    for (const path of ["/api/me/phone-calls", `${call}/answer`]) {
      expect(policyFor("POST", path)).toMatchObject({ matched: true, tier: "admin", defaultEnabled: false });
    }
    expect(policyFor("POST", `${call}/hangup`)).toMatchObject({ matched: true, tier: "write", defaultEnabled: true });
    expect(policyFor("POST", `${call}/takeover`)).toMatchObject({ matched: true, tier: "write", defaultEnabled: true });
    expect(policyFor("GET", `${call}/recording`)).toMatchObject({ matched: true, tier: "read", defaultEnabled: true });
    expect(policyFor("GET", "/api/org/phone-calls")).toMatchObject({ matched: true, tier: "admin", defaultEnabled: false });
  });

  it("live call card lot 4: Take over reaches only the signed-in person's own call; the owner gate and a refusal answer as they are", async () => {
    const asked: Array<[string, string]> = [];
    const takeOver = async (principalId: string, callId: string) => {
      asked.push([principalId, callId]);
      return principalId === "jean" ? { ok: true as const } : { error: "No such call", status: 404, code: "unknown_call" };
    };
    const own = await serve({ takeOver });
    expect(await own.call(`/api/me/phone-calls/${own.id}/takeover`, {})).toMatchObject({ status: 200, body: { ok: true } });
    expect(own.audits.at(-1)).toEqual({ callId: own.id });
    expect(await own.call(`/api/me/phone-calls/${own.id}/takeover`, undefined, "GET")).toMatchObject({ status: 405 });
    const other = await serve({ principal: "alex", takeOver });
    expect(await other.call(`/api/me/phone-calls/${other.id}/takeover`, {})).toMatchObject({ status: 404, body: { code: "unknown_call" } });
    expect(asked.map(([who]) => who)).toEqual(["jean", "alex"]);
    const gated = await serve({ gate: { status: 403, body: { code: "owner_only" } }, takeOver });
    expect(await gated.call(`/api/me/phone-calls/${gated.id}/takeover`, {})).toMatchObject({ status: 403 });
    expect(asked).toHaveLength(2);
  });

  it("needs the number confirmed on the card before Call", async () => {
    const { call, id } = await serve();
    expect(await call(`/api/me/phone-calls/${id}/answer`, { decision: "call" })).toMatchObject({ status: 400, body: { code: "confirm_number" } });
    expect(await call(`/api/me/phone-calls/${id}/answer`, { decision: "call", confirmedTo: "+1 514 555 0000" })).toMatchObject({ status: 400 });
  });

  it("an admin turns calls on, sets the callback number and the do-not-call list; nobody else", async () => {
    const member = await serve();
    expect(await member.call("/api/org/phone-calls", undefined, "GET")).toMatchObject({ status: 403 });
    expect(await member.call("/api/org/phone-calls", { enabled: true }, "PUT")).toMatchObject({ status: 403 });
    const admin = await serve({ admin: true });
    expect(await admin.call("/api/org/phone-calls", { enabled: false, addDoNotCall: "514 555 0177" }, "PUT")).toMatchObject({ status: 200, body: { settings: { enabled: false, callbackNumber: "+14385550199", doNotCall: ["+15145550177"] } } });
    expect(await admin.call("/api/org/phone-calls", { callbackNumber: "bad" }, "PUT")).toMatchObject({ status: 400 });
    expect(await admin.call("/api/org/phone-calls", undefined, "GET")).toMatchObject({ status: 200, body: { settings: { enabled: false } } });
  });
});
