// The agents tools a shipped prompt text tells a bot to call by name
// (D-20261209-059). A short tool list (drivers/openai-chat-tool-list.ts)
// keeps them listed: a bot is never told to call a tool it is not shown.
// The names are read in the prompt texts themselves, so a sentence added to
// a prompt keeps its tool listed with no second list to maintain.
import { publicReceptionPrompt } from "../bots/public-reception.ts";
import { everyAgentToolName } from "../drivers/agents-catalog.ts";
import * as systemPrompt from "../system-prompt.ts";
import { namedIn, namedTokens } from "../tools/tool-keep.ts";
import { promptReferenceTexts } from "./prompt-references.ts";

const COMPUTERS = ["vm-private", "vm-shared", "box", "vps", "local"] as const;

/** Every shipped text a turn's prompt is built from: the sections of the
 * system prompt, the guides a `prompt:` route answers with and the short
 * form a turn carries in their place, and the words of a public reception
 * turn. The person's own lines (soul, rules, memory, skills) are not here. */
export function shippedPromptTexts(): string[] {
  return [
    ...Object.values(systemPrompt).filter((value): value is string => typeof value === "string"),
    ...COMPUTERS.flatMap((kind) => [systemPrompt.computerPrompt(kind), systemPrompt.longCommandsPrompt(kind)]),
    systemPrompt.cloudHomePrompt(true), systemPrompt.cloudHomePrompt(false),
    ...promptReferenceTexts(),
    publicReceptionPrompt({ key: "", data: "", shown: "", caller: "", reason: "" }, "en"),
  ];
}

let named: ReadonlySet<string> | undefined;

/** The agents tools those texts name, read the way a session's kept tools
 * are (tool-keep.ts namedIn): a compound name as it is, a one-word name
 * (`claim`, `identity`) only when written as code, since it is also an
 * ordinary word of these texts. */
export function promptNamedTools(): ReadonlySet<string> {
  if (!named) {
    const tokens = namedTokens(shippedPromptTexts());
    named = new Set([...everyAgentToolName()].filter((name) => namedIn(`agents/${name}`, tokens)).sort());
  }
  return named;
}
