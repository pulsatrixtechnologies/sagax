import { it } from "vitest";
import { stripLeakedSystemHarnessMessages as strip } from "./system-message-guard.ts";

// The generator owns the labels. Greek letters are reply text, ! is private,
// and only the two explicit examples of quoted source may show a tag.
function* samples() {
  let seed = 10559;
  function pick(...values: string[]) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return values[Math.floor((seed / 2 ** 32) * values.length)]!;
  }
  for (let round = 0; round < 750; round++) {
    const name = pick("SYSTEM_MESSAGE", "SYSTEM_NOTIFICATION", "system_message", "system_notification");
    const open = `<${name}>`;
    const close = `</${name}>`;
    const fence = pick("```", "~~~", "````", "~~~~~");
    const code = fence + pick("", "js", " text");
    const notice = open + "!" + close;
    const block = `${code}\nβ\n${fence}`;
    const gap = pick("\n", " \n", "\n\n", "\nβ\n", " β\n");
    const indent = pick("    ", "> ", "- ", "1. ", "7) ", "\t");
    const lead = pick("α", "- α", "3. α", "> α", "    α");
    const bodies = [
      `${open}\n1. ${fence}\n!${close}\n${fence}\n${fence}\n${notice}\n${fence}`,
      notice,
      open + "!",
      open + "!" + notice + close,
      close + notice,
      pick("The following is a ", "Notice: This is a ") + notice,
      "[What Scout did in an earlier turn: tools: !]",
      `${open}\n${fence}\n!${close}\n    ${fence}\n${fence}\n${notice}\n${fence}`,
      `${open}\n${code}\n!\n${fence}\n!${close}`,
      `${code}\n${open}!\n${fence}\n!${close}`,
      `${code} ${open}\n!\n${fence}\n!${close}`,
      `${code}${open}!\n${fence}\n!`,
      `${block}\n${notice}\n${block}`,
      `${indent}${code}\n${open}!\n${indent}${fence}\n!${close}`,
      `${open}\n${code}\n!\n${close}${gap}${fence}\n${notice}\n${block}`,
      `${open}\n${code}\n!\n${close}${gap}${fence}\n${open}!`,
      `${fence}\n${open}\n${fence}\n!\n${fence}\n!${close}\n${fence}`,
      `${code}\n${notice}`,
    ];
    // Indented code followed by a non-initial list number may leave
    // the apparent opening fence in a paragraph.
    yield { text: `    α\n\n7) ${code}\n   ${open}\n   !\n   ${fence}`, quote: "", ordinary: false };
    for (const body of bodies) {
      const end = body.endsWith("!") ? "" : "\nγ";
      yield { text: `${lead}\n${body}${end}`, quote: "", ordinary: false };
    }
    for (const example of [notice, open + "!"]) {
      const quote = `${code}\n${example}\n${fence}`;
      yield { text: `α\n${quote}${example === notice ? "\nγ" : ""}`, quote, ordinary: false };
    }
    const partial = pick(open, close).slice(0, 1 + round % (open.length - 1));
    yield { text: `${lead}\n${block}\nα < β ${partial}xγ`, quote: "", ordinary: true };
  }
}

function check(input: string, expected: string, actual: string) {
  if (actual !== expected) throw new Error(JSON.stringify({ input, expected, actual }));
}

it("keeps replies in order and hides private text at every stream boundary", () => {
  for (const { text, quote, ordinary } of samples()) {
    const final = strip(text);
    for (const nl of ["\n", "\r\n"]) {
      const input = text.replaceAll("\n", nl);
      const quoted = quote.replaceAll("\n", nl);
      check(input, final, strip(input).replaceAll("\r\n", "\n"));
      for (let i = 1; i <= input.length + 1; i++) {
        const writing = i <= input.length;
        const prefix = input.slice(0, i);
        const shown = strip(prefix, { writing });
        if (ordinary) {
          // Every intermediate character after the comparison starts a real
          // tag prefix until the deliberately invalid 'x' releases it.
          const start = input.lastIndexOf("<");
          const held = writing && (i === input.indexOf("<") + 1 || (i > start && i <= input.lastIndexOf("x")));
          check(prefix, (held ? prefix.slice(0, prefix.lastIndexOf("<")) : prefix).trim(), shown);
          continue;
        }
        const visible = quoted && prefix.includes(quoted) && (!writing || quoted.includes("</"));
        if (visible) check(prefix, prefix.trim(), shown);
        else {
          check(prefix, prefix.replace(/[^αβγ]/g, ""), shown.replace(/[^αβγ]/g, ""));
          check(prefix, "", shown.match(/[!<]/)?.[0] ?? "");
        }
      }
    }
  }
}, 10_000);
