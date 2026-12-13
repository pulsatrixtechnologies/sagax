import { expect, it } from "vitest";
import { createConnectorSetupStore } from "./connectorSetupStore.ts";

// A verified connection resolves its own earlier notice, not a separate decision.
it("settles only matching routine notices when the connector is verified", () => {
  const card = (text: string) => ({ kind: "failure", items: [{ text }], routineRunId: "scan" });
  const rows = [
    { id: "setup" },
    ...["Nimbus disconnected", "Connect Nimbus?", "Nimbusbox unavailable", "Nimbus and Outlook disconnected", "Nimbus report ready"]
      .map((text, i) => ({ id: String(i), kind: "routine.run", attention: card(text) })),
  ];
  const changed: string[] = [];
  const store = {
    messagesFor: () => rows,
    patchMessage: (_thread: string, id: string, patch: { attention?: { handledAt?: number } }) => {
      if (patch.attention?.handledAt) changed.push(id);
    },
  };
  const setup = createConnectorSetupStore(() => ({ store }))();
  const view = { connector: "nimbus", label: "Nimbus", owner: "demo" };
  setup.patch("chat", "setup", { ...view, status: "pending" });
  expect(changed).toEqual([]);
  setup.patch("chat", "setup", { ...view, status: "connected" });
  expect(changed).toEqual(["0"]);
});
