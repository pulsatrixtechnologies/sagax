// The "@" list opens on the same boundary the tag is read on once sent
// (shared/mention-boundary.ts, src/lib/mentions.ts and the server's routing):
// a space, or an opening mark: a bracket, a fullwidth bracket, a quote, a
// bold marker. An at-sign inside a
// word (a mail address, a link) is never a tag being typed.
import { describe, expect, it } from "vitest";
import { mentionQueryAt } from "./mentionQueryAt";

describe("mention query at the caret", () => {
  it("opens at the start and after whitespace", () => {
    expect(mentionQueryAt("@", 1)).toEqual({ start: 0, query: "" });
    // a query keeps its spaces: a multiword name is still typed
    expect(mentionQueryAt("ask @Ada later", 8)).toEqual({ start: 4, query: "Ada" });
    expect(mentionQueryAt("ask @Nimbus Fox later", 15)).toEqual({ start: 4, query: "Nimbus Fox" });
    expect(mentionQueryAt("ligne\n@Nimbus", 13)).toEqual({ start: 6, query: "Nimbus" });
  });

  it.each(["(", "(", "[", "【", "「", "“", "**"])("opens after the shared opening boundary %j", (opening) => {
    const text = `merci ${opening}@Ada`;
    expect(mentionQueryAt(text, text.length)).toEqual({ start: text.indexOf("@"), query: "Ada" });
  });

  it.each(["me@Ada", "https://host/@Ada", "）@Ada"])("keeps a non-boundary out: %s", (text) => {
    expect(mentionQueryAt(text, text.indexOf("@") + 2)).toBeNull();
  });

  it("keeps the query length and newline limits", () => {
    expect(mentionQueryAt(`@${"a".repeat(24)}`, 25)).toEqual({ start: 0, query: "a".repeat(24) });
    expect(mentionQueryAt(`@${"a".repeat(25)}`, 26)).toBeNull();
    expect(mentionQueryAt("@Ada\nnext", 5)).toBeNull();
  });
});
