// One rule that goes on after :has() to an element nothing names makes the browser restyle the whole app at every
// change of the page.
//
// Chromium keeps ONE list of "what to look at again" for every :has() of the page: the last parts of all the rules
// written `X:has(…) Y`. When an element inside a container some :has() watches changes, every descendant of that
// container that is on the list is restyled. A `Y` with a class, an id, an attribute or a tag adds that name to the
// list. A `Y` such as `* `, `:not([data-stop])` or `:nth-child(2)` names nothing, so it adds "everything": the
// containers watched here are the app's own row and the page, and each frame of a sidebar mascot is a change.
//
// Measured in headless Chrome on a 500-message conversation, one such rule out of 93: 182,000 elements restyled in
// 1.3 s with the app at rest, 72,000 without it, and 320,000 against 120,000 over 40 steps of scrolling.
//
// A `Y` on a plain tag (#10180) puts every element of that tag in the app on the list: one `X:has(…) div` watches
// every div, so a letter typed or a row scrolled restyles them all. Measured on 0.8.215, headless Chrome: 400,083
// elements restyled in one long scroll with the rules as released, 232,384 without them.
//
// So what follows :has() ends on something it names by class, id or attribute — a tag is not enough.
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { dirname } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = new URL("../../", import.meta.url);
type Node = { type: string; start: number; end: number; [key: string]: unknown };
const require = createRequire(import.meta.url);
const { parse } = require(require.resolve("@babel/parser", { paths: [dirname(require.resolve("@babel/core/package.json"))] })) as {
  parse(code: string, options: object): Node;
};
const files = execFileSync("git", ["ls-files", "src/*.css", "src/**/*.css"], { cwd: ROOT, encoding: "utf8" }).split("\n").filter(Boolean);

// The retro skins still end on tags: their rules restyle the markdown renderer's own DOM (the table and code
// toolbars, the search field's input), which carries no name of its own, and naming it means teaching the renderer.
// When a file below comes clean, drop it here and the test makes that stick.
const GRANDFATHERED = new Map<string, string>([
  ["src/styles/retro98.css", "renderer-drawn markdown and search chrome, no stable name yet"],
  ["src/styles/retro-editions/vista.css", "same markdown and search chrome as retro98.css"],
  ["src/styles/retro-editions/win7.css", "same markdown and search chrome as retro98.css"],
  ["src/styles/retro-editions/win8.css", "same markdown and search chrome as retro98.css"],
  ["src/styles/retro-editions/win81.css", "same markdown and search chrome as retro98.css"],
  ["src/styles/retro-editions/win10.css", "same markdown and search chrome as retro98.css"],
  ["src/styles/retro-editions/win11.css", "same markdown and search chrome as retro98.css"],
  ["src/styles/retro-editions/xp.css", "same markdown and search chrome as retro98.css"],
]);

/** Split on `separators` outside brackets. */
function splitOutside(text: string, separators: RegExp): string[] {
  const parts: string[] = [];
  let depth = 0;
  let from = 0;
  for (let i = 0; i < text.length; i++) {
    const char = text[i]!;
    if (char === "\\") i += 1;
    else if (char === "(" || char === "[") depth += 1;
    else if (char === ")" || char === "]") depth -= 1;
    else if (depth === 0 && separators.test(char)) {
      parts.push(text.slice(from, i));
      from = i + 1;
    }
  }
  return [...parts, text.slice(from)].map((part) => part.trim()).filter(Boolean);
}

/** The argument of the bracket opened at `open`, and where it closes. */
function argument(text: string, open: number): { inner: string; end: number } {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === "(") depth += 1;
    else if (text[i] === ")" && --depth === 0) return { inner: text.slice(open + 1, i), end: i };
  }
  return { inner: text.slice(open + 1), end: text.length };
}

/** Whether a compound names the elements it matches by class, id or attribute, or is :is()/:where() whose every
 * choice does. A plain tag does not count (#10180): it watches the whole tag. What :not() or :has() holds names
 * nothing. */
function named(compound: string): boolean {
  let rest = compound.replace(/\\./g, "_");
  for (let at = rest.search(/:[\w-]+\(/); at >= 0; at = rest.search(/:[\w-]+\(/)) {
    const open = rest.indexOf("(", at);
    const { inner, end } = argument(rest, open);
    if (/^:(?:is|where)$/.test(rest.slice(at, open)) && splitOutside(inner, /,/).every((choice) => named(splitOutside(choice, /[\s>~+]/).at(-1) ?? ""))) return true;
    rest = rest.slice(0, at) + rest.slice(end + 1);
  }
  return /^[.#[]/.test(rest);
}

/** A selector that goes on after a :has() and ends on an element it does not name. */
export function unnamedAfterHas(selector: string): boolean {
  const compounds = splitOutside(selector, /[\s>~+]/);
  const last = compounds.pop() ?? "";
  return compounds.some((compound) => compound.includes(":has(")) && !named(last);
}

/** Every rule of a stylesheet with its nested selectors written out in full. */
export function fullSelectors(css: string): string[] {
  const found: string[] = [];
  const parents: string[][] = [[""]];
  let text = "";
  for (const char of css.replace(/\/\*[\s\S]*?\*\//g, "")) {
    if (char === "{") {
      const head = text.trim();
      const outer = parents.at(-1)!;
      const own = head.startsWith("@") ? outer
        : splitOutside(head, /,/).flatMap((part) => outer.map((parent) => part.includes("&") ? part.replaceAll("&", parent) : `${parent} ${part}`.trim()));
      if (!head.startsWith("@")) found.push(...own);
      parents.push(own);
      text = "";
    } else if (char === "}") {
      parents.pop();
      text = "";
    } else text = char === ";" ? "" : text + char;
  }
  return found;
}

/** The containers that hold the whole app, a whole conversation or the message box: whatever changes in them, :has() asks them again. */
const WHOLE_APP = /\.app-shell-row(?![\w-])|\[data-(?:app-shell|chat-column|approval-column|composer-dock|chat-bottom-edge)[\]=]/;

/** Whether a selector asks one of those containers with :has(). A container named inside :not() is another element. */
export function asksWholeApp(selector: string): boolean {
  return splitOutside(selector, /[\s>~+]/).some((compound) => {
    let own = compound;
    let asks = false;
    for (let at = own.search(/:(?:not|has)\(/); at >= 0; at = own.search(/:(?:not|has)\(/)) {
      const { inner, end } = argument(own, own.indexOf("(", at));
      asks ||= own.startsWith(":has(", at) || inner.includes(":has(");
      own = own.slice(0, at) + own.slice(end + 1);
    }
    return asks && WHOLE_APP.test(own);
  });
}

describe("the containers that hold the app", () => {
  it("are never asked with :has(): the element that carries the fact writes it on them (src/lib/shell-facts.ts)", () => {
    const found = files.flatMap((file) => fullSelectors(readFileSync(new URL(file, ROOT), "utf8")).filter(asksWholeApp).map((selector) => `${file}: ${selector}`));
    expect(found.join("\n")).toBe("");
  });

  it("recognizes the question, nested or negated, and leaves the rest alone", () => {
    for (const rule of [".app-shell-row:has(.a) .b", "[x] ~ .app-shell-row:not(:has(> .a)) .b", "[data-composer-dock]:has(> .a)", "[data-chat-bottom-edge]:has(.a) > .b", "[data-chat-column][data-x]:has(.a)", "[data-approval-column]:has(.a) .b"]) {
      expect(asksWholeApp(rule), rule).toBe(true);
    }
    for (const rule of [".app-shell-row[data-shell-logo] .b", ".app-shell-row [data-a]:has(.b)", "[data-app-shell] > :not(.app-shell-row):has(.b)", "[data-composer-dock-row]:has(.a)"]) {
      expect(asksWholeApp(rule), rule).toBe(false);
    }
    expect(fullSelectors(".app-shell-row { &:has(> .a), &:is(.b) { color: red } }").filter(asksWholeApp)).toEqual([".app-shell-row:has(> .a)"]);
  });

  // The attribute is right only if every element that carries the fact wears its mark, whichever window, page or
  // gallery draws it: the mark finds the container by itself, so wearing it is the whole contract.
  const FACTS: readonly [fact: RegExp, mark: RegExp][] = [
    [/className=[^>]*["\s]content-topbar[\s"]|className=\{SCREEN_PANEL_TOP_ROW\}/, /shellTopbar/],
    [/\sdata-(?:compose-to|page-surface)(?=[\s=>])/, /shellCover/],
    [/\sdata-panel-card=/, /shellPanelCard/],
    [/\sdata-panel-bot=\{/, /shellPanel(?!Card)/],
    [/\sdata-pinned-waiting=/, /dockPinned/],
    [/\sdata-request-text=/, /requestOpen/],
    [/\sdata-chat-header-center=/, /shellCall\[/],
    [/\sdata-sidebar-surface=/, /useShellSidebar\(sidebarRef, /],
  ];

  it("hear of every fact from the element that carries it", () => {
    const sources = execFileSync("git", ["ls-files", "src/**/*.tsx", "business/**/*.tsx"], { cwd: ROOT, encoding: "utf8" }).split("\n")
      .filter((file) => file && !file.endsWith(".test.tsx"));
    const worn = new Map<RegExp, number>();
    const bare: string[] = [];
    for (const file of sources) {
      const text = readFileSync(new URL(file, ROOT), "utf8");
      if (!FACTS.some(([fact]) => fact.test(text))) continue;
      const at = (node: Node) => text.slice(node.start, node.end);
      const visit = (node: Node) => {
        if (node.type === "JSXElement") {
          const { attributes, name } = node.openingElement as { attributes: Node[]; name: Node };
          // only the element's own attributes, comments left out
          const own = ` ${attributes.map(at).join(" ")} `;
          for (const [fact, mark] of FACTS) {
            if (!fact.test(own)) continue;
            worn.set(fact, (worn.get(fact) ?? 0) + 1);
            const ref = own.match(/\sref=\{([^}]*)\}/)?.[1] ?? "";
            const made = text.match(new RegExp(`const ${ref.match(/^\w+$/)?.[0] ?? "-"} = useMarkedRef\\([^;]*;`))?.[0] ?? "";
            // ScreenBar keeps its own ref, so the bar's first part speaks for it
            const child = at(name) === "ScreenBar" ? at(node) : "";
            const hook = String(mark).includes("useShellSidebar") ? text : "";
            if (!mark.test(`${ref} ${made} ${child} ${hook}`)) bare.push(`${file}: <${at(name)}> carries ${fact} without ${mark}`);
          }
        }
        for (const value of Object.values(node)) {
          for (const child of Array.isArray(value) ? value : [value]) if (typeof child?.type === "string") visit(child as Node);
        }
      };
      visit(parse(text, { sourceType: "module", plugins: ["typescript", "jsx"] }));
    }
    expect(bare.join("\n")).toBe("");
    expect(FACTS.filter(([fact]) => !worn.has(fact)).map(String)).toEqual([]);
  }, 60_000);
});

describe("rules that go on after :has()", () => {
  it("end on an element they name", () => {
    const found = files.filter((file) => !GRANDFATHERED.has(file))
      .flatMap((file) => fullSelectors(readFileSync(new URL(file, ROOT), "utf8")).filter(unnamedAfterHas).map((selector) => `${file}: ${selector}`));
    expect(found.join("\n")).toBe("");
  });

  it("the grandfathered files still owe their rename, or come off the list", () => {
    const clean = [...GRANDFATHERED.keys()].filter((file) => !fullSelectors(readFileSync(new URL(file, ROOT), "utf8")).some(unnamedAfterHas));
    expect(clean.join("\n")).toBe("");
  });

  it("catches what names nothing, nested or not, and lets the rest through", () => {
    for (const rule of [".dock:has(> .card) .line > :not([data-stop])", ".dock:has(.card) *", ".dock:has(.card) > :nth-child(2)", ".dock:has(.card) > :is(.a, :hover)", ".dock:has(.card) > div", ".dock:has(.card) :is(button, [data-x])", ".dock:has(.card) button:focus-visible"]) {
      expect(unnamedAfterHas(rule), rule).toBe(true);
    }
    for (const rule of [".dock:has(.card)", ".dock:has(.card) .line", ".dock:has(.card) > [data-row]", ".dock:has(.card) :is([data-a], .b)", ".dock > :has(> .card)", ".line > :not([data-stop])"]) {
      expect(unnamedAfterHas(rule), rule).toBe(false);
    }
    expect(fullSelectors(".a:has(.b) { color: red; > .c { @media print { :not(.d), &:hover { color: blue } } } }"))
      .toEqual([".a:has(.b)", ".a:has(.b) > .c", ".a:has(.b) > .c :not(.d)", ".a:has(.b) > .c:hover"]);
  });
});
