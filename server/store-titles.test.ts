import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { addHeldSecretScrubber, HELD_SECRET_MASK, mask, openValueAt } from "../shared/redact.ts";
import { threadTitleFrom, titleFromLlm, titleFromMessage, UNTITLED_TASK } from "./store-titles.ts";
import { noteFilledSecret, resetFilledSecrets } from "./vault/filled-secret-guard.ts";


describe("titleFromMessage", () => {
  it("names a message that starts with pasted text by the pasted text, not its wrapper", () => {
    expect(titleFromMessage('<pasted-text index="1">\n\n  Stack trace from the build\nline two\n</pasted-text>')).toBe("Stack trace from the build");
    expect(titleFromMessage('<pasted-text index="1">\n</pasted-text>\n\n<pasted-text index="2">\nSecond paste\n</pasted-text>')).toBe("Second paste");
    expect(titleFromMessage('<pasted-text index="1">\n\n</pasted-text>')).toBe(UNTITLED_TASK);
    expect(titleFromMessage('<pasted-text index="1">\n\n</pasted-text>\n\n<attached-file path="/tmp/a.txt" name="a.txt" />')).toBe(UNTITLED_TASK);
  });

  it("keeps typed text first, and a typed wrapper with no pasted block stays as typed", () => {
    expect(titleFromMessage('Fix this\n\n<pasted-text index="1">\nerror\n</pasted-text>')).toBe("Fix this");
    expect(titleFromMessage('<pasted-text index="1">\nnot closed')).toBe('<pasted-text index="1">');
  });
});

it("names a topic from readable document labels before cutting it", () => {
  expect(titleFromMessage("Voir **[Plan.pdf](/api/threads/earlier-topic/files/document)** demain")).toBe("Voir Plan.pdf demain");
});

it("preserves numbered titles and unrelated API paths", () => {
  expect(threadTitleFrom("1. Audit /api/orders")).toBe("1. Audit /api/orders");
  expect(titleFromMessage("Review /api/orders")).toBe("Review /api/orders");
});

it("reads a pasted web link as its words (#11262)", () => {
  expect(titleFromMessage("see the [docs](https://example.com/guide) today")).toBe("see the docs today");
  expect(titleFromMessage("read [items\\[0\\]](<https://example.com/a_(b)>) now")).toBe("read items[0] now");
  expect(titleFromMessage('read [Foo](https://example.com/a_(b)?q=1#x "Official"), then [Bar](http://example.com)')).toBe("read Foo, then Bar");
  // the words are kept whole, not cut in the middle of the address
  expect(titleFromMessage("review the [roadmap](https://example.com/roadmap/2026/quarter/four) with Ada")).toBe("review the roadmap with Ada");
  // a masked address never brings the Markdown back
  expect(titleFromMessage(`open [console](https://example.com/?api_key=sk-ant-api03-${"a".repeat(40)}) now`)).toBe("open console now");
  expect(threadTitleFrom("Audit [docs](https://example.com/guide)")).toBe("Audit docs");
});

it("keeps quoted code, image markup and unfinished links as typed", () => {
  for (const typed of ["fix `[a](https://e.test)`", "![alt](https://e.test/a.png)", "[a](https://e.test", "[a](mailto:a@e.test)", "items[0] (https://e.test)"]) {
    expect(titleFromMessage(typed)).toBe(typed);
  }
});

describe("a very long first line", () => {
  const fill = (unit: string) => unit.repeat(Math.ceil(200_000 / unit.length));

  // The bound is far above what a linear read takes, even on a busy machine.
  const timed = (read: () => unknown) => {
    const start = performance.now();
    read();
    return performance.now() - start;
  };

  it.each(["[", "\\[", "**[", "![", "[a](/api/threads/x/files/", "a-", "a_", "a.", "sk-", "-eyJ", "word "])("is named in bounded time (%s)", (unit) => {
    expect(timed(() => titleFromMessage(fill(unit)))).toBeLessThan(1_000);
    expect(timed(() => threadTitleFrom(fill(unit)))).toBeLessThan(1_000);
  }, 120_000);

  it.each(["[", "*", "`", "."])("reads a model's title reply in bounded time (%s)", (unit) => {
    expect(timed(() => titleFromLlm(`a${fill(unit)}b`))).toBeLessThan(1_000);
  }, 120_000);

  it("keeps the title its beginning gives", () => {
    const start = "Review the [notes] and **[Plan.pdf](/api/threads/earlier/files/document)** ";
    expect(titleFromMessage(start + fill("word "))).toBe("Review the [notes] and Plan.pdf word word word …");
    expect(titleFromMessage(`Decode ${fill("Ab1")}`)).toBe(`Decode ${"Ab1".repeat(14).slice(0, 40)}…`);
  });

  it("reads a document link whose address is very long as its label", () => {
    expect(titleFromMessage(`[Plan.pdf](/api/threads/x/files/${fill("a")}) to review`)).toBe("Plan.pdf to review");
  });
});

describe("a secret in a long first line", () => {
  /** Characters no surrounding word, label or mask holds. */
  const body = (length: number) => "QZ7XJ9QVK8".repeat(Math.ceil(length / 10)).slice(0, length);
  /** Every kind of secret the redaction knows (shared/redact.ts), as the text
   * that holds `value`; `sizes` when the shape only exists in some. */
  type Shape = { name: string; value: (length: number) => string; around?: (value: string) => string; sizes?: number[]; held?: boolean; filled?: boolean };
  const key = (prefix: string, sizes?: number[]): Shape => ({ name: prefix, value: (n) => prefix + body(n), sizes });
  const assigned = (name: string, before: string, after = ""): Shape => ({ name, value: body, around: (value) => before + value + after });
  const SHAPES: Shape[] = [
    ...["omd_", "omg_", "sgx_" + "brg_"].map((prefix) => key(prefix, [43])),
    ...["sk-ant-", "sk-proj-", "sk-", "sk_" + "live_", "rk_" + "test_", "xai-", "gsk_", "csk-", "LLM|123456|", "hf_", "pypi-" + "AgE", "ghp_", "gho_", "ghu_",
      "ghs_", "ghr_", "github_" + "pat_", "xoxb-", "xoxp-", "xapp-1-", "glpat-", "gldt-", "glrt-", "ya29.", "AI" + "za", "npm_", "whsec_"].map((prefix) => key(prefix)),
    ...["AKIA", "ASIA"].map((prefix) => key(prefix, [16])),
    key("ntn_", [46]),
    key("pplx-", [48]),
    { name: "sendgrid", value: () => `SG.${body(22)}.${body(43)}`, sizes: [65] },
    { name: "jwt", value: (n) => `eyJ${body(20)}.${body(n)}.${body(30)}` },
    assigned("bearer", "Bearer "),
    assigned("bearer header", "Authorization: Bearer "),
    assigned("basic header", "Authorization: Basic "),
    assigned("json password", '{"user":"ana","password":"', '"}'),
    assigned("json refresh token", '{"refresh_token": "', '"}'),
    assigned("assignment", "client_secret=", " "),
    assigned("quoted assignment", 'API_KEY="', '"'),
    assigned("single quoted assignment", "auth-token: '", "'"),
    assigned("key suffix", "x-service-key=", " "),
    assigned("quoted key suffix", 'SERVICE_KEY="', '"'),
    assigned("flag", "--token ", " "),
    assigned("quoted flag", '--password="', '"'),
    assigned("url", "https://ana:", "@example.test/x"),
    assigned("private key", "-----BEGIN RSA PRIVATE KEY-----", "-----END RSA PRIVATE KEY-----"),
    assigned("spaced private key", "-----BEGIN PRIVATE KEY----- ", " -----END PRIVATE KEY-----"),
    { name: "held value", value: (n) => `Q7 ${body(n)} Q7`, held: true },
    { name: "held value, same ends", value: (n) => `Q${body(n)}Q`, held: true },
    { name: "filled value", value: (n) => `Q${body(n)}Q`, filled: true },
  ];

  /** The mark `mask` (shared/redact.ts) leaves for a value. */
  const MASK_MARK = /«redacted \d+ chars»/g;

  /** What a title shows of `value`: each run of four of its characters. A
   * mask's own length is not one, even when its digits are in the value. */
  function shown(value: string, titleWithMarks: string): string[] {
    // A character no value holds keeps the two sides of a mark apart.
    const title = titleWithMarks.replace(MASK_MARK, "\0");
    const found: string[] = [];
    for (let at = 0; at + 4 <= title.length; at++) if (value.includes(title.slice(at, at + 4))) found.push(title.slice(at, at + 4));
    return found;
  }

  function titled(shape: Shape, length: number, text: (secret: string) => string): { value: string; title: string } {
    const value = shape.value(length);
    const forget = shape.held ? addHeldSecretScrubber((all) => all.replaceAll(value, HELD_SECRET_MASK), (all) => openValueAt(all, [value])) : () => {};
    if (shape.filled) noteFilledSecret(value);
    try {
      return { value, title: titleFromMessage(text(shape.around?.(value) ?? value)) };
    } finally {
      forget();
      resetFilledSecrets();
    }
  }

  it("does not read a mask's length as a piece of the value, and still sees one beside a mark", () => {
    const value = "LLM|123456|" + body(2_334);
    expect(mask(value)).toBe("«redacted 2345 chars»");
    expect(shown(value, `word ${mask(value)} b`)).toEqual([]);
    expect(shown(value, `${mask(value)}QZ7X`)).toEqual(["QZ7X"]);
    expect(shown(value, `2345${mask(value)}`)).toEqual(["2345"]);
    expect(shown(value, `12${mask(value)}34`)).toEqual([]);
  });

  // A label is all a title shows of a link: a long address puts what follows
  // it at any place of the line and still in the title.
  const upTo = (at: number) => (at < 40 ? "word ".repeat(Math.floor(at / 5)) : `[Plan](/api/threads/x/files/${"a".repeat(at - 29)}) `);

  it.each(SHAPES)("shows none of it when it starts the line and is long: $name", (shape) => {
    for (const length of shape.sizes ?? [100, 4_000, 4_096, 5_000, 20_000]) {
      for (const after of ["", " then review", ` ${"b".repeat(9_000)}`]) {
        const { value, title } = titled(shape, length, (secret) => secret + after);
        expect(shown(value, title)).toEqual([]);
      }
    }
  });

  it.each(SHAPES)("shows none of it wherever a long line holds it: $name", (shape) => {
    const length = shape.sizes?.[0] ?? 90;
    const whole = (shape.around?.(shape.value(length)) ?? shape.value(length)).length;
    // Before, across, at each edge of, and after the places a line could be cut.
    for (const bound of [48, 4_096]) {
      for (let at = Math.max(0, bound - whole - 3); at <= bound + 3; at++) {
        const { value, title } = titled(shape, length, (secret) => `${upTo(at)}${secret} ${"b".repeat(5_000)}`);
        expect(shown(value, title)).toEqual([]);
      }
    }
  });

  it("shows none of it at random places, sizes and line lengths", () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...SHAPES), fc.integer({ min: 90, max: 6_000 }), fc.integer({ min: 0, max: 9_000 }), fc.integer({ min: 0, max: 9_000 }),
        fc.constantFrom("b", "word ", "a-", "[", "é "),
        (shape, size, at, tail, unit) => {
          const { value, title } = titled(shape, shape.sizes?.[0] ?? size, (secret) => `${upTo(at)}${secret} ${unit.repeat(tail)}`);
          expect(shown(value, title)).toEqual([]);
        },
      ),
      { numRuns: 3_000 },
    );
  }, 60_000);
});

it("reads labels with brackets, escapes and unfinished links", () => {
  const address = "(/api/threads/x/files/y)";
  expect(threadTitleFrom(`[Draft] see [a [b]${address}`)).toBe("[Draft] see a [b");
  expect(threadTitleFrom(`[Plan \\[v2\\].pdf]${address}`)).toBe("Plan [v2].pdf");
  expect(threadTitleFrom(`[open **[Plan]${address}`)).toBe("open **[Plan");
  expect(threadTitleFrom("[Plan.pdf](/api/threads/x/fi…")).toBe("Plan.pdf");
  expect(threadTitleFrom(`**[Plan]${address}** and **[Notes]${address}`)).toBe("Plan and **Notes");
  expect(threadTitleFrom("**[Plan.pdf](/api/threads/x/fi…")).toBe("Plan.pdf");
  expect(threadTitleFrom("[a](/api/threads/x/files/[b](/api/threads/x/files/y)")).toBe("a");
  expect(threadTitleFrom("[a](/api/threads/x/files/[b] [c](/api/threads/x/files/y)")).toBe("[a](/api/threads/x/files/[b] c");
  expect(threadTitleFrom("[a](/api/threads/x/files/) [b](/api/orders)")).toBe("[a](/api/threads/x/files/) [b](/api/orders)");
  expect(titleFromLlm('## "Deploy *the* app".**')).toBe('"Deploy *the* app"');
});
