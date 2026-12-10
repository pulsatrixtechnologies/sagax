// The quiz card is read on demand (shared/widget-presentations.ts): the loaded
// show_widget description only lists its name, the registry carries the shape
// with every limit the validator applies, and a wrong call is refused with what
// is wrong, the shape and where the full help is read.
import { describe, expect, it, vi } from "vitest";

import { systemPromptReference } from "../context/prompt-references.ts";
import { WIDGET_LIMITS } from "../../shared/widget-limits.ts";
import { WIDGET_PRESENTATIONS, WIDGET_PRESENTATION_HELP_ID, WIDGET_PRESENTATION_POINTER } from "../../shared/widget-presentations.ts";
import { QUIZ_LIMITS } from "../../shared/widget-quiz.ts";
import { callFromRefusal } from "../testing/widget-shape-model.ts";
import { callTool, type ToolCallContext } from "./agents-call.ts";
import { availableTools, type CatalogProfile } from "./agents-catalog.ts";
import type { HarnessClient } from "./agents-client.ts";

const PROFILE: CatalogProfile = { externalRuntime: false, coordinating: false, ownThreadCreation: false, skillAuthoring: false, sharedComputers: false, voiceNotes: false, cloudHome: false, chief: false, botId: "bot-scout" };
const QUESTION = { question: "Which planet is the largest?", options: ["Mars", "Jupiter"], answer: 1, explanation: "Jupiter is the largest." };

function harness(reply: { ok: boolean; status: number; body: Record<string, unknown> } = { ok: true, status: 201, body: { messageId: "m42" } }) {
  const apiResponse = vi.fn<HarnessClient["apiResponse"]>(async () => reply);
  const context: ToolCallContext = { botId: "bot-scout", threadId: "thread-scout", depth: 0, coordinating: false, externalRuntime: false, sharedComputers: false, client: { api: vi.fn(async () => ({})), apiResponse } };
  return { apiResponse, context };
}

describe("quiz presentation", () => {
  it("is named upfront and fully described on demand", () => {
    const description = availableTools(PROFILE).find((tool) => tool.name === "show_widget")!.description;
    expect(description).toContain("quiz");
    expect(description).not.toContain("questions:[");
    expect(description).not.toContain("the card grades");
    const help = systemPromptReference(`prompt:${WIDGET_PRESENTATION_HELP_ID}`)!;
    expect(help).toContain('{type:"Card",presentation:"quiz",title?,questions:[{question,options,answer,explanation?}]}');
    expect(help).toContain("The card grades each answer itself");
    expect(help).toContain("never repeat the answers in text");
    expect(help).toContain("update_widget is refused");
  });

  it("names in its shape every limit its validator applies", () => {
    const shape = WIDGET_PRESENTATIONS.find((entry) => entry.name === "quiz")!.shape;
    expect(shape).toContain(`1 to ${QUIZ_LIMITS.questions} questions`);
    expect(shape).toContain(`question up to ${QUIZ_LIMITS.question} characters`);
    expect(shape).toContain(`${QUIZ_LIMITS.minOptions} to ${QUIZ_LIMITS.options} texts of up to ${QUIZ_LIMITS.option} characters`);
    expect(shape).toContain("answer the index (from 0) of the right option");
    expect(shape).toContain(`explanation up to ${QUIZ_LIMITS.explanation} characters`);
    expect(shape).toContain(`title up to ${WIDGET_LIMITS.title}`);
  });

  it("accepts a well-formed quiz and refuses a malformed one with the reason, the shape and the pointer", async () => {
    const { context, apiResponse } = harness();
    const ok = await callTool("show_widget", { widget: { type: "Card", presentation: "quiz", title: "Planets", questions: [QUESTION] } }, context);
    expect(ok.isError).toBeUndefined();
    expect(ok.text).toContain("Quiz shown as m42. End the turn now.");
    expect(apiResponse).toHaveBeenCalledTimes(1);
    const bad = await callTool("show_widget", { widget: { type: "Card", presentation: "quiz", questions: [{ ...QUESTION, answer: 5 }] } }, context);
    expect(bad.isError).toBe(true);
    expect(bad.text).toContain("quiz: questions[0].answer must be the index (from 0) of the right option.");
    expect(bad.text).toContain('Shape: {type:"Card",presentation:"quiz"');
    expect(bad.text).toContain(WIDGET_PRESENTATION_POINTER);
    expect(apiResponse).toHaveBeenCalledTimes(1);
    // The refusal alone carries the shape: a bot that never read the help corrects the call in one retry.
    const retry = await callTool("show_widget", { widget: callFromRefusal(bad.text, "quiz") }, context);
    expect(retry.isError).toBeUndefined();
    expect(apiResponse).toHaveBeenCalledTimes(2);
  });

  it("carries the shape on a refusal the server gives (a quiz is fixed once shown)", async () => {
    const { context } = harness({ ok: false, status: 409, body: { error: "A quiz is fixed once shown. Show a new one." } });
    const refused = await callTool("update_widget", { widget_id: "m42", widget: { type: "Card", presentation: "quiz", questions: [QUESTION] } }, context);
    expect(refused.isError).toBe(true);
    expect(refused.text).toContain("A quiz is fixed once shown. Show a new one.");
    expect(refused.text).toContain('Shape: {type:"Card",presentation:"quiz"');
    expect(refused.text).toContain(WIDGET_PRESENTATION_POINTER);
  });
});
