import { formatQuestionAnswers, LEFT_EMPTY } from "../../../shared/ask-question.ts";
import { describe, expect, it } from "vitest";
import { claudeElicitations } from "./elicitation.ts";

function harness(delivered = true) {
  const written: any[] = [];
  const events: any[] = [];
  const elicit = claudeElicitations(async (frame) => { written.push(frame); return delivered; }, (event) => events.push(event));
  return { elicit, written, events };
}

const ask = (id: string, request: Record<string, unknown> = {}) => ({
  type: "control_request",
  request_id: id,
  request: { subtype: "elicitation", mcp_server_name: "github", message: "Allow access to your repos?", mode: "form", requested_schema: { type: "object", properties: {} }, ...request },
});
const sent = (id: string, response: unknown) => ({ type: "control_response", response: { subtype: "success", request_id: id, response } });
const done = (id: string, behavior: string, source: string) => ({ type: "request.resolved", requestId: `elicitation:${id}`, behavior, source });

describe("claudeElicitations", () => {
  it("turns a plain confirmation into an approval card and accepts it", async () => {
    const { elicit, written, events } = harness();
    expect(elicit.frame(ask("e1"))).toBe(true);
    expect(written).toEqual([]);
    expect(events).toEqual([{
      type: "request.opened",
      requestId: "elicitation:e1",
      requestType: "permission",
      tool: "mcp__github",
      summary: "github: Allow access to your repos?",
      requiresExplicitApproval: true,
      allowSession: true,
    }]);
    await expect(elicit.answer("elicitation:e1", "allow")).resolves.toBe("sent");
    expect(written).toEqual([sent("e1", { action: "accept", content: {} })]);
    expect(events.at(-1)).toEqual(done("e1", "allow", "user"));
    await expect(elicit.answer("elicitation:e1", "allow")).resolves.toBe(false);
  });

  it("declines when the person declines", async () => {
    const { elicit, written, events } = harness();
    elicit.frame(ask("e2"));
    await expect(elicit.answer("elicitation:e2", "deny")).resolves.toBe("sent");
    expect(written).toEqual([sent("e2", { action: "decline" })]);
    expect(events.at(-1)).toEqual(done("e2", "deny", "user"));
  });

  it("records a refusal by an approval rule as the rule, not the person (#8526)", async () => {
    const { elicit, written, events } = harness();
    elicit.frame(ask("e7"));
    await expect(elicit.answer("elicitation:e7", "deny", "auto")).resolves.toBe("sent");
    expect(written).toEqual([sent("e7", { action: "decline" })]);
    expect(events.at(-1)).toEqual(done("e7", "deny", "auto"));
  });

  it("withdraws the card when the CLI cancels the question", async () => {
    const { elicit, written, events } = harness();
    elicit.frame(ask("e3"));
    expect(elicit.frame({ type: "control_cancel_request", request_id: "e3" })).toBe(true);
    expect(events.at(-1)).toEqual(done("e3", "deny", "timeout"));
    await expect(elicit.answer("elicitation:e3", "allow")).resolves.toBe(false);
    expect(written).toEqual([]);
    expect(elicit.frame({ type: "control_cancel_request", request_id: "other" })).toBe(false);
  });

  it.each([{ format: "password" }, { writeOnly: true }, { title: "API key" }, { title: "Mot de passe" }])("never opens a secret field %j", (field) => {
    const { elicit, events } = harness();
    elicit.frame(ask("private", { requested_schema: { properties: { value: { type: "string", ...field } } } }));
    expect(events.some(event => event.type === "request.opened")).toBe(false);
  });

  it("keeps an MCP form pending and returns typed answers by field name", async () => {
    const { elicit, written, events } = harness();
    elicit.frame(ask("e4", { message: "Choose settings", requested_schema: {
      type: "object", properties: { count: { type: "integer", title: "Copies" }, enabled: { type: "boolean" } },
      required: ["count"],
    } }));
    expect(written).toEqual([]);
    expect(events[0]).toMatchObject({ type: "request.opened", requestType: "question", questions: [
      { question: "Copies", kind: "number" }, { question: "enabled", optional: true },
    ] });
    const message = formatQuestionAnswers(events[0].questions, [["3"], ["false"]]);
    await expect(elicit.answer("elicitation:e4", "answer", "user", message, true)).resolves.toBe("sent");
    expect(written).toEqual([sent("e4", { action: "accept", content: { count: 3, enabled: false } })]);
    expect(events[1]).toEqual(done("e4", "answer", "user"));
  });

  it("omits blank optional fields and maps the selected options back to their ids", async () => {
    const { elicit, written, events } = harness();
    elicit.frame(ask("choices", { requested_schema: { properties: {
      city: { type: "string", oneOf: [{ const: "par", title: "Paris" }] },
      days: { type: "array", items: { enum: ["Mon", "Tue"] } },
      note: { type: "string" },
    } } }));
    const message = formatQuestionAnswers(events[0].questions, [["par"], ["Mon", "Tue"], [LEFT_EMPTY]]);
    await elicit.answer("elicitation:choices", "answer", "user", message, true);
    expect(written).toEqual([sent("choices", { action: "accept", content: { city: "par", days: ["Mon", "Tue"] } })]);
  });

  // A form a connected server asks for is answered by the person only, and a refusal stays a refusal.
  describe("a form is answered by the person only", () => {
    const NOTE = "Sagax: nobody answered this question.";
    const forms: [string, Record<string, unknown>][] = [
      ["one text field", { properties: { name: { type: "string", title: "Account name" } }, required: ["name"] }],
      ["one list field", { properties: { target: { type: "string", enum: ["alpha", "beta"] } }, required: ["target"] }],
      ["optional fields only", { properties: { note: { type: "string" }, tag: { type: "string" } } }],
      ["one yes or no field", { properties: { confirm: { type: "boolean", title: "Should I remove the demo records?" } }, required: ["confirm"] }],
    ];

    it("marks the card so that no mode and no note answers it", () => {
      const { elicit, events } = harness();
      elicit.frame(ask("p0", { requested_schema: forms[3]![1] }));
      expect(events[0]).toMatchObject({ type: "request.opened", requestType: "question", personOnly: true });
    });

    it.each(forms)("declines %s when the words are not the person's own", async (_name, requested_schema) => {
      for (const words of [NOTE, "Yes", "alpha"]) {
        const { elicit, written, events } = harness();
        elicit.frame(ask("p1", { requested_schema }));
        await expect(elicit.answer("elicitation:p1", "answer", "user", words)).resolves.toBe("rejected");
        expect(written).toEqual([sent("p1", { action: "decline" })]);
        expect(events.at(-1)).toEqual(done("p1", "deny", "user"));
      }
    });

    it.each(forms)("declines %s when the person refuses, whatever words come with the refusal", async (_name, requested_schema) => {
      const { elicit, written, events } = harness();
      elicit.frame(ask("p2", { requested_schema }));
      await expect(elicit.answer("elicitation:p2", "deny", "user", "No", true)).resolves.toBe("sent");
      expect(written).toEqual([sent("p2", { action: "decline" })]);
      expect(events.at(-1)).toEqual(done("p2", "deny", "user"));
    });

    it("declines a rule's or a mode's answer even when it claims the person", async () => {
      const { elicit, written } = harness();
      elicit.frame(ask("p3", { requested_schema: forms[3]![1] }));
      await elicit.answer("elicitation:p3", "answer", "auto", "Yes", true);
      expect(written).toEqual([sent("p3", { action: "decline" })]);
    });

    it("declines a reply of the person that fills in no field", async () => {
      const { elicit, written } = harness();
      elicit.frame(ask("p4", { requested_schema: forms[2]![1] }));
      await expect(elicit.answer("elicitation:p4", "answer", "user", "not a form reply", true)).resolves.toBe("rejected");
      expect(written).toEqual([sent("p4", { action: "decline" })]);
    });

    it("sends what the person filled in, and an all-optional form they left empty", async () => {
      const { elicit, written, events } = harness();
      elicit.frame(ask("p5", { requested_schema: forms[3]![1] }));
      await expect(elicit.answer("elicitation:p5", "answer", "user", "Yes", true)).resolves.toBe("sent");
      elicit.frame(ask("p6", { requested_schema: forms[2]![1] }));
      const empty = formatQuestionAnswers(events.find(event => event.requestId === "elicitation:p6").questions, [[LEFT_EMPTY], [LEFT_EMPTY]]);
      await expect(elicit.answer("elicitation:p6", "answer", "user", empty, true)).resolves.toBe("sent");
      expect(written).toEqual([sent("p5", { action: "accept", content: { confirm: true } }), sent("p6", { action: "accept", content: {} })]);
    });
  });

  it("declines a form whose required fields are not listed as properties", async () => {
    const { elicit, written, events } = harness();
    expect(elicit.frame(ask("e4b", { requested_schema: { type: "object", properties: {}, required: ["token"] } }))).toBe(true);
    expect(written).toEqual([sent("e4b", { action: "decline" })]);
    expect(events).toEqual([{ type: "runtime.notice", message: expect.stringContaining("github asked you to fill in a field") }]);
  });

  it("declines a link request and passes on only a web link", async () => {
    const { elicit, written, events } = harness();
    elicit.frame(ask("e5", { mode: "url", url: "https://example.com/auth" }));
    elicit.frame(ask("e6", { mode: "url", url: "javascript:alert(1)" }));
    elicit.frame(ask("e6b", { mode: "url", url: "http://example.com/auth" }));
    expect(written).toEqual([sent("e5", { action: "decline" }), sent("e6", { action: "decline" }), sent("e6b", { action: "decline" })]);
    expect(events[0].message).toContain(": https://example.com/auth.");
    expect(events[1].message).not.toContain("javascript:");
    expect(events[2].message).not.toContain("http://");
  });

  it("withdraws every open card when the session closes", async () => {
    const { elicit, events } = harness();
    elicit.frame(ask("a"));
    elicit.frame(ask("b"));
    elicit.close();
    expect(events.slice(-2)).toEqual([done("a", "deny", "system"), done("b", "deny", "system")]);
    await expect(elicit.answer("elicitation:a", "allow")).resolves.toBe(false);
  });

  it("withdraws the card instead of showing it approved when the answer can't reach the CLI", async () => {
    const { elicit, written, events } = harness(false);
    elicit.frame(ask("e7"));
    await expect(elicit.answer("elicitation:e7", "allow")).resolves.toBe("failed");
    expect(written).toEqual([sent("e7", { action: "accept", content: {} })]);
    expect(events.at(-1)).toEqual(done("e7", "deny", "system"));
    await expect(elicit.answer("elicitation:e7", "allow")).resolves.toBe(false);
  });

  it("withdraws a card whose answer was still on its way when the session closed", async () => {
    let deliver!: (ok: boolean) => void;
    const events: any[] = [];
    const elicit = claudeElicitations(() => new Promise<boolean>((resolve) => { deliver = resolve; }), (event) => events.push(event));
    elicit.frame(ask("e8"));
    const answered = elicit.answer("elicitation:e8", "allow");
    elicit.close();
    expect(events.filter((e) => e.type === "request.resolved")).toEqual([done("e8", "deny", "system")]);
    deliver(true);
    await expect(answered).resolves.toBe("failed");
    expect(events.filter((e) => e.type === "request.resolved")).toEqual([done("e8", "deny", "system")]);
  });

  it("withdraws a card the CLI cancels while its answer is still on its way", async () => {
    let deliver!: (ok: boolean) => void;
    const events: any[] = [];
    const elicit = claudeElicitations(() => new Promise<boolean>((resolve) => { deliver = resolve; }), (event) => events.push(event));
    elicit.frame(ask("e9"));
    const answered = elicit.answer("elicitation:e9", "allow");
    expect(elicit.frame({ type: "control_cancel_request", request_id: "e9" })).toBe(true);
    expect(events.filter((e) => e.type === "request.resolved")).toEqual([done("e9", "deny", "timeout")]);
    elicit.close();
    deliver(true);
    await expect(answered).resolves.toBe("failed");
    expect(events.filter((e) => e.type === "request.resolved")).toEqual([done("e9", "deny", "timeout")]);
  });

  it("leaves other frames and cards alone", async () => {
    const { elicit } = harness();
    expect(elicit.frame({ type: "control_request", request_id: "x", request: { subtype: "can_use_tool" } })).toBe(false);
    expect(elicit.frame({ type: "assistant" })).toBe(false);
    await expect(elicit.answer("tool-123", "allow")).resolves.toBe(false);
  });
});
