import { expect, it } from "vitest";
import { launchVerificationServer } from "../../scripts/verification-server.ts";

it("keeps built-in memory across two bot settings pages without a linked notebook", async () => {
  const fixture = await launchVerificationServer(process.env);
  try {
    for (const name of ["Fern", "Ivy"]) {
      const created = await fetch(fixture.info.url + "/api/bots", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name }),
      });
      expect(created.status).toBe(201);
      const { bot } = await created.json() as { bot: { id: string } };
      const url = fixture.info.url + "/api/bots/" + bot.id + "/memory/source";
      for (const external of [undefined, true, false, undefined]) {
        const result = await fetch(url, external === undefined ? {} : {
          method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ external }),
        });
        expect(result.status).toBe(200);
        expect(await result.json()).toEqual({ name: null, external: false, failed: false });
      }
    }
  } finally { await fixture.close(); }
}, 180_000);
