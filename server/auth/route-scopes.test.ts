// #4471: a member typed a password on a secret request card of their own bot
// and got "forbidden: this session lacks the admin scope". Every route nobody
// had listed for members fell to admin scope in silence. Now each route of the
// server is classed: the person's own (CLIENT_ALLOW), opened by a permission
// (PERMISSION_ROUTES), or held in server/auth/admin-routes.ts with its reason.
import type { IncomingMessage } from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import fc from "fast-check";
import { afterEach, describe, expect, it } from "vitest";

import { judgeRoute, NOT_ROUTE_METHODS, routeScopeTable, scopeOf, unclassedForms } from "../../scripts/tool-policy/route-scopes.ts";
import { routeInventory } from "../../scripts/tool-policy/route-inventory.ts";
import { routeSamples } from "../../scripts/tool-policy/route-sample.ts";
import { readFileSync } from "node:fs";
import { ADMIN_ONLY_PREFIX, ADMIN_ROUTE_CODE, ADMIN_ROUTES, OTHER_AUTH_ROUTES, adminOnlyRefusal } from "./admin-routes.ts";
import { clientRouteOwnerBot, requiredScope, resolveRequestAuth } from "./request-auth.ts";
import { SessionRegistry } from "./sessions.ts";

const root = fileURLToPath(new URL("../..", import.meta.url));
const ORG = { orgDirectory: true, orgPairing: true };

describe("a member's own secret request card (#4471)", () => {
  // The card of the report: a login the bot's commands read from a private
  // file for 24 hours (delivery "file"), or by reference; a key saved in
  // Settings; the paired phone's sealed entry.
  it.each([
    ["POST", "/api/bots/b-1/secret-cards/m-1/save"],
    ["POST", "/api/bots/b-1/secret-cards/m-1/provided"],
    ["POST", "/api/bots/b-1/secret-cards/m-1/provide"],
    ["POST", "/api/bots/b-1/secret-cards/m-1/resume"],
    ["POST", "/api/bots/b-1/secret-cards/m-1/dismiss"],
    ["POST", "/api/bots/b-1/vault-cards/m-1/self-start"],
    ["POST", "/api/bots/b-1/vault-cards/m-1/self-status"],
    ["POST", "/api/bots/b-1/vault-cards/m-1/signed-in"],
  ])("is the person's own route: %s %s", (method, path) => {
    expect(requiredScope(method, path, ORG)).toBe("client");
    expect(requiredScope(method, path, {})).toBe("client");
  });

  let dir = "";
  afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }); dir = ""; });

  // review of #6394: POST /api/pages/samples/:id/copy had no class and fell
  // to admin without a reason. The copy becomes the person's own page, so a
  // member's session may make it.
  it.each([
    ["POST", "/api/pages/samples/sample-todo/copy"],
    ["POST", "/api/pages/samples/starter-ledger-2/copy"],
  ])("is the person's own route: %s %s", (method, path) => {
    expect(requiredScope(method, path, ORG)).toBe("client");
    expect(requiredScope(method, path, {})).toBe("client");
  });

  it.each([
    ["GET", "/api/pages/sync"],
    ["PUT", "/api/pages/sync"],
    ["POST", "/api/pages/sync/all"],
    ["POST", "/api/pages/sync/retry"],
    ["PATCH", "/api/pages/sync/page-a"],
    ["POST", "/api/pages/sync/page-a/resolve"],
  ])("lets a member manage their own page sync with %s %s", (method, path) => {
    expect(requiredScope(method, path, ORG)).toBe("client");
  });

  // #9949: PUT /api/pages/look had no class and fell to admin, so on an
  // organization server a member's pages never wore their theme. The handler
  // writes the look of the person signed in, and nobody else's. A server of
  // one person keeps a single look: a paired device never replaces it.
  it("is the person's own route: /api/pages/look", () => {
    expect(requiredScope("GET", "/api/pages/look", ORG)).toBe("client");
    expect(requiredScope("PUT", "/api/pages/look", ORG)).toBe("client");
    expect(requiredScope("PUT", "/api/pages/look", {})).toBe("admin");
  });

  // #10215: GET and POST /api/routines/:id/adoption had no class and fell to
  // admin. Adopting is the bot owner's own act. The handler still answers
  // only that owner, on their own sign-in.
  it.each([
    ["GET", "/api/routines/a/adoption"],
    ["POST", "/api/routines/a/adoption"],
  ])("is the person's own route: %s %s", (method, path) => {
    expect(requiredScope(method, path, ORG)).toBe("client");
    expect(requiredScope(method, path, {})).toBe("client");
  });

  it("lets a member's session save the value instead of refusing it", () => {
    dir = mkdtempSync(join(tmpdir(), "route-scopes-"));
    const sessions = new SessionRegistry({ file: join(dir, "sessions.json") });
    const member = sessions.issue({ label: "browser", scopes: ["client"] });
    const req = { method: "POST", headers: { host: "bots.example.com", authorization: `Bearer ${member.token}` }, socket: { remoteAddress: "127.0.0.1" } } as unknown as IncomingMessage;
    const gate = resolveRequestAuth(req, { sessions, cookieName: "c", streamPath: "/api/events", url: new URL("/api/bots/b-1/secret-cards/m-1/save", "http://x"), features: ORG });
    expect(gate.error).toBe("");
    expect(gate.auth?.kind).toBe("session");
  });
});

describe("every route of the server is classed (#4471)", () => {
  const table = routeScopeTable(root);

  it("reads the server's routes", () => {
    expect(table.length).toBeGreaterThan(300);
  });

  it("has no route that falls to admin without a reason", () => {
    const unclassed = table.filter((row) => !row.classed).map((row) => `${unclassedForms(row.route, row.scopes).join(", ") || `${row.route.method} ${row.samples[0]}`}  (${row.route.file}:${row.route.line})`);
    expect(unclassed, "class each route: CLIENT_ALLOW for what a person does for themselves or their own bots, else ADMIN_ROUTES or OTHER_AUTH_ROUTES with the reason (server/auth/admin-routes.ts)").toEqual([]);
  });

  // The packaged server's readiness and idle probes answer loopback only.
  // A person's session is not how they open, so they stay off CLIENT_ALLOW.
  it("holds the packaged server probes off a person's session", () => {
    for (const path of ["/api/ready", "/api/busy"]) {
      expect(scopeOf("GET", path).kind, path).toBe("other");
      expect(requiredScope("GET", path, ORG), path).toBe("admin");
      expect(requiredScope("GET", path, {}), path).toBe("admin");
    }
  });

  it("judges each method a route is guarded with, not the route as a whole", () => {
    // a new PUT next to a member's GET would fall to admin in silence: the
    // GET being classed does not class it
    const put = judgeRoute({ kind: "exact", route: "/api/me/blocks", method: "PUT", file: "server/routes/x.ts", line: 1 }, ["/api/me/blocks"]);
    expect(put.classed).toBe(false);
    expect(judgeRoute({ kind: "exact", route: "/api/me/blocks", method: "GET", file: "server/routes/x.ts", line: 1 }, ["/api/me/blocks"]).classed).toBe(true);
    // a route the inventory reads no method for answers only some of them
    expect(judgeRoute({ kind: "exact", route: "/api/me/blocks", method: "ANY", file: "server/routes/x.ts", line: 1 }, ["/api/me/blocks"]).classed).toBe(true);
  });

  // review of #4471: the sample took only the first branch, so the other
  // branches of an alternation were never asked about
  it("judges every branch of an alternation and every optional part", () => {
    expect(routeSamples("pattern", "^\\/api\\/x\\/(a|b)$")).toEqual(["/api/x/a", "/api/x/b"]);
    expect(routeSamples("pattern", "^\\/api\\/x(?:\\/(c|d))?\\/e$")).toEqual(["/api/x/e", "/api/x/c/e", "/api/x/d/e"]);
    // a pattern like (a|b) where only a is classed fails: GET /api/me/blocks
    // is a member's, /api/me/nothing-here is in no list
    const route = { kind: "pattern" as const, route: "^\\/api\\/me\\/(blocks|nothing-here)$", method: "GET" as const, file: "server/routes/x.ts", line: 1 };
    const row = judgeRoute(route, routeSamples(route.kind, route.route)!);
    expect(row.classed).toBe(false);
    expect(unclassedForms(route, row.scopes)).toEqual(["GET /api/me/nothing-here"]);
    const any = { ...route, method: "ANY" as const };
    expect(unclassedForms(any, judgeRoute(any, routeSamples(any.kind, any.route)!).scopes)).toEqual(["ANY /api/me/nothing-here"]);
  });

  it("checks every form of a generated route pattern against the person's allowlist", () => {
    const ownRoutes = ["blocks", "about-me", "voice-keys"];
    const branches = fc.shuffledSubarray([...ownRoutes, "fixture-unlisted"], { minLength: 2 });
    const extraSegments = fc.uniqueArray(fc.nat({ max: 999 }), { maxLength: 4 });
    fc.assert(fc.property(branches, extraSegments, (roots, ids) => {
      const children = ids.map(id => "fixture-" + id);
      const optional = children.length ? "(?:\\/(" + children.join("|") + "))?" : "";
      const route = {
        kind: "pattern" as const,
        route: "^\\/api\\/me\\/(" + roots.join("|") + ")" + optional + "$",
        method: "GET" as const,
        file: "server/routes/fixture.ts",
        line: 1,
      };
      const paths = roots.flatMap(root => ["", ...children.map(child => "/" + child)]
        .map(suffix => "/api/me/" + root + suffix));
      const unlisted = paths.filter(path => !ownRoutes.some(root => path === "/api/me/" + root))
        .map(path => "GET " + path);
      const samples = routeSamples(route.kind, route.route);
      expect(samples?.toSorted()).toEqual(paths.toSorted());
      const row = judgeRoute(route, samples ?? []);
      expect(unclassedForms(route, row.scopes).toSorted()).toEqual(unlisted.toSorted());
      expect(row.classed).toBe(unlisted.length === 0);
    }), { seed: 6153, numRuns: 60 });
  });

  it("keeps every personal secret-card action available for generated bot and card IDs", () => {
    const id = fc.array(fc.constantFrom("a", "Z", "8", "_", "-"), { minLength: 1, maxLength: 32 })
      .map(parts => parts.join(""));
    fc.assert(fc.property(id, id, (botId, cardId) => {
      for (const action of ["save", "provided", "provide", "resume", "dismiss", "product-key"]) {
        const path = "/api/bots/" + botId + "/secret-cards/" + cardId + "/" + action;
        expect(requiredScope("POST", path, ORG), path).toBe("client");
      }
    }), { seed: 6153, numRuns: 60 });
  });

  // desktop-bridge routes are the person's own computer, never admin by default
  it.each([
    ["POST", "/api/desktop-bridge/00000000-0000-0000-0000-000000000000/progress"],
    ["POST", "/api/desktop-bridge/00000000-0000-0000-0000-000000000000/mac-apps"],
    ["POST", "/api/desktop-bridge/00000000-0000-0000-0000-000000000000/local-models"],
    ["POST", "/api/me/desktop-bridge/computers/access"],
  ])("opens the person's own desktop route %s %s", (method, path) => {
    expect(requiredScope(method, path, ORG)).toBe("client");
  });

  it("keeps only the method noise the inventory still reads", () => {
    const unclassedRead = new Set(table.flatMap((row) => {
      const methods = new Set(row.scopes.map(({ method }) => method));
      const forms = row.samples.flatMap((sample) => row.route.method === "ANY"
        ? (row.scopes.some((s) => s.sample === sample && s.scope.kind !== "unclassed") ? [] : [`ANY ${sample}`])
        : [...methods].filter((method) => row.scopes.some((s) => s.sample === sample && s.method === method && s.scope.kind === "unclassed")).map((method) => `${method} ${sample}`));
      return forms;
    }));
    const stale = Object.keys(NOT_ROUTE_METHODS).filter((key) => !unclassedRead.has(key));
    expect(stale).toEqual([]);
  });

  it("holds a route as an administrator's only with a reason in plain words", () => {
    for (const rule of [...ADMIN_ROUTES, ...OTHER_AUTH_ROUTES]) {
      expect(rule.reserved.length, String(rule.path)).toBeGreaterThan(20);
      expect(rule.reserved, String(rule.path)).not.toMatch(/scope|[–—]/);
    }
  });

  it("gives each held rule the app's sentence, in English and in French", () => {
    const en = JSON.parse(readFileSync(join(root, "src/locales/en.json"), "utf8")) as Record<string, string>;
    const fr = JSON.parse(readFileSync(join(root, "src/locales/fr.json"), "utf8")) as Record<string, string>;
    for (const rule of [...ADMIN_ROUTES, ...OTHER_AUTH_ROUTES]) {
      expect(rule.key, String(rule.path)).toMatch(/^serverError\.adminRoute\.[a-zA-Z]+$/);
      expect(en[rule.key], rule.key).toBe(`${ADMIN_ONLY_PREFIX}: ${rule.reserved}.`);
      expect(fr[rule.key], rule.key).toMatch(/^Seul un administrateur peut faire ça : /);
    }
    expect(new Set([...ADMIN_ROUTES, ...OTHER_AUTH_ROUTES].map((rule) => rule.key)).size).toBe(ADMIN_ROUTES.length + OTHER_AUTH_ROUTES.length);
  });

  it("keeps no held rule that no route of the server matches", () => {
    const samples = routeInventory(root).flatMap((route) => routeSamples(route.kind, route.route) ?? []);
    const stale = [...ADMIN_ROUTES, ...OTHER_AUTH_ROUTES].filter((rule) => !samples.some((sample) => rule.path.test(sample))).map((rule) => String(rule.path));
    expect(stale).toEqual([]);
  });

  it("keeps the organization, the shared server and its billing an administrator's", () => {
    for (const [method, path] of [
      ["PATCH", "/api/org"],
      ["POST", "/api/org/invites"],
      ["GET", "/api/admin/remote-sessions"],
      ["POST", "/api/workspace-backup/restore"],
      ["PUT", "/api/me/spend-cap"],
      ["POST", "/api/bots/b-1/computer/provision"],
      ["POST", "/api/tool-grants"],
      ["GET", "/api/decisions"],
    ] as const) {
      expect(requiredScope(method, path, ORG), `${method} ${path}`).toBe("admin");
      expect(scopeOf(method, path).kind, `${method} ${path}`).toBe("admin");
    }
  });
});

describe("the refusal of an administrator's route (#4471)", () => {
  it("says in plain words what is reserved and why, never a scope", () => {
    const refusal = adminOnlyRefusal("PATCH", "/api/org");
    // its own code: a handler's admin_only refusal keeps its own meaning
    expect(refusal.code).toBe(ADMIN_ROUTE_CODE);
    expect(ADMIN_ROUTE_CODE).not.toBe("admin_only");
    expect(refusal.reasonKey).toBe("serverError.adminRoute.orgSettings");
    expect(refusal.error.startsWith(ADMIN_ONLY_PREFIX)).toBe(true);
    expect(refusal.error).toContain("everyone in it");
    expect(refusal.error).not.toMatch(/scope/);
    // a path no list names still reads plainly
    expect(adminOnlyRefusal("GET", "/api/not-a-route").error).not.toMatch(/scope/);
    expect(adminOnlyRefusal("GET", "/api/not-a-route").reasonKey).toBeUndefined();
  });
});

describe("a bot route a handler does not check itself (#4471)", () => {
  it("names the bot the gate checks the person owns", () => {
    expect(clientRouteOwnerBot("GET", "/api/bots/b-1/computer")).toBe("b-1");
    expect(clientRouteOwnerBot("DELETE", "/api/bots/b-1/saved-steps/r-1")).toBe("b-1");
    // a SOUL.md file proposal and the send state's Fix (it changes the Codex
    // account the bot's turns run on) are the bot owner's, not a user's
    expect(clientRouteOwnerBot("POST", "/api/bots/b-1/soul/apply-file")).toBe("b-1");
    expect(clientRouteOwnerBot("POST", "/api/bots/b-1/soul/discard-file")).toBe("b-1");
    expect(clientRouteOwnerBot("POST", "/api/bots/b-1/send-state/fix")).toBe("b-1");
    // the send state itself is read by anyone who may write to the bot
    expect(clientRouteOwnerBot("GET", "/api/bots/b-1/send-state")).toBeNull();
    expect(clientRouteOwnerBot("POST", "/api/bots/b-1/secret-cards/m-1/save")).toBeNull();
    expect(clientRouteOwnerBot("POST", "/api/bots/b-1/messages")).toBeNull();
  });
});
