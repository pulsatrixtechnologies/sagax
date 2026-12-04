import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { RecordAvatar } from "./RecordBlocks";

it.each([["sm", 11], ["lg", 14]] as const)("uses a unit line height on the %s record avatar", (size, fontSize) => {
  for (const square of [false, true]) {
    const html = renderToStaticMarkup(createElement(RecordAvatar, { name: "Ada Example", size, square }));
    expect(html).toContain(`text-[${fontSize}px]/[1] ${square ? "rounded-lg" : "rounded-full"}"`);
  }
});
