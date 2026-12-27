import { describe, expect, it } from "vitest";

import { checkTeamsWebhookUrl } from "./teams-webhook.ts";

// Fake addresses in the shapes Teams hands out.
const LOGIC = "https://prod-12.westus.logic.azure.com:443/workflows/0123456789abcdef/triggers/manual/paths/invoke?api-version=2016-06-01&sp=%2Ftriggers%2Fmanual%2Frun&sv=1.0&sig=FAKEsignature";
const PLATFORM = "https://default00000000000000000000000000.00.environment.api.powerplatform.com:443/powerautomate/automations/direct/workflows/0123456789abcdef/triggers/manual/paths/invoke?api-version=1&sig=FAKEsignature";

describe("checkTeamsWebhookUrl", () => {
  it("accepts a Teams Workflows address, trimmed", () => {
    for (const address of [LOGIC, PLATFORM]) {
      const checked = checkTeamsWebhookUrl(`  ${address}\n`);
      expect(checked.ok).toBe(true);
    }
  });

  it.each([
    ["", "empty"],
    ["not an address", "notUrl"],
    ["http://prod-12.westus.logic.azure.com/workflows/a?sig=x", "notHttps"],
    ["https://hooks.example.com/workflows/a?sig=x", "host"],
    ["https://logic.azure.com.example.com/workflows/a?sig=x", "host"],
    ["https://evillogic.azure.com/workflows/a?sig=x", "host"],
    ["https://127.0.0.1/workflows/a?sig=x", "host"],
    ["https://user:pw@prod-12.westus.logic.azure.com/workflows/a?sig=x", "host"],
    ["https://prod-12.westus.logic.azure.com:8443/workflows/a?sig=x", "host"],
    ["https://contoso.webhook.office.com/webhookb2/aaa@bbb/IncomingWebhook/ccc/ddd", "retired"],
    ["https://outlook.office.com/webhook/aaa", "retired"],
    ["https://prod-12.westus.logic.azure.com/", "incomplete"],
    ["https://prod-12.westus.logic.azure.com/workflows/a/triggers/manual/paths/invoke", "incomplete"],
  ])("refuses %s (%s)", (address, reason) => {
    expect(checkTeamsWebhookUrl(address)).toEqual({ ok: false, reason });
  });
});
