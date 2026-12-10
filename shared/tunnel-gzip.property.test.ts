// #6173, family "what an Accept-Encoding header asks for": property tests for
// the two pure rules of shared/tunnel-gzip.ts that read request headers.
// acceptsGzip decides whether a phone tunnel reply may be gzipped;
// varyOnEncoding keeps the reply cacheable. Both take what a client sent, so
// every property runs on generated headers, not only on the shapes the fixed
// bugs broke on. gzipCandidate and sendTunnelJson are not tested here: they
// touch an HTTP response.
import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { acceptsGzip, varyOnEncoding } from "./tunnel-gzip.ts";

const GZIP = ["gzip", "x-gzip"] as const;
const SPACES = [" ", "\t", "  ", "\t ", ""];

/** The two names the rule reads as gzip, behind any surrounding space. */
const gzipNameArb = fc.constantFrom(...GZIP).chain((name) =>
  fc
    .tuple(fc.constantFrom(...SPACES), fc.constantFrom(...SPACES))
    .map(([before, after]) => `${before}${name}${after}`),
);

/** The wildcard, behind any surrounding space. */
const wildcardArb = fc
  .tuple(fc.constantFrom(...SPACES), fc.constantFrom(...SPACES))
  .map(([before, after]) => `${before}*${after}`);

/** A q parameter written as it may arrive: any case for `q`, any space before
 * it. Built with .chain down to the value arbitrary and a final .map on it:
 * the fast-check build on this machine (4.11.0) mis-serialises a tuple element
 * wrapped in fc.constant(...).map(...) inside a chain as [object Object]. */
const qArb = (value: fc.Arbitrary<string>) =>
  fc
    .constantFrom(...SPACES)
    .chain((before) => fc.constantFrom("q=", "Q=").chain((key) => value.map((digits) => `${before};${key}${digits}`)));

/** One entry of a header: a coding or `*`, with no q parameter (weight 1). */
const plainEntryArb = fc.oneof(gzipNameArb, wildcardArb);

/** A generated Accept-Encoding header as a single string. */
const headerArb = fc.array(plainEntryArb, { minLength: 1, maxLength: 5 }).map((entries) => entries.join(", "));

/** A generated Vary value: names of any case, around `Accept-Encoding` or `*`. */
const varyNameArb = fc.constantFrom("Origin", "origin", "Origin, X-Device", "Accept-Language", "accept-language", "*");
const varyArb = fc.oneof(varyNameArb, fc.array(varyNameArb, { minLength: 1, maxLength: 4 }).map((names) => names.join(", ")));

describe("acceptsGzip: an Accept-Encoding header asks for gzip", () => {
  // No header at all, or an empty one, is not a request for gzip.
  it("is false for an absent or empty header", () => {
    expect(acceptsGzip(undefined)).toBe(false);
    expect(acceptsGzip("")).toBe(false);
  });

  // gzip, x-gzip and `*` alone are a request for gzip, whatever the spacing.
  it("is true for gzip, x-gzip or * alone, with any spacing", () => {
    fc.assert(
      fc.property(fc.oneof(gzipNameArb, wildcardArb), (header) => {
        expect(acceptsGzip(header)).toBe(true);
        expect(acceptsGzip(header.toUpperCase())).toBe(true);
      }),
    );
  });

  // The same with `;q=0` is a refusal, whatever the case of `q` and the
  // spacing around the coding.
  it("is false for gzip, x-gzip or * with q=0, in any case and spacing", () => {
    fc.assert(
      fc.property(
        fc.oneof(
          gzipNameArb.chain((name) => qArb(fc.constant("0")).map((q) => `${name}${q}`)),
          wildcardArb.chain((star) => qArb(fc.constant("0")).map((q) => `${star}${q}`)),
        ),
        (header) => {
          expect(acceptsGzip(header)).toBe(false);
          expect(acceptsGzip(header.toUpperCase())).toBe(false);
          expect(acceptsGzip(`  ${header}  `)).toBe(false);
        },
      ),
    );
  });

  // A weight strictly above 0 is an acceptance, for the named coding and for
  // `*` alike, written as a decimal or a plain integer.
  it("is true for any weight strictly above 0, for gzip, x-gzip and * alike", () => {
    const weightArb = fc
      .tuple(fc.constantFrom("1", "0.1", "0.001", "0.5", "0.9", "0.999", "1.0", "1.000", "0.0001"), fc.constantFrom("", "0"))
      .map(([digits, extra]) => digits + extra);
    fc.assert(
      fc.property(
        fc.oneof(
          gzipNameArb.chain((name) => qArb(weightArb).map((q) => `${name}${q}`)),
          wildcardArb.chain((star) => qArb(weightArb).map((q) => `${star}${q}`)),
        ),
        (header) => {
          expect(acceptsGzip(header)).toBe(true);
          expect(acceptsGzip(header.toUpperCase())).toBe(true);
        },
      ),
    );
  });

  // A weight of 0 is a refusal, for the named coding and for `*` alike.
  it("is false for any weight of exactly 0, for gzip, x-gzip and * alike", () => {
    const zeroArb = fc.constantFrom("0", "0.0", "0.000", "00");
    fc.assert(
      fc.property(
        fc.oneof(
          gzipNameArb.chain((name) => qArb(zeroArb).map((q) => `${name}${q}`)),
          wildcardArb.chain((star) => qArb(zeroArb).map((q) => `${star}${q}`)),
        ),
        (header) => {
          expect(acceptsGzip(header)).toBe(false);
          expect(acceptsGzip(header.toUpperCase())).toBe(false);
        },
      ),
    );
  });

  // A named gzip wins over `*` whatever its weight: `*` accepted does not
  // answer for a named refusal, a named refusal does not answer for an
  // accepted `*`.
  it("lets a named gzip win over * whatever its weight", () => {
    const namedArb = gzipNameArb.chain((name) => fc.constantFrom("q=0", "q=1", "q=0.5", "q=0.001").map((q) => `${name};${q}`));
    fc.assert(
      fc.property(
        namedArb,
        wildcardArb.chain((star) => fc.constantFrom("q=0", "q=1", "q=0.5", "q=0.001").map((q) => `${star}${q}`)),
        fc.constantFrom(",", ", ", " , "),
        (named, star, joiner) => {
          expect(acceptsGzip(`${named}, ${star}`)).toBe(!named.endsWith("q=0"));
          expect(acceptsGzip(`${star}, ${named}`)).toBe(!named.endsWith("q=0"));
          expect(acceptsGzip([named, star])).toBe(acceptsGzip(`${named}${joiner}${star}`));
        },
      ),
    );
  });

  // The two examples the fixed bug broke on, kept as examples.
  it("reads a named refusal before an accepted wildcard, and an accepted wildcard after a refused one", () => {
    expect(acceptsGzip("gzip;q=0, *")).toBe(false);
    expect(acceptsGzip("gzip, *;q=0")).toBe(true);
    expect(acceptsGzip("x-gzip;q=0, *")).toBe(false);
    expect(acceptsGzip("x-gzip, *;q=0")).toBe(true);
  });

  // A refusal written with a space around `=` is the same refusal (RFC 9110
  // allows optional whitespace around the `=`), but the source reads the
  // parameter only when the trimmed part starts with "q=": "q = 0" does not.
  it.fails("reads a refusal written with a space around = the same way", () => {
    // Defect found, not repaired (kept as it.fails for a reviewer):
    // shrunk counterexample: "gzip; Q = 0" answers true instead of false.
    // Also "gzip; Q =0", "gzip; Q =0", "gzip;q = 0" and "gzip; q =0". The
    // weight stays 1, so the refusal is missed. A space before the `=`
    // ("gzip ; Q=0") is fine: the part is trimmed before the check.
    expect(acceptsGzip("gzip; Q = 0")).toBe(false);
  });

  // Case and surrounding space never change the answer.
  it("ignores the case and the spacing around the codings", () => {
    fc.assert(
      fc.property(headerArb, (header) => {
        expect(acceptsGzip(header.toUpperCase())).toBe(acceptsGzip(header));
        expect(acceptsGzip(header.toLowerCase())).toBe(acceptsGzip(header));
        expect(acceptsGzip(`  ${header}  `)).toBe(acceptsGzip(header));
        expect(acceptsGzip(header.split(",").map((entry) => ` ${entry}\t`).join(", "))).toBe(acceptsGzip(header));
      }),
    );
  });

  // Several Accept-Encoding headers answer like the same values joined by a
  // comma, and a single-element array like its element.
  it("answers like the same entries joined by a comma", () => {
    fc.assert(
      fc.property(fc.array(plainEntryArb, { minLength: 0, maxLength: 6 }), (entries) => {
        const joined = entries.join(", ");
        expect(acceptsGzip(entries)).toBe(acceptsGzip(joined));
        expect(acceptsGzip(entries.map((entry) => entry.toUpperCase()))).toBe(acceptsGzip(joined));
      }),
    );
  });

  // Any other coding (br, zstd, ...) is not a request for gzip, alone or with
  // `*`, unless a named gzip or an accepted `*` is among them.
  it("answers true only when gzip, x-gzip or an accepted * is asked for", () => {
    const otherArb = fc.constantFrom("br", "Br", "zstd", "identity", "deflate", "compress", "snappy");
    fc.assert(
      fc.property(otherArb, (other) => {
        expect(acceptsGzip(other)).toBe(false);
        expect(acceptsGzip(`${other}, ${other}2`)).toBe(false);
        expect(acceptsGzip([other])).toBe(false);
      }),
    );
    fc.assert(
      fc.property(fc.array(otherArb, { minLength: 1, maxLength: 4 }), (others) => {
        const header = others.join(", ");
        fc.assert(
          fc.property(
            fc.option(fc.oneof(plainEntryArb), { nil: undefined }),
            fc.option(qArb(fc.oneof(fc.constantFrom("0", "0.5", "1"), fc.constantFrom("q=0", "q=1", "q=0.5"))), { nil: undefined }),
            (extra, q) => {
              const entry = extra === undefined ? undefined : q === undefined ? extra : `${extra}${q}`;
              const full = entry === undefined ? header : [...others, entry].join(", ");
              const expected = entry !== undefined && acceptsGzip(entry);
              expect(acceptsGzip(full)).toBe(expected);
            },
          ),
        );
      }),
    );
  });
});

describe("varyOnEncoding: the Vary rule of a tunnel reply", () => {
  // The result always covers Accept-Encoding: it names it or carries `*`.
  it("always covers Accept-Encoding, by name or through *", () => {
    fc.assert(
      fc.property(varyArb, (vary) => {
        const result = varyOnEncoding(vary);
        const names = result.split(",").map((name) => name.trim());
        expect(names.some((name) => name === "*" || name.toLowerCase() === "accept-encoding")).toBe(true);
      }),
    );
  });

  // Adding it twice changes nothing: the second pass is a no-op.
  it("is idempotent", () => {
    fc.assert(
      fc.property(varyArb, (vary) => {
        expect(varyOnEncoding(varyOnEncoding(vary))).toBe(varyOnEncoding(vary));
      }),
    );
    fc.assert(
      fc.property(fc.array(varyNameArb, { minLength: 0, maxLength: 4 }), (names) => {
        expect(varyOnEncoding(varyOnEncoding(names))).toBe(varyOnEncoding(names));
        expect(varyOnEncoding(names)).toBe(varyOnEncoding(names.join(",")));
      }),
    );
  });

  // The names that were already there keep their order and their exact text;
  // nothing is added beyond Accept-Encoding.
  it("keeps the original names in their order and adds nothing else", () => {
    fc.assert(
      fc.property(varyNameArb, (vary) => {
        const result = varyOnEncoding(vary);
        const covered = vary.trim() === "*" || vary.toLowerCase().includes("accept-encoding");
        if (covered) {
          expect(result).toBe(vary);
        } else {
          expect(result.startsWith(vary)).toBe(true);
          expect(result.slice(vary.length)).toBe(", Accept-Encoding");
        }
      }),
    );
  });

  // An array answers like the same elements joined by commas, and every name
  // already in it is kept, in order.
  it("keeps every original name of an array, in order", () => {
    fc.assert(
      fc.property(
        fc.array(fc.constantFrom("Origin", "accept-encoding", "*", "Origin, X-Device", "Origin, Accept-Language"), { minLength: 1, maxLength: 5 }),
        (names) => {
          const result = varyOnEncoding(names);
          for (const name of names) {
            const trimmed = name.trim();
            // A single name is kept as a whole; an element holding several
            // names is split by the source, so its parts are kept instead.
            const kept = trimmed.includes(",")
              ? trimmed.split(",").every((part) => result.split(",").some((piece) => piece.trim() === part.trim()))
              : result.split(",").some((part) => part.trim() === trimmed);
            expect(kept).toBe(true);
          }
          expect(result).toBe(varyOnEncoding(names.join(",")));
        },
      ),
    );
  });

  // An element that holds several names is split by the source and its parts
  // can move relative to other elements.
  it.fails("keeps the order of names given as a list of lists", () => {
    // Defect found, not repaired (kept as it.fails for a reviewer):
    // shrunk counterexample: ["Origin", "Origin, X-Device"] gives
    // "Origin, Origin, X-Device, Accept-Encoding" instead of
    // "Origin, X-Device, Accept-Encoding". varyOnEncoding joins an array
    // with "," and re-splits on ",", so an element holding several names is
    // split into parts whose order relative to other elements is lost. The
    // same happens for a covered value: ["Origin, Accept-Language", "*"]
    // gives "Origin, Accept-Language, *, *" (duplicated wildcard).
    expect(varyOnEncoding(["Origin", "Origin, X-Device"])).toBe("Origin, X-Device, Accept-Encoding");
  });

  // No empty name ever comes out: no ", ,", no leading or trailing comma.
  it("never yields an empty name", () => {
    const noisyArb = fc
      .array(
        fc.constantFrom("Origin", "Accept-Encoding", "accept-encoding", "*", "Origin, , Accept-Language", ",", " ,", ", ", ""),
        { minLength: 0, maxLength: 5 },
      )
      .map((parts) => parts.join(","));
    fc.assert(
      fc.property(noisyArb, (vary) => {
        const result = varyOnEncoding(vary);
        const names = result.split(",");
        expect(names.length).toBeGreaterThan(0);
        for (const name of names) expect(name.trim()).not.toBe("");
        expect(result).not.toMatch(/,\s*,/);
        expect(result.startsWith(",")).toBe(false);
        expect(result.endsWith(",")).toBe(false);
      }),
    );
    fc.assert(
      fc.property(fc.array(fc.constantFrom("Origin", "*", "Accept-Encoding", ",", " ,", ""), { minLength: 0, maxLength: 6 }), (parts) => {
        const names = varyOnEncoding(parts);
        for (const name of names.split(",")) expect(name.trim()).not.toBe("");
      }),
    );
  });

  // The empty Vary, an absent one and an empty array all come out as exactly
  // the added name, in one piece.
  it("turns an empty or absent Vary into exactly one name", () => {
    for (const vary of [undefined, "", "   ", ",", " , ", ["", " "]]) {
      expect(varyOnEncoding(vary)).toBe("Accept-Encoding");
    }
  });
});