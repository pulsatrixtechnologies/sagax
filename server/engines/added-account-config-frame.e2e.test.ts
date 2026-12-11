// M-20261207-051 on the real organization server: a person adds a Claude
// account in Settings > Account > Connected accounts > Claude and nothing shows. The account is
// created, but the app draws a person's accounts from the organization's list
// in its settings (`allowedEngines`, which names their own added accounts for
// them alone), read when the app opened. The add must tell the person's open
// app, through their own event stream, that this list now names the account;
// another person's stream never names it.
import { request } from "node:http";
import { describe, expect, it } from "vitest";
import { startOrgServer, type Auth, type OrgServer } from "../testing/org-server-harness.ts";
import type { FakeOidcUser } from "../testing/fake-oidc-provider.ts";

const person = (id: string, role = "employee"): FakeOidcUser => ({ sub: `01JADDEDFRAME${id.padEnd(13, "0")}`, email: `${id}@example.test`, preferred_username: id, name: id, role });
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type Stream = { frames: () => Array<Record<string, unknown>>; close: () => void };

/** The person's own event stream, as their app opens it. */
async function openStream(org: OrgServer, auth: Auth): Promise<Stream> {
  const { body } = await org.api("POST", "/api/auth/stream-ticket", auth);
  expect(body.ticket).toMatch(/^sgx_tick_/);
  return new Promise((resolve, reject) => {
    let received = "";
    const req = request(`${org.base}/api/events?ticket=${encodeURIComponent(body.ticket)}`, { headers: { accept: "text/event-stream" } }, (res) => {
      expect(res.statusCode).toBe(200);
      res.setEncoding("utf8");
      res.on("data", (chunk: string) => { received += chunk; });
      resolve({
        frames: () => received.split("\n").filter((line) => line.startsWith("data: ")).flatMap((line) => {
          try { return [JSON.parse(line.slice(6)) as Record<string, unknown>]; } catch { return []; }
        }),
        close: () => req.destroy(),
      });
    });
    req.on("error", reject);
    req.end();
  });
}

const configFrames = (stream: Stream) => stream.frames().filter((frame) => frame.kind === "config");

describe.skipIf(process.platform === "win32")("an added account reaches the person's open app (M-20261207-051)", () => {
  it("the Claude account a person adds is named in their settings at once, on their stream only", async () => {
    const alexUser = person("alex"), samUser = person("sam"), adaUser = person("ada", "admin");
    const org = await startOrgServer({ user: alexUser, prefix: "sagax-added-frame-", instances: { claude: { driver: "claudeAgent" } } });
    const streams: Stream[] = [];
    try {
      const alex = await org.signIn(alexUser), sam = await org.signIn(samUser);
      await org.signIn(adaUser);
      // the organization keeps a list of providers, Claude on it
      const saved = await fetch(`${org.base}/api/org/admin/settings`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${org.idp.consoleAssertion({ sub: adaUser.sub, aud: org.base, role: "admin", teams: [] })}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({ allowedEngines: ["grok", "claude"] }),
      });
      expect(saved.status, await saved.clone().text()).toBeLessThan(300);

      // what the app read when it opened: no account of theirs in the list yet
      expect((await org.api("GET", "/api/config", alex)).body.allowedEngines).toEqual(["grok", "claude"]);
      const alexStream = await openStream(org, alex), samStream = await openStream(org, sam);
      streams.push(alexStream, samStream);
      await sleep(300);

      const added = await org.api("POST", "/api/instances/claude-accounts", alex, { displayName: "Alex work" });
      expect(added.status, JSON.stringify(added.body)).toBe(201);
      const id = added.body.instanceId as string;
      // the server already counts it in the person's list...
      expect((await org.api("GET", "/api/config", alex)).body.allowedEngines).toEqual(["grok", "claude", id]);

      // ...and their open app hears of it, without reopening
      const deadline = Date.now() + 5_000;
      while (!configFrames(alexStream).some((frame) => (frame.allowedEngines as string[] | undefined)?.includes(id)) && Date.now() < deadline) await sleep(100);
      expect(configFrames(alexStream).map((frame) => frame.allowedEngines), "a config frame naming the new account").toContainEqual(["grok", "claude", id]);
      // the rest of what the page reads already names it: a sign-in account of theirs to sign in to
      const listed = ((await org.api("GET", "/api/instances", alex)).body.instances as Array<{ instanceId: string; access?: string }>).find((entry) => entry.instanceId === id);
      expect(listed?.access).toBe("subscription");
      const engine = ((await org.api("GET", "/api/me/engines", alex)).body.engines as Array<{ instanceId: string; subscription: unknown }>).find((entry) => entry.instanceId === id);
      expect(engine?.subscription).toEqual({ supported: true, signedIn: false });
      // another person's app never hears of it
      expect(JSON.stringify(samStream.frames())).not.toContain(id);
      expect(configFrames(samStream).every((frame) => !(frame.allowedEngines as string[] | undefined)?.includes(id))).toBe(true);
    } finally {
      for (const stream of streams) stream.close();
      await org.close();
    }
  }, 120_000);
});
