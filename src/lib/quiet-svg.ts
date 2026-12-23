// A diagram's SVG without what would load by being drawn. Mermaid's strict
// mode takes scripts out, not pictures: a label's <img>, an image shape, a
// `themeCSS` rule each name an address, and mounting the SVG requests it.
// What stays: the drawing, its text, its links (a click), and references
// inside the SVG itself (`#id`, data:).

const LOCAL = /^\s*(?:#|data:)/i;
/** Attributes that are an address the browser loads by itself. */
const ADDRESSES = new Set(["src", "srcset", "poster", "background", "data", "href", "xlink:href", "action", "formaction", "ping", "imagesrcset", "lowsrc"]);
/** Elements that load or rewrite an address, and draw nothing of a diagram. */
const LOADERS = "link, meta, base, iframe, frame, object, embed, script, animate, set";
/** What still reaches outside once the `url()` that do not are set aside: another url(), a sheet, an image function, any `//host`. */
const REACHES = /@import|\burl\s*\(|\bsrc\s*\(|image-set\s*\(|\bimage\s*\(|cross-fade\s*\(|\/\//i;
const LOCAL_URL = /\burl\(\s*(?:"(?:#|data:)[^"]*"|'(?:#|data:)[^']*'|(?:#|data:)[^)"']*)\s*\)/gi;

/** CSS as the browser reads it: comments gone, escapes (`\75rl(`) resolved. */
function plainCss(css: string): string {
  return css.replace(/\/\*[\s\S]*?(?:\*\/|$)/g, " ")
    .replace(/\\(?:([0-9a-f]{1,6})\s?|\r?\n|([\s\S]))/gi, (_all, hex?: string, char?: string) => {
      const code = hex ? Number.parseInt(hex, 16) : 0;
      return hex ? (code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "�") : char ?? "";
    });
}

const reaches = (css: string) => REACHES.test(plainCss(css).replace(LOCAL_URL, ""));

/** A sheet without its rules that reach outside; the whole sheet when they cannot be told apart. */
export function quietSheet(css: string): string {
  if (!reaches(css)) return css;
  const kept = plainCss(css).replace(/@import[^;]*;?/gi, "").replace(/[^{};]+(?=[;}]|$)/g, (part) => (reaches(part) ? "" : part));
  return reaches(kept) ? "" : kept;
}

/** The SVG to draw, and whether something from outside was taken out of it. */
export function quietSvg(svg: string): { svg: string; outside: boolean } {
  // the parser that reads it when it is mounted, in a document that loads nothing
  const page = new DOMParser().parseFromString(svg, "text/html");
  let outside = false;
  for (const node of page.querySelectorAll(LOADERS)) {
    node.remove();
    outside = true;
  }
  for (const node of page.querySelectorAll("*")) {
    if (node.localName === "style") {
      const sheet = quietSheet(node.textContent ?? "");
      if (sheet !== node.textContent) {
        node.textContent = sheet;
        outside = true;
      }
    }
    for (const name of node.getAttributeNames()) {
      const value = node.getAttribute(name) ?? "";
      const attribute = name.toLowerCase();
      const link = node.localName === "a" && attribute.endsWith("href");
      const loads = ADDRESSES.has(attribute) ? !link && value.trim() !== "" && !LOCAL.test(value)
        : attribute === "style" ? reaches(value) : /url\s*\(/i.test(plainCss(value).replace(LOCAL_URL, ""));
      if (!loads) continue;
      node.removeAttribute(name);
      outside = true;
    }
  }
  return outside ? { svg: page.body.innerHTML, outside } : { svg, outside };
}
