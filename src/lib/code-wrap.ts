// Break opportunities for inline code: long paths wrap after `/` and `\`,
// instead of one glyph per line when a table cell or bubble is narrow.
// The break is a <wbr> element. A zero-width space would be copied with the
// text and silently break the path or URL.
import { Children, cloneElement, createElement, isValidElement, type ReactElement, type ReactNode } from "react";

const WINDOWS_SEGMENT = /[A-Za-z0-9./\\]/;

/** Break opportunities after path separators. `/` always; `\` only when it
 * starts a Windows path segment (letter, digit, `.`, `/`, `\`), so a LaTeX
 * escape like `\(a\)` stays intact. A string with no separator is returned
 * unchanged. */
export function breakableCodeText(text: string): ReactNode {
  if (!text) return text;
  const parts: ReactNode[] = [];
  let start = 0;
  let marks = 0;
  for (let i = 0; i < text.length; i++) {
    const slash = text[i] === "/";
    const backslash = text[i] === "\\" && i + 1 < text.length && WINDOWS_SEGMENT.test(text[i + 1] ?? "");
    if (!slash && !backslash) continue;
    parts.push(text.slice(start, i + 1));
    parts.push(createElement("wbr", { key: marks }));
    marks += 1;
    start = i + 1;
  }
  if (marks === 0) return text;
  if (start < text.length) parts.push(text.slice(start));
  return parts;
}

/** Walk react-markdown's inline code children and make string leaves wrap
 * at separators. Non-string nodes pass through unchanged. */
export function wrapCodeChildren(children: ReactNode): ReactNode {
  return Children.map(children, (child) => {
    if (typeof child === "string") return breakableCodeText(child);
    if (typeof child === "number") return breakableCodeText(String(child));
    if (Array.isArray(child)) return wrapCodeChildren(child);
    if (isValidElement(child)) {
      const element = child as ReactElement<{ children?: ReactNode }>;
      if (element.props.children == null) return child;
      return cloneElement(element, undefined, wrapCodeChildren(element.props.children));
    }
    return child;
  });
}
