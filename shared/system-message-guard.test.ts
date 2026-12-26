import { describe, expect, it } from "vitest";
import { digestPromptLine } from "../server/digest.ts";
import { isPureLeakedSystemHarnessMessage, stripLeakedSystemHarnessMessages } from "./system-message-guard.ts";

describe("system-message-guard", () => {
  it("leaves ordinary conversational text alone", () => {
    const text = "Hello! Here is the summary of your task.";
    expect(stripLeakedSystemHarnessMessages(text)).toBe(text);
    expect(isPureLeakedSystemHarnessMessage(text)).toBe(false);
  });

  it("handles null and undefined safely", () => {
    expect(stripLeakedSystemHarnessMessages(null)).toBe("");
    expect(stripLeakedSystemHarnessMessages(undefined)).toBe("");
    expect(isPureLeakedSystemHarnessMessage(null)).toBe(false);
    expect(isPureLeakedSystemHarnessMessage(undefined)).toBe(false);
  });

  it("strips raw leaked background task notifications", () => {
    const leaked = `The following is a <SYSTEM_MESSAGE> not actually sent by the user. It is provided by the system as important information to pay attention to.

<SYSTEM_MESSAGE> [Message] timestamp=2026-10-10T18:01:21Z
sender=a3cf0f98-46dc-449c-9867-68dfa3d6d3db/task-1457
priority=MESSAGE_PRIORITY_HIGH content=Task id "a3cf0f98-46dc-449c-9867-68dfa3d6d3db/task-1457" finished with result:

The command exited with code 0. Stdout:

Stderr:

Log:
file:///Users/jsmhh/.openmausbot/providers/antigravity/ac0a3dfd6dddb20962cecff6ee5fe65e19d3923be20e52c5ab52ff877f7e4c32/antigravity-acp/brain/a3cf0f98-46dc-449c-9867-68dfa3d6d3db/.system_generated/tasks/task-1457.log </SYSTEM_MESSAGE>`;

    expect(stripLeakedSystemHarnessMessages(leaked)).toBe("");
    expect(isPureLeakedSystemHarnessMessage(leaked)).toBe(true);
  });

  it("preserves genuine assistant text while stripping leaked system block", () => {
    const mixed = `I've started building the feature for you.

The following is a <SYSTEM_MESSAGE> not actually sent by the user.
<SYSTEM_MESSAGE> Task id 123 finished with exit code 0 </SYSTEM_MESSAGE>

Everything compiled successfully and all tests pass!`;

    const cleaned = stripLeakedSystemHarnessMessages(mixed);
    expect(cleaned).toContain("I've started building the feature for you.");
    expect(cleaned).toContain("Everything compiled successfully and all tests pass!");
    expect(cleaned).not.toContain("<SYSTEM_MESSAGE>");
    expect(cleaned).not.toContain("Task id 123");
    expect(isPureLeakedSystemHarnessMessage(mixed)).toBe(false);
  });

  it("strips unclosed system tags during streaming / truncation", () => {
    const unclosed = `The following is a <SYSTEM_MESSAGE> not actually sent by the user.
<SYSTEM_MESSAGE> [Message] timestamp=2026-10-10T18:00:00Z task still in progress`;

    expect(stripLeakedSystemHarnessMessages(unclosed)).toBe("");
    expect(isPureLeakedSystemHarnessMessage(unclosed)).toBe(true);
  });

  it("keeps a leaked system message quoted inside a code block", () => {
    const quoted = `What the runtime sent me, verbatim:

\`\`\`
The following is a <SYSTEM_MESSAGE> task finished
<SYSTEM_MESSAGE> exit code 0
\`\`\`

That is all it said.`;
    const cleaned = stripLeakedSystemHarnessMessages(quoted);
    expect(cleaned).toContain("What the runtime sent me, verbatim:");
    expect(cleaned).toContain("<SYSTEM_MESSAGE>");
    expect(cleaned).toContain("exit code 0");
    expect(cleaned).toContain("That is all it said.");
    expect(isPureLeakedSystemHarnessMessage(quoted)).toBe(false);

    // an answer made only of a quoted block is content, not a pure leak
    const onlyFence = "```\nThe following is a <SYSTEM_MESSAGE> task finished\n```";
    expect(stripLeakedSystemHarnessMessages(onlyFence)).toBe(onlyFence);
    expect(isPureLeakedSystemHarnessMessage(onlyFence)).toBe(false);
  });
});

const F = "```";
const LEAK = "<SYSTEM_MESSAGE>internal</SYSTEM_MESSAGE>";

describe("the record of an earlier turn (digestPromptLine), echoed", () => {
  const record = digestPromptLine({
    turnId: "t", botId: "b", threadId: "th", at: 0, durationMs: 1, toolCalls: 3,
    tools: [{ name: "Bash", count: 3, failed: 0 }], files: { changed: ["retry.ts"], added: [], deleted: [] },
    memory: [], reply: "See [1] <b>now</b>.", hookCoverage: "full",
  }, "Scout [ops]");

  it("removes the line from a reply", () => {
    expect(stripLeakedSystemHarnessMessages(`Fini.\n\n${record}\nAutre chose ?`)).toBe("Fini.\n\nAutre chose ?");
    expect(isPureLeakedSystemHarnessMessage(`Fini.\n${record}`)).toBe(false);
  });

  it("hides a reply made only of such lines", () => {
    for (const text of [record, `${record}\n\n${record}\n`]) {
      expect(stripLeakedSystemHarnessMessages(text)).toBe("");
      expect(isPureLeakedSystemHarnessMessage(text)).toBe(true);
    }
  });

  it("never shows it while it is being written", () => {
    for (let length = 1; length <= record.length; length++) {
      expect(stripLeakedSystemHarnessMessages(`Fini.\n${record.slice(0, length)}`, { writing: true })).toBe("Fini.");
      expect(stripLeakedSystemHarnessMessages(record.slice(0, length), { writing: true })).toBe("");
    }
  });

  it("never shows it while it is being written for the longest name or with a lone bracket", () => {
    for (const name of ["n".repeat(100), "a] b"]) {
      const line = `[What ${name} did in an earlier turn: Bash ×3]`;
      for (let length = 1; length <= line.length; length++) {
        expect(stripLeakedSystemHarnessMessages(line.slice(0, length), { writing: true })).toBe("");
      }
    }
  });

  it("removes one cut short by a stopped turn, and keeps other lines that begin alike", () => {
    expect(stripLeakedSystemHarnessMessages("Fini.\n[What Scout did in an earlier")).toBe("Fini.");
    expect(isPureLeakedSystemHarnessMessage("[What Scout did in an earlier")).toBe(true);
    for (const text of ["[What", "[What Scout", "[What we did in", "[What is new](https://example.com)", "- [", "Fini. [What Scout did in an earlier"]) {
      expect(stripLeakedSystemHarnessMessages(text)).toBe(text);
      expect(isPureLeakedSystemHarnessMessage(text)).toBe(false);
    }
  });

  it("holds back a line being written only as long as it can still be a record", () => {
    const writing = (text: string) => stripLeakedSystemHarnessMessages(text, { writing: true });
    for (const text of ["[What's new", "[What is new](https", `[What ${"is long ".repeat(17)}`.trimEnd(), "Fini. [What Scout did", "[x", "[What is new\nok", `${F}\n[What Scout did in an earlier\n${F}`]) {
      expect(writing(text)).toBe(text);
    }
  });

  it("keeps it inside a code block, and a sentence that only mentions it", () => {
    for (const text of [`${F}\n${record}\n${F}`, `J'ai vu ${record} dans le contexte.`, "[What Scout did in an earlier turn: Bash ×3] est une note interne."]) {
      expect(stripLeakedSystemHarnessMessages(text)).toBe(text);
      expect(isPureLeakedSystemHarnessMessage(text)).toBe(false);
    }
  });
});

describe("code blocks around a leak", () => {
  it("hides a message between CRLF code blocks even while writing", () => {
    const first = [F, "npm test", F].join("\r\n");
    const last = [F, "npm run build", F].join("\r\n");
    const text = [first, LEAK, last].join("\r\n");
    for (const writing of [true, false]) {
      expect(stripLeakedSystemHarnessMessages(text, { writing })).toBe(`${first}\r\n\r\n${last}`);
    }
  });

  it("holds unfinished system tags only while they can still complete", () => {
    for (const tag of ["<SYSTEM_MESSAGE>", "<system_notification>", "</SYSTEM_MESSAGE>"]) {
      for (let length = 1; length < tag.length; length++) {
        const text = F + tag.slice(0, length);
        expect(stripLeakedSystemHarnessMessages(text, { writing: true })).toBe(F);
        expect(stripLeakedSystemHarnessMessages(text)).toBe(text);
      }
    }
    expect(stripLeakedSystemHarnessMessages("a <strong", { writing: true })).toBe("a <strong");
  });

  it("tracks a message starting on the opening fence line through its closing tag", () => {
    const partial = `${F}<SYSTEM_MESSAGE>\nexit code 0\n${F}\ninternal`;
    expect(stripLeakedSystemHarnessMessages(partial, { writing: true })).toBe(F);
    expect(stripLeakedSystemHarnessMessages(partial)).toBe(F);
    expect(stripLeakedSystemHarnessMessages(partial + "\n</SYSTEM_M")).toBe(F);
    expect(stripLeakedSystemHarnessMessages(`${partial}\n</SYSTEM_MESSAGE>\nDone`)).toBe(`${F}\nDone`);
  });

  it.each([
    ["a deeply indented fence in a quoted paragraph", `> a\n>     ~~~\n>     ${LEAK}\n>     ~~~`, "> a\n>     ~~~\n>     \n>     ~~~"],
    ["a first fence shifted by trimming the reply", `    ${F}\n    x\n    ${F}\n${F}\n${LEAK}\n${F}`, `${F}\n    x\n    ${F}\n${F}\n\n${F}`],
    ["a repeated list number inside a paragraph", `a\n7) b\n7) ~~~\n   ${LEAK}\n   ~~~`, "a\n7) b\n7) ~~~\n   \n   ~~~"],
    ["a block ending with the wrong delimiter", `${F}\n${LEAK}\n~~~`, `${F}\n\n~~~`],
    ["a closing fence indented four spaces", `  ${F}\n  ${LEAK}\n    ${F}`, `${F}\n  \n    ${F}`],
    ["a backtick in the info string", `${F}a\`b\n${LEAK}\n${F}`, `${F}a\`b\n\n${F}`],
    ["a stray closing tag before another message", `Ok</SYSTEM_MESSAGE>${LEAK}`, "Ok"],
    ["a lowercase message spanning a fence", `${F}\n<system_message>\n${F}\ninternal\n</system_message>\nDone`, `${F}\n\nDone`],
    ["a fence exposed by removing a closing tag", `</SYSTEM_MESSAGE>${F}\n${F}\n${LEAK}\n${F}`, `${F}\n${F}\n\n${F}`],
    ["a system message holding a code block", `<SYSTEM_MESSAGE>\ndone\n${F}\nlog\n${F}\ninternal\n</SYSTEM_MESSAGE>\nVoici.`, "Voici."],
    ["the same, never closed", `The following is a <SYSTEM_MESSAGE> done\n<SYSTEM_MESSAGE>\n${F}\nlog\n${F}\ninternal`, ""],
    ["a system message closed inside its own code block", `<SYSTEM_MESSAGE>\n${F}\nlog </SYSTEM_MESSAGE>\n${F}\nVoici.\n${LEAK}`, "Voici."],
    ["the other delimiter inside a block, then a leak", `${F}\n~~~\n${F}\nok\n${LEAK}`, `${F}\n~~~\n${F}\nok`],
    ["a longer fence holding a shorter one, then a leak", `${F}\`md\n${F}\ncode\n${F}\`\nok\n${LEAK}`, `${F}\`md\n${F}\ncode\n${F}\`\nok`],
    ["a fence line with a language, which closes nothing", `${F}\na\n${F}js\nb\n${F}\nok\n${LEAK}`, `${F}\na\n${F}js\nb\n${F}\nok`],
    ["a code block never closed", `${F}\ncode\n${LEAK}`, `${F}\ncode`],
    ["a code block closed by a shorter fence only", `${F}\`\ncode\n${F}\n${LEAK}`, `${F}\`\ncode\n${F}`],
    ["a fence closed at another indent, then a second one", `a\n\n  ${F}\n  b\n${F}\n${LEAK}\n  ${F}`, `a\n\n  ${F}\n  b\n${F}\n\n  ${F}`],
    ["a leak that leaves the list item its code block is in", `- a\n  ${F}\n${LEAK}\n  ${F}`, `- a\n  ${F}\n\n  ${F}`],
    ["a leak that leaves the quote its code block is in", `> ${F}\n${LEAK}\n> ${F}`, `> ${F}\n\n> ${F}`],
    ["a fence that opens nothing in a paragraph", `a\n    ~~~\n    ${LEAK}\n    ~~~`, "a\n    ~~~\n    \n    ~~~"],
    ["a fence that opens nothing in raw HTML", `<div>\n${F}\n\n${LEAK}\n${F}`, `<div>\n${F}\n\n\n${F}`],
    ["a fence closed at another indent in a quote written without spaces", `>~~~~\n>${LEAK}\n>    ~~~~\n>${LEAK}\n>~~~~`, ">~~~~\n>\n>    ~~~~\n>\n>~~~~"],
    ["a fence that opens nothing under a list item's own text", `1. a\n   3) ~~~\n      ${LEAK}\n      ~~~`, "1. a\n   3) ~~~\n      \n      ~~~"],
    ["a fence after a removed message, in the middle of its paragraph", `a <SYSTEM_MESSAGE>\nx</SYSTEM_MESSAGE>\n    ~~~\n    ${LEAK}\n    ~~~`, "a \n    ~~~\n    \n    ~~~"],
    ["a leak in a quote", `> cité\n> ${LEAK}\n\nok`, "> cité\n> \n\nok"],
    ["a leak in a list item", `- un\n- ${LEAK}\n- deux`, "- un\n- \n- deux"],
    ["a leak that names its tag twice", `The following is a <SYSTEM_MESSAGE> x\n${LEAK}\nok`, "ok"],
    ["a message opened in a code block and closed after it", `Rapport :\n${F}\n<SYSTEM_MESSAGE>\nexit code 0\n${F}\ninternal\n</SYSTEM_MESSAGE>\nFini.`, `Rapport :\n${F}\n\nFini.`],
    ["a message in a code block, itself holding one", `${F}\n<SYSTEM_MESSAGE>\n${F}\nlog\n${F}\ninternal\n</SYSTEM_MESSAGE>\n${F}\nFini.`, `${F}\n\n${F}\nFini.`],
    ["a message cut by its code block, holding another one", `${F}\n<SYSTEM_MESSAGE>\n${F}\ninternal ${LEAK}\n</SYSTEM_MESSAGE>\nFini.`, `${F}\n\n\nFini.`],
  ])("strips %s", (_name, text, shown) => {
    expect(stripLeakedSystemHarnessMessages(text)).toBe(shown);
  });

  it.each([
    ["the next line starts another preamble", `The following is a ${LEAK} Bonjour.\nThe following is a ${LEAK}\nok`, "Bonjour.\n\nok"],
    ["the next line starts a message", `The following is a ${LEAK} Bonjour.\n${LEAK}\nok`, "Bonjour.\n\nok"],
    ["the message has no preamble", `${LEAK} Bonjour.\nThe following is a <SYSTEM_MESSAGE> x\n${LEAK}\nok`, "Bonjour.\n\nok"],
  ])("keeps the reply written on the line of a closed message when %s", (_name, text, shown) => {
    expect(stripLeakedSystemHarnessMessages(text)).toBe(shown);
  });

  it("keeps a whole quoted message when a stray closing tag comes later", () => {
    const quote = `${F}\n${LEAK}\n${F}\nC'est tout.`;
    expect(stripLeakedSystemHarnessMessages(`${quote}</SYSTEM_MESSAGE>`)).toBe(quote);
  });

  it("keeps a quoted opening tag and the reply after it, a later leak removed", () => {
    const quote = `${F}\nThe following is a <SYSTEM_MESSAGE> x\n<SYSTEM_MESSAGE>\n${F}\nC'est tout.`;
    expect(stripLeakedSystemHarnessMessages(`${quote}\nThe following is a <SYSTEM_MESSAGE> y\n${LEAK}`)).toBe(quote);
  });

  it("shows nothing of a message cut by a code block while it is being written", () => {
    const text = `Rapport :\n${F}\n<SYSTEM_MESSAGE>\nexit code 0\n${F}\ninternal\n</SYSTEM_MESSAGE>`;
    for (let length = text.indexOf("GE>") + 3; length <= text.length; length++) {
      expect(stripLeakedSystemHarnessMessages(text.slice(0, length), { writing: true })).toBe(`Rapport :\n${F}`);
    }
  });

  it.each([
    ["in a list item", `1. Vois :\n\n   ${F}\n   ${LEAK}\n   ${F}`],
    ["right after a list marker", `- ${F}\n  ${LEAK}\n\n  fin\n  ${F}`],
    ["in a quote", `> ${F}\n> ${LEAK}\n>\n> ${F}`],
    ["in a longer fence that holds a shorter one", `${F}\`md\n${F}\n${LEAK}\n${F}\n${F}\``],
    ["in a tilde fence", `~~~ log\n${LEAK}\n~~~~`],
  ])("keeps a message quoted in a code block %s, and what follows", (_name, block) => {
    expect(stripLeakedSystemHarnessMessages(`${block}\n\nC'est tout.`)).toBe(`${block}\n\nC'est tout.`);
    expect(isPureLeakedSystemHarnessMessage(block)).toBe(false);
  });
});

describe("a fence left behind by the first of two notices", () => {
  for (const [name, eol] of [["LF", "\n"], ["CRLF", "\r\n"]] as const) {
    it.each([
      ["next line", "\n"],
      ["trailing space", " \n"],
      ["blank line", "\n\n"],
      ["log line", "\nend of log\n"],
      ["same-line reply", " continued\n"],
    ])(`${name} with %s`, (_, gap) => {
      const first = `<SYSTEM_MESSAGE>\n${F}\nexit code 0\n</SYSTEM_MESSAGE>`;
      const second = "<SYSTEM_MESSAGE>\nINTERNAL\n</SYSTEM_MESSAGE>";
      const text = `Report:\n\n${first}${gap}${F}\n\n${second}\n\nCommand:\n\n${F}\nnpm test\n${F}\n\nDone.`.replaceAll("\n", eol);
      const shown = stripLeakedSystemHarnessMessages(text);
      expect(shown).not.toMatch(/SYSTEM_|INTERNAL|exit code/);
      expect(shown).toMatch(/Report:.*Command:.*npm test.*Done\./s);
      if (gap === "\n") expect(shown.split(F)).toHaveLength(3);
      for (let i = 1; i <= text.length; i++) {
        const prefix = stripLeakedSystemHarnessMessages(text.slice(0, i), { writing: true });
        expect(prefix).not.toMatch(/<|INTERNAL|exit code/);
      }
    });
  }

  it("holds only the last possible tag after a comparison", () => {
    const text = "a < b <SYSTEM_M";
    expect(stripLeakedSystemHarnessMessages(text, { writing: true })).toBe("a < b");
    expect(stripLeakedSystemHarnessMessages(text + "x", { writing: true })).toBe(text + "x");
  });
});
