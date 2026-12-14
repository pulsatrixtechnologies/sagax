// The release bundle (its shared chunks, since 0.8.205) can run ApprovalParts
// before the module that defines an icon it names. A risk table built when the
// module loaded kept undefined for "write", and the pending approval above the
// message box, for an action that makes changes, blanked the whole page with
// React error #130. Here lucide-react hands out its icons the way that bundle
// did: undefined while ApprovalParts loads, defined once the app draws.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import type { ApprovalRisk } from "@/lib/approval-describe";

const load = vi.hoisted(() => ({ iconsRan: false }));

vi.mock("lucide-react", async (original) => {
  const real = await original<typeof import("lucide-react")>();
  return new Proxy(real, {
    get: (target, name, receiver) => (load.iconsRan || typeof name !== "string" ? Reflect.get(target, name, receiver) : undefined),
  });
});

const { ApprovalHeading, RiskChip } = await import("./ApprovalParts");
load.iconsRan = true;

describe("an approval's risk mark when the icons loaded after this module", () => {
  it.each<ApprovalRisk>(["read", "write", "execute", "destructive"])("draws the %s icon", (risk) => {
    const html = renderToStaticMarkup(createElement(RiskChip, { risk }));
    expect(html).toContain(`data-risk="${risk}"`);
    expect(html).toContain("<svg");
  });

  it("draws the pending approval's head for an action that makes changes", () => {
    const html = renderToStaticMarkup(createElement(ApprovalHeading, { title: "Edit README.md", summary: "Fix a typo", risk: "write" }));
    expect(html).toContain('data-risk="write"');
    expect(html).toContain("Makes changes");
  });
});
