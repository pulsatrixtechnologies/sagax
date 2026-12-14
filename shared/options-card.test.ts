import { describe, expect, it } from "vitest";

import { ASK_CHOICE_DETAIL_MAX, ASK_CHOICE_TOOL, OPTIONS_CARD_LIMITS, askChoiceProseLinked, parseAskChoiceInput, parseOptionsCardInput } from "./options-card.ts";
import { linkSeenRecords } from "./record-cards.ts";

describe("parseOptionsCardInput", () => {
  it("trims a valid card and preserves option order", () => {
    expect(parseOptionsCardInput({
      title: "  Watcher found a match  ",
      subtitle: "  What should happen next?  ",
      options: ["  Ignore  ", "Draft a comment"],
    })).toEqual({
      ok: true,
      value: {
        title: "Watcher found a match",
        subtitle: "What should happen next?",
        options: ["Ignore", "Draft a comment"],
      },
    });
  });

  it("requires an object and all three fields", () => {
    expect(parseOptionsCardInput(null)).toEqual({ ok: false, error: "create_options_card needs an object." });
    expect(parseOptionsCardInput({ title: "Title", options: ["A", "B"] })).toEqual({
      ok: false,
      error: "subtitle must be a string.",
    });
  });

  it("requires two through six options", () => {
    const card = { title: "Title", subtitle: "Subtitle" };
    expect(parseOptionsCardInput({ ...card, options: ["Only"] })).toEqual({
      ok: false,
      error: "options must contain 2-6 items.",
    });
    expect(parseOptionsCardInput({ ...card, options: ["1", "2", "3", "4", "5", "6", "7"] })).toEqual({
      ok: false,
      error: "options must contain 2-6 items.",
    });
  });

  it("rejects blank, non-string and duplicate normalized choices", () => {
    const card = { title: "Title", subtitle: "Subtitle" };
    expect(parseOptionsCardInput({ ...card, options: ["A", " "] })).toMatchObject({ ok: false, error: "options[1] must not be blank." });
    expect(parseOptionsCardInput({ ...card, options: ["A", 2] })).toMatchObject({ ok: false, error: "options[1] must be a string." });
    expect(parseOptionsCardInput({ ...card, options: ["A", " A "] })).toEqual({
      ok: false,
      error: 'options must be unique; "A" is repeated.',
    });
  });

  it("enforces the display-size limits", () => {
    expect(parseOptionsCardInput({
      title: "x".repeat(OPTIONS_CARD_LIMITS.title + 1),
      subtitle: "Subtitle",
      options: ["A", "B"],
    })).toMatchObject({ ok: false, error: `title must be at most ${OPTIONS_CARD_LIMITS.title} characters.` });
    expect(parseOptionsCardInput({
      title: "Title",
      subtitle: "Subtitle",
      options: ["A", "x".repeat(OPTIONS_CARD_LIMITS.option + 1)],
    })).toMatchObject({ ok: false, error: `options[1] must be at most ${OPTIONS_CARD_LIMITS.option} characters.` });
  });
});

describe("ask_choice facts", () => {
  const base = { question: "Place it?", options: ["Yes, tomorrow", "Leave it"] };
  it("keeps valid label / value rows and a valid record ref, drops the rest", () => {
    const parsed = parseAskChoiceInput({
      ...base,
      facts: [
        { label: "Billet", value: "#300769", record: { product: "connectwise", kind: "ticket", id: "300769" } },
        { label: "Client", value: " Sherweb " },
        { label: "", value: "blank label" },
        { label: "No value" },
        "junk",
        { label: "Bad ref", value: "x", record: { product: "Connect Wise", kind: "ticket", id: "1" } },
      ],
    });
    expect(parsed.ok && "value" in parsed && parsed.value.facts).toEqual([
      { label: "Billet", value: "#300769", record: { product: "connectwise", kind: "ticket", id: "300769" } },
      { label: "Client", value: "Sherweb" },
      { label: "Bad ref", value: "x" },
    ]);
  });
  it("an ask without facts, or with none valid, carries no field", () => {
    for (const facts of [undefined, [], [{ label: "x" }], "nope"]) {
      const parsed = parseAskChoiceInput({ ...base, facts });
      expect(parsed.ok && "value" in parsed && "facts" in parsed.value).toBe(false);
    }
  });
  it("caps the rows", () => {
    const facts = Array.from({ length: 30 }, (_, index) => ({ label: `L${index}`, value: `V${index}` }));
    const parsed = parseAskChoiceInput({ ...base, facts });
    expect(parsed.ok && "value" in parsed && parsed.value.facts).toHaveLength(12);
  });
});

// M-20261210-001: a card named "#48151" in plain words where the same words
// in a reply were the record's chip. The conversation's own rule (a number a
// tool result of this conversation holds for exactly one kind) now runs on
// the card's prose too, and on nothing that answers the card. The review of
// #7171: the PR's first form wrote the links into the fields, which broke a
// person's saved answers and showed raw addresses where no record opens; the
// fields stay the bot's words and the linked copy rides beside them.
describe("ask_choice prose with its records linked", () => {
  const seen = [{ product: "nimbus_desk", kind: "ticket", id: "48151", label: "#48151" }];
  const link = (text: string) => linkSeenRecords(text, seen);
  const linked = "[#48151](sagax://record/nimbus_desk/ticket/48151)";
  const call = {
    tool: ASK_CHOICE_TOOL, question: "The quote on [#48151] Printer on floor 2 is ready. Which one goes out?",
    options: ["Send it on #48151", "Wait"], details: ["Attached to #48151", "Nothing is sent"],
    facts: [{ label: "Ticket", value: "#48151 Printer" }, { label: "Chip", value: "#48151", record: { product: "nimbus_desk", kind: "ticket", id: "48151" } }],
  };
  const copies = (value: unknown) => (value as { recordTexts?: string[] }).recordTexts;

  it("links the question, the title, the details and a fact's value beside them; never an option", () => {
    const out = askChoiceProseLinked({ ...call, title: "Quote for #48151" }, link);
    const { recordTexts: _copies, ...fields } = out as typeof out & { recordTexts?: string[] };
    expect(fields).toEqual({ ...call, title: "Quote for #48151" });
    expect(copies(out)).toEqual([
      `The quote on [${linked}] Printer on floor 2 is ready. Which one goes out?`, `Quote for ${linked}`, `Attached to ${linked}`, `${linked} Printer`, linked,
    ]);
    expect(parseAskChoiceInput(out).ok).toBe(true);
    // an option written with its detail: the detail has a copy, the label is the answer
    const rows = askChoiceProseLinked({ tool: ASK_CHOICE_TOOL, question: "Which?", options: [{ label: "Send #48151", detail: "On #48151" }, { label: "Wait" }] }, link);
    expect(rows.options).toEqual([{ label: "Send #48151", detail: "On #48151" }, { label: "Wait" }]);
    expect(copies(rows)).toEqual([`On ${linked}`]);
  });

  it("links a form's rows and a checklist's details, never their labels", () => {
    const form = { tool: ASK_CHOICE_TOOL, question: "About #48151", questions: [{ question: "Close #48151?", kind: "yes_no" }, { question: "When?", kind: "choice", options: ["Now #48151", "Later"], details: ["Closes #48151", ""] }] };
    const out = askChoiceProseLinked(form, link);
    expect(out.questions).toEqual(form.questions);
    expect(copies(out)).toEqual([`About ${linked}`, `Close ${linked}?`, `Closes ${linked}`]);
    const list = { tool: ASK_CHOICE_TOOL, question: "Pick", items: [{ label: "Item #48151", detail: "About #48151" }, { label: "Other" }], actions: ["Send"] };
    expect(copies(askChoiceProseLinked(list, link))).toEqual([`About ${linked}`]);
  });

  it("returns the call as it came when nothing is linked, or for another tool; a retire's reason has its copy", () => {
    expect(askChoiceProseLinked(call, (text) => text)).toBe(call);
    const other = { tool: "choose_page_target", question: "#48151" };
    expect(askChoiceProseLinked(other, link)).toBe(other);
    const retire = { tool: ASK_CHOICE_TOOL, key: "k", retire: true, reason: "Closed with #48151" };
    expect(askChoiceProseLinked(retire, link)).toEqual({ ...retire, recordTexts: [`Closed with ${linked}`] });
    expect(askChoiceProseLinked("text", link)).toBe("text");
  });

  it("never makes a well-formed call break a limit: a field's length is its own words", () => {
    const tight = { ...call, details: [`Attached to #48151 ${"x".repeat(ASK_CHOICE_DETAIL_MAX - 20)}`, "Nothing is sent"] };
    expect(parseAskChoiceInput(tight).ok).toBe(true);
    expect(parseAskChoiceInput(askChoiceProseLinked(tight, link)).ok).toBe(true);
  });
});
