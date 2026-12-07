import { describe, expect, it } from "vitest";

import { pageCapabilitiesOf } from "../../../shared/page-capabilities.ts";
import { RECORDS_ADDED, RECORDS_ROWS, recordsPageHtml } from "./records.ts";

describe("Records sample page", () => {
  it("shows three invented rows and declares its collection", () => {
    const html = recordsPageHtml();
    for (const row of RECORDS_ROWS) {
      expect(html).toContain(row.place);
      expect(html).toContain(row.note);
    }
    expect(html).not.toContain(RECORDS_ADDED.place);
    expect(html).toContain("light-dark(");
    expect(html).toContain('type="button"');
    expect(html).toContain("@media (max-width: 640px)");
    expect(pageCapabilitiesOf(html)?.store?.rows).toEqual({ write: "owner", scope: "shared" });
  });
});
