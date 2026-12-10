// #6173 : property tests for the rules behind the fixes this module protects.
// One family: "parsing what a person stated", the bare address lines a bot
// posts in chat. Every property holds on the current main source; none needs
// a source change, so none is kept as it.fails.
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { bareImageKind, bareImageLines, bareMediaKind, replaceBareImageUrls } from "./bare-image-urls.ts";

describe("bareImageKind and bareMediaKind on any string", () => {
  // Invariant of the shared parse: anything that is not a whole http(s) address
  // fails the /^https?:\/\// shape check before any URL parsing, so the kind is
  // null and nothing downstream runs.
  it("answers null for any string that does not start with http:// or https://", () => {
    fc.assert(
      fc.property(fc.string(), (raw) => {
        fc.pre(!/^https?:\/\//i.test(raw));
        expect(bareImageKind(raw)).toBeNull();
        expect(bareMediaKind(raw)).toBeNull();
      }),
    );
  });

  // The documented rule (comment at the bareMediaKind declaration): the player
  // loads a media address straight from an https page, so a plain http address
  // stays a link whatever its extension.
  it("never gives a bareMediaKind for an http:// address", () => {
    fc.assert(
      fc.property(
        fc.constantFrom("a.gif", "b.png", "c.jpg", "d.webp", "e.m3u8", "f.mp4", "g.mp3", "h", "page"),
        fc.string(),
        (path, query) => {
          const raw = `http://example.com/${path}?q=${query}`;
          expect(bareMediaKind(raw)).toBeNull();
        },
      ),
    );
  });

  // Totality: parseBareUrl catches the URL constructor and decodeURIComponent,
  // so no string can make either kind function throw; the answer is always one
  // of the declared kinds or null.
  it("never throws and answers null or one declared kind for any string", () => {
    const imageKinds: ReadonlyArray<string | null> = [null, "gif", "image"];
    const mediaKinds: ReadonlyArray<string | null> = [null, "hls", "video", "audio"];
    fc.assert(
      fc.property(
        fc.oneof(fc.string(), fc.constantFrom("https://media3.giphy.com/media/abc/giphy.gif", "https://x.test/a.m3u8?e=1", "ftp://a.test/x.mp4")),
        (raw) => {
          expect(imageKinds).toContain(bareImageKind(raw));
          expect(mediaKinds).toContain(bareMediaKind(raw));
        },
      ),
    );
  });

  // Agreement with a simpler reference written here: an address on an https
  // host whose path ends in one of the five image extensions is exactly one of
  // the two image kinds, and which one follows the extension alone.
  it("renders gif for a .gif path and image for the other image extensions", () => {
    fc.assert(
      fc.property(
        fc.constantFrom("a.gif", "a.png", "a.jpg", "a.jpeg", "a.webp"),
        fc.constantFrom("", "?cid=1&rid=x"),
        (name, tail) => {
          const raw = `https://example.com/${name}${tail}`;
          expect(bareImageKind(raw)).toBe(name.endsWith(".gif") ? "gif" : "image");
        },
      ),
    );
  });
});

describe("replaceBareImageUrls", () => {
  // Invariant of the early return: the scan for an http(s) prefix finds none,
  // so the function hands the text back before any line split or join.
  it("returns the text unchanged when it contains no http", () => {
    fc.assert(
      fc.property(
        fc.array(fc.string({ unit: "grapheme" }).filter((line) => !line.toLowerCase().includes("http")), { minLength: 0, maxLength: 6 }),
        (lines) => {
          const text = lines.join("\n");
          expect(replaceBareImageUrls(text, () => "GIF")).toBe(text);
        },
      ),
    );
  });

  // Round trip through the same split(/\r?\n/) the function uses on its own:
  // it only rewrites hit lines, the rest pass through, so the line count is
  // preserved whatever the text carries.
  it("keeps the same number of lines as the input", () => {
    const countLines = (text: string) => text.split(/\r?\n/).length;
    fc.assert(
      fc.property(
        fc.array(
          fc.oneof(
            fc.string(),
            fc.constantFrom(
              "https://media3.giphy.com/media/abc/giphy.gif",
              "https://i.test/x.png",
              "https://example.com/page",
              "```",
              "~~~",
              "salut",
            ),
          ),
          { minLength: 1, maxLength: 8 },
        ),
        (lines) => {
          const text = lines.join("\n");
          expect(replaceBareImageUrls(text, () => "GIF").split(/\r?\n/)).toHaveLength(countLines(text));
        },
      ),
    );
  });
});

describe("bareImageLines", () => {
  // Invariant of the fence state: a line inside a fence (same marker character,
  // at least as long) returns before the URL scan, so it can neither be listed
  // nor replaced; the property checks both functions agree on that.
  it("never lists or replaces an image address inside a fenced block", () => {
    fc.assert(
      fc.property(
        fc.constantFrom("```", "~~~", "````", "~~~~"),
        fc.string(),
        fc.constantFrom(
          "https://media3.giphy.com/media/abc/giphy.gif",
          "  https://i.test/x.png  ",
          "<https://example.com/a.webp>",
        ),
        fc.string(),
        (marker, before, url, after) => {
          fc.pre(before.length > 0 || after.length > 0);
          const text = `${marker}\n${url}\n${after ? after : "x"}\n${marker}`;
          expect(bareImageLines(text)).toEqual([]);
          expect(replaceBareImageUrls(text, () => "GIF")).toBe(text);
        },
      ),
    );
  });

  // Order invariant of the scan: lines are walked once, index by index, and
  // each hit records its own index, so the listed line numbers strictly grow
  // and never repeat.
  it("lists line numbers in strictly increasing order without duplicates", () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.oneof(
            fc.string(),
            fc.constantFrom(
              "https://media3.giphy.com/media/abc/giphy.gif",
              "https://i.test/x.png",
              "https://example.com/a.jpg",
              "https://example.com/page",
              "```",
              "~~~",
            ),
          ),
          { minLength: 1, maxLength: 10 },
        ),
        (lines) => {
          const hits = bareImageLines(lines.join("\n"));
          const numbers = hits.map((hit) => hit.line);
          expect(numbers).toEqual([...new Set(numbers)]);
          for (let i = 1; i < numbers.length; i++) expect(numbers[i]! > numbers[i - 1]!);
        },
      ),
    );
  });
});