// An organization server with one person, Ada, her bot at Full access and her phone line, as the organization's phone
// service posts to it: for the tests of what a text or a call may ask. Invented numbers and people.
import { createHash, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { expect } from "vitest";

import { startOrgServer } from "./org-server-harness.ts";

const FAKE_CLAUDE = fileURLToPath(new URL("./fake-claude-cli.ts", import.meta.url));
const ADA = { sub: "01J9S6ADA00000000000000A1", name: "Ada", preferred_username: "ada", role: "admin", teams: [] } as const;
const engine = (environment: Record<string, string>) =>
  ({ driver: "claudeAgent", access: "api", config: { cli: FAKE_CLAUDE, requireApiKey: true }, environment: { FAKE_CLAUDE_VERSION: "2.1.290", ...environment } });

/** Ada's organization server, with one bot of hers at Full access on an engine played as `environment` says. `others`:
 * engines for bots a test makes itself. `env`: what the server is started with beside. `more.engines`: engines of any
 * other kind, as the server's configuration names them; `more.startMs`: how long the start may take with them. */
export async function adasLine(environment: Record<string, string>, others: Record<string, Record<string, string>> = {}, env: Record<string, string> = {}, more: { engines?: Record<string, unknown>; startMs?: number } = {}) {
  const s = await startOrgServer({
    user: ADA as never, directory: [ADA] as never, env: { SAGAX_ANTHROPIC_API_KEY: "sk-ant-test-org-key-000000", SAGAX_ORG_NAME: "Acme", SAGAX_TEST_SEAMS: "1", ...env },
    instances: { claude: engine(environment), ...Object.fromEntries(Object.entries(others).map(([id, played]) => [id, engine(played)])), ...more.engines },
    ...(more.startMs ? { startMs: more.startMs } : {}),
  });
  try {
    const ada = await s.signIn(ADA as never);
    await expect.poll(async () => ((await s.api("GET", "/api/org/directory", ada)).body.people ?? []).length, { timeout: 30_000 }).toBe(1);
    const bot = (await s.api("POST", "/api/bots", ada, { name: "Nimbus" })).body.bot.id as string;
    expect((await s.api("PATCH", `/api/bots/${bot}`, ada, { modelSelection: { instanceId: "claude", model: "fake-model" } })).status).toBe(200);
    const full = await s.api("PATCH", `/api/bots/${bot}`, ada, { approvalMode: "full", confirmFullAccess: true });
    expect(full.status, JSON.stringify(full.body)).toBe(200);
    /** One event of Ada's line, as the organization's phone service signs it. */
    const phone = async (event: "sms" | "call_request", text: string, extra: Record<string, unknown>) => {
      const raw = JSON.stringify({
        contract: "perspicax-voice/1", event, eventId: `${event}:SM${randomUUID().replaceAll("-", "")}`, receivedAt: new Date().toISOString(),
        line: { id: "line_1", number: "+15145550199" }, from: "+15145550101", authenticated: true, person: { id: ADA.sub, name: "Ada" },
        content: { trust: "caller", text }, botId: bot, directives: { thirdPartyCall: "card", clientPhoneSource: "provided" }, ...extra,
      });
      const bearer = s.idp.consoleAssertion({ sub: ADA.sub, aud: s.base, claims: (claims) => ({ ...claims, act: { sub: "perspicax-voice" }, body_sha256: createHash("sha256").update(raw).digest("hex") }) });
      const response = await fetch(`${s.base}/api/org/telephony/inbound`, { method: "POST", headers: { authorization: `Bearer ${bearer}`, "content-type": "application/json" }, body: raw });
      return { status: response.status, body: await response.json().catch(() => null) as any };
    };
    const app = (text: string) => s.api("POST", `/api/bots/${bot}/messages`, ada, { text, typed: true });
    /** One call of the organization's console, as its administrator: `path` under /api/org/admin/. */
    const console = async (method: string, path: string, body?: unknown) => {
      const bearer = s.idp.consoleAssertion({ sub: ADA.sub, aud: s.base, role: "admin", teams: [] });
      const response = await fetch(`${s.base}/api/org/admin/${path}`, { method, headers: { authorization: `Bearer ${bearer}`, "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      return { status: response.status, body: await response.json().catch(() => null) as any };
    };
    return { s, ada, bot, phone, app, console };
  } catch (error) {
    await s.close();
    throw error;
  }
}
