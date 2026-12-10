// Property tests for the rules behind the OAuth sign-in address a person
// types for an MCP server, family "parsing what a person stated" of #6173.
// The regression tests in mcp-oauth-discovery.test.ts hold one input each;
// these hold the rule across generated inputs, so the next neighbour of a bug
// is caught before a person meets it.
import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { isAllowedAuthUrl, resourceMetadataUrl } from "./mcp-oauth-discovery.ts";

const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"]);

/** The rule in plain terms, so the property checks the real function against
 * the intent, not against itself. An address is allowed when it parses and
 * either it is https with no user and no password, or it is http to one of
 * this machine's loopback names with no user and no password. */
function expectedAllowed(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.username || url.password) return false;
  if (url.protocol === "https:") return true;
  return url.protocol === "http:" && LOOPBACK.has(url.hostname);
}

// A path with no "@" in it, so it never reads as userinfo: fast-check's
// webPath can hold an "@", which would turn "https://host/a@b" into a
// credential the rule refuses even though the address means no credential.
const plainPath = fc.webPath({ size: "small" }).filter((path) => !path.includes("@"));

/** An address the rule allows: https anywhere with no credentials, or http
 * to a loopback name. Built from parts so the "allowed" cases are generated,
 * not just hand-picked. */
const allowedAddress = fc.oneof(
  // https to a generated host: webAuthority never carries an "@"
  fc.constantFrom("https").chain((scheme) =>
    fc.record({ host: fc.webAuthority(), path: fc.option(plainPath, { nil: "" }) }).map(({ host, path }) => `${scheme}://${host}${path ?? ""}`),
  ),
  // http to one of this machine's loopback names, optionally with a path
  fc.constantFrom("http://127.0.0.1", "http://localhost", "http://[::1]").chain((base) =>
    fc.option(plainPath, { nil: "" }).map((path) => base + (path ?? "")),
  ),
  fc.constant("https://auth.example.com"),
  fc.constant("http://127.0.0.1:5000/x"),
  fc.constant("http://localhost:5000/x"),
  fc.constant("http://[::1]:5000/x"),
);

/** An address with a user or a password in front of the host: the userinfo
 * the rule refuses even over https. */
const credentialedAddress = fc
  .tuple(
    fc.constantFrom("http", "https"),
    fc.constantFrom("127.0.0.1", "localhost", "[::1]", "auth.example.com", "mcp.example.com"),
    fc.option(plainPath, { nil: "" }),
    fc.stringMatching(/^[a-z0-9._-]{1,12}$/),
    fc.option(fc.stringMatching(/^[a-z0-9._-]{1,12}$/), { nil: undefined }),
  )
  .map(([scheme, host, path, user, password]) => {
    const userinfo = password === undefined ? `${user}@` : `${user}:${password}@`;
    return `${scheme}://${userinfo}${host}${path ?? ""}`;
  });

/** A resource_metadata value: a non-empty run of text with no double quote
 * when quoted (the hint names an address, never an empty one), or a token of
 * non-space, non-comma, non-quote characters when bare. */
const quotedValue = fc
  .array(fc.constantFrom(..."abcdefghij0123456789 ._-/:?=&%".split("")), { minLength: 1, maxLength: 24 })
  .map((chars) => chars.join(""));
const bareValue = fc
  .array(fc.constantFrom(..."abcdefghij0123456789._-/:=?&%".split("")), { minLength: 1, maxLength: 24 })
  .map((chars) => chars.join(""));

describe("isAllowedAuthUrl accepts an address a person typed without throwing", () => {
  it("never throws, whatever the string, and answers only a boolean", () => {
    fc.assert(
      fc.property(fc.string(), (value) => {
        // capture in an array so the value is always assigned for the type
        // checker, whatever the closure does
        const out: unknown[] = [];
        expect(() => out.push(isAllowedAuthUrl(value))).not.toThrow();
        expect(typeof out[0]).toBe("boolean");
      }),
      { seed: 6173, numRuns: 500 },
    );
  });

  it("matches the rule it states: https anywhere, http to this machine only", () => {
    fc.assert(
      fc.property(fc.string(), (value) => {
        expect(isAllowedAuthUrl(value), JSON.stringify(value)).toBe(expectedAllowed(value));
      }),
      { seed: 6173, numRuns: 500 },
    );
  });

  it("allows a generated address with no credentials", () => {
    fc.assert(
      fc.property(allowedAddress, (value) => {
        expect(isAllowedAuthUrl(value), value).toBe(true);
      }),
      { seed: 6173, numRuns: 300 },
    );
  });

  it("refuses any address carrying a user or a password", () => {
    fc.assert(
      fc.property(credentialedAddress, (value) => {
        expect(isAllowedAuthUrl(value), value).toBe(false);
      }),
      { seed: 6173, numRuns: 300 },
    );
  });

  // A property that fails on main, kept with it.fails per #6173. The rule
  // reads url.username/url.password, which are empty for a bare "@" with
  // nothing in front of it, so "https://@auth.example.com" is allowed even
  // though a person wrote a userinfo separator. The fix would look for the
  // "@" in the authority, not for an empty string; the source file is owned
  // by another task, so this stays as an expected failure. See
  // oauthurlprop-6173.RESULT.md.
  it.fails("refuses the empty userinfo separator https://@auth.example.com", () => {
    fc.assert(
      fc.property(fc.constantFrom("https://@auth.example.com"), (value) => {
        expect(isAllowedAuthUrl(value), value).toBe(false);
      }),
      { seed: 6173, numRuns: 5 },
    );
  });
});

describe("resourceMetadataUrl reads the resource_metadata hint without throwing", () => {
  it("never throws on a challenge and answers null or a non-empty string", () => {
    fc.assert(
      fc.property(fc.option(fc.string(), { nil: null }), (challenge) => {
        const out: unknown[] = [];
        expect(() => out.push(resourceMetadataUrl(challenge))).not.toThrow();
        const value = out[0];
        expect(value === null || (typeof value === "string" && value.length > 0)).toBe(true);
      }),
      { seed: 6173, numRuns: 500 },
    );
  });

  it("returns the quoted value verbatim when a resource_metadata is present", () => {
    const prefix = fc.constantFrom("Bearer ", "bearer ", 'Bearer realm="x", ', "");
    const suffix = fc.option(fc.constantFrom(', error="x"', ' scope="y"'), { nil: "" });
    fc.assert(
      fc.property(prefix, quotedValue, suffix, (before, value, after) => {
        const challenge = `${before}resource_metadata="${value}"${after ?? ""}`;
        expect(resourceMetadataUrl(challenge), challenge).toBe(value);
      }),
      { seed: 6173, numRuns: 400 },
    );
  });

  it("returns the bare value verbatim when the hint is not quoted", () => {
    const prefix = fc.constantFrom("Bearer ", "bearer ", 'Bearer realm="x", ');
    const suffix = fc.option(fc.constantFrom(",", ' error="x"'), { nil: "" });
    fc.assert(
      fc.property(prefix, bareValue, suffix, (before, value, after) => {
        const challenge = `${before}resource_metadata=${value}${after ?? ""}`;
        expect(resourceMetadataUrl(challenge), challenge).toBe(value);
      }),
      { seed: 6173, numRuns: 400 },
    );
  });

  it("returns null when there is no resource_metadata hint", () => {
    fc.assert(
      fc.property(fc.constantFrom("Bearer realm=\"x\"", "Bearer scope=\"y\"", "", "   ", null), (challenge) => {
        expect(resourceMetadataUrl(challenge), String(challenge)).toBeNull();
      }),
      { seed: 6173, numRuns: 20 },
    );
  });
});