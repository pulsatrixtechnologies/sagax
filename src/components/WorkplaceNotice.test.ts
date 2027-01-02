import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { ComposerNotices } from "./Composer.tsx-parts/ComposerNotices";
import { ComposerNoticeBand } from "./WorkplaceNotice";

describe("composer-slot notices", () => {
  const html = renderToStaticMarkup(createElement(ComposerNoticeBand, null, createElement("div", { role: "status" }, "Bots work on your computer.")));

  it("restores pointer input for both failed-send actions inside the click-through dock", () => {
    const failed = renderToStaticMarkup(createElement(ComposerNotices, {
      draftId: "draft",
      failedSends: [{ id: "failed", sendId: "send", threadId: "thread", text: "Hello", requestText: "Hello", offline: true, serverDown: true }],
      onRetryFailed: () => {},
    }));
    expect(failed.match(/<button /g)).toHaveLength(2);
    expect(failed.match(/^<div[^>]*>/)?.[0]).toContain("pointer-events-auto");
  });

  it("sit in normal flow (no absolute or fixed positioning on the block)", () => {
    const root = html.match(/^<div[^>]*>/)![0];
    expect(root).toContain("data-composer-notice-band");
    expect(root).toContain("relative");
    expect(root).not.toMatch(/\b(absolute|fixed|sticky)\b/);
    expect(root).toContain("pb-2");
  });

  it("carry an opaque full-bleed app ground behind the text so messages never show through", () => {
    expect(html).toMatch(/aria-hidden="true"[^>]*class="[^"]*bg-app/);
    expect(html).toContain("-left-[50vw]");
    expect(html).toContain("inset-y-0");
    expect(html).toContain("Bots work on your computer.");
  });
});
