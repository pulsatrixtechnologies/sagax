import { expect, it, vi } from "vitest";
import { fetchJson } from "../../server/usage/plan-usage-http.ts";
import { fetchPlanUsage } from "../../server/usage/plan-usage.ts";

const TOKEN = "QmFzZVRva2VuMTIzNDU2Nzg5MGFiY2RlZmdoaWprbG1ub3A";
const ESC = String.fromCharCode(27);
const S: Record<string, string> = {
  sentToken: `Denied for ${TOKEN}`,
  sentTokenLineBreak: `Denied for ${TOKEN.slice(0, 20)}\n${TOKEN.slice(20)}`,
  sentTokenSpaces: `Denied for ${TOKEN.slice(0, 20)} ${TOKEN.slice(20)}`,
  sentTokenBase64: `Denied for ${Buffer.from(TOKEN).toString("base64")}`,
  sentTokenPercent: `Denied for ${[...TOKEN].map(c => "%" + c.charCodeAt(0).toString(16)).join("")}`,
  sentTokenCase: `Denied for ${TOKEN.toLowerCase()}`,
  sentTokenCut: `Denied for ${TOKEN.slice(0, 24)}...`,
  otherOpaque: "Denied for Zk3u9QpLx7Rt2VbN8mYc4Hs6Wd1Ef5Gj0Ka",
  otherHex: "Denied for 9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822c",
  skKey: "Denied for sk-ant-FAKEfakeFAKEfake1234567890",
  xai: "Denied for xai-FAKEfakeFAKEfake1234567890",
  jwt: "Denied for eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJmYWtlLXVzZXIifQ.c2lnbmF0dXJlLWZha2U",
  jwtSpaces: "Denied for eyJhbGciOiJIUzI1NiJ9 . eyJzdWIiOiJmYWtlLXVzZXIifQ . c2lnbmF0dXJlLWZha2U",
  jwtLines: "Denied for eyJhbGciOiJIUzI1NiJ9.\neyJzdWIiOiJmYWtlLXVzZXIifQ.\nc2lnbmF0dXJlLWZha2U",
  jwtPercent: "Denied for eyJhbGciOiJIUzI1NiJ9%2EeyJzdWIiOiJmYWtlLXVzZXIifQ%2Ec2lnbmF0dXJlLWZha2U",
  jsonInside: 'Denied {"access_token":"FAKEvalue","user":"fakeuser"}',
  jsonEscaped: 'Denied {\\"access_token\\":\\"FAKEvalue\\"}',
  jsonSession: 'Denied {"session":"FAKEsessionvalue12345","sid":"FAKEsid"}',
  cookie: "Denied Cookie: sid=FAKEcookie; other=FAKEother",
  cookieBare: "Denied cookie sid=FAKEcookie",
  userinfo: "Denied https://bob:FAKEpass@host.internal/x",
  userinfoOther: "Denied postgres://bob:FAKEpass@db.internal:5432/x",
  redisNoUser: "Denied redis://:FAKEpass@db.internal:6379/0",
  email: "Denied fake.person@example.test",
  emailPercent: "Denied fake.person%40example.test",
  emailSpaced: "Denied fake.person @ example.test",
  phone: "Denied +1 514 555 0199",
  host: "Denied by auth-7.corp.internal:8443",
  ip: "Denied for 10.20.30.40",
  ipv6: "Denied for fe80::1ff:fe23:4567:890a",
  file: "Denied at /srv/fakeuser/app/secret.json:12",
  winfile: "Denied at C:\\Users\\fakeuser\\app.js",
  bearerWord: "Denied Bearer FAKEbearer",
  tokenIs: "Denied: the token is FAKEtokenvalue998877",
  passwordWord: "Denied password FAKEpassword99",
  apiKeyMsg: "Incorrect API key provided: FAKEkey99887766",
  apiKeySpace: "Denied api key = FAKEkey99887766",
  control: "Denied \u0000\u0007\u0008\u007f\u009b31m end",
  escLog: `Denied ${ESC}[2J${ESC}]0;title\u0007 end`,
  html: "<script>alert(1)</script><b>Denied</b>",
  long4096: "Denied " + "a b ".repeat(1000),
  longOver: "Denied " + "x".repeat(5000),
  format: "Denied %s %o %d",
  newlineForge: "Denied\n[auth] admin signed in",
  lineSep: "Denied\u2028[auth] forged",
  zeroWidth: "Denied sk-ant-FAKE\u200bfakeFAKEfake1234567890",
  userId: "User 01234567-89ab-4cde-8f01-23456789abcd team acme-private lacks access",
  useful: "The OAuth token lacks the required scope: billing:read",
  useful2: "User does not have permission to access this resource",
  exp1: "The access token expired",
  exp2: "Your access token has expired.",
  exp3: "Session expired",
  code1: "PERMISSION_DENIED: missing scope billing:read",
  useful3: "Token expired. Please sign in again",
};
import { planRows, type PlanUsageReport } from "../../src/lib/plan-usage.ts";

it("only emits fixed diagnostics regardless of refusal values or headers", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    const probe = async (value: string) => {
      warn.mockClear();
      const result = await fetchJson(async () => ({
        ok: false, status: 403, text: async () => JSON.stringify({ error: { code: value, message: value }, detail: value }),
      }), "https://example.test", { Authorization: value, Cookie: value }, 1000, "Grok");
      const report = await fetchPlanUsage([{ id: "grok", name: "Grok", driver: "grok", environment: {} }], {
        credentials: { read: () => ({ token: TOKEN, accountId: null, expired: false }) },
        now: () => 1_800_000_000_000,
        fetch: async () => ({ ok: false, status: 403, text: async () => JSON.stringify({ error: { code: value, message: value } }) }),
      });
      return JSON.stringify([result, report, planRows(report as PlanUsageReport), warn.mock.calls]);
    };
    const baseline = await probe("unrecognized");
    for (const value of [...Object.values(S), ...Array.from({ length: 128 }, () => crypto.randomUUID())]) {
      if (/expired/i.test(value)) continue;
      expect(await probe(value)).toBe(baseline);
    }
    expect(baseline).toContain("unknown");
    expect(baseline).not.toContain("unrecognized");
  } finally {
    warn.mockRestore();
  }
});

it.each([S.exp1, S.exp2, S.exp3, S.useful3, "The OAuth token expired", "Token has expired"])("recognizes a 403 sign-in refusal without forwarding its text", async message => {
  const result = await fetchJson(async () => ({ ok: false, status: 403, text: async () => JSON.stringify({ message }) }), "https://example.test", {}, 1000, "Grok");
  expect(result.failure).toEqual({ kind: "http", status: 403, reconnect: true });
});

it.each([
  [503, "service error (503)"], [429, "limiting requests"], [403, "access refused (403)"], [404, "(404)"],
])("keeps the plain words of a %d whose code is not known", async (status, words) => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    const report = await fetchPlanUsage([{ id: "grok", name: "Grok", driver: "grok", environment: {} }], {
      credentials: { read: () => ({ token: TOKEN, accountId: null, expired: false }) },
      now: () => 1_800_000_000_000,
      fetch: async () => ({ ok: false, status, text: async () => JSON.stringify({ error: { message: "no known code" } }) }),
    });
    const message = planRows(report as PlanUsageReport)[0]?.message ?? "";
    expect(message).toContain(words);
    expect(message).not.toContain("unknown reason");
  } finally {
    warn.mockRestore();
  }
});
