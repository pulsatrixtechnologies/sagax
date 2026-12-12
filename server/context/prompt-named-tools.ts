// The agents tools a turn's prompt tells a bot to call by name
// (D-20261209-059). A short tool list (drivers/openai-chat-tool-list.ts)
// keeps them listed: a bot is never told to call a tool it is not shown.
// The names are read in the text the turn itself sends, whatever file wrote
// it (a shipped section, the phone-call instruction, the person's own
// lines), so no list of prompt sources is kept anywhere. One text is read at
// its source: a guide a `prompt:` route answers with reaches the bot in the
// middle of a turn, as a tool result no turn carries.
import type { SendTurnInput } from "../contracts.ts";
import { everyAgentToolName } from "../drivers/agents-catalog.ts";
import { promptHalves } from "../drivers/prompt-split.ts";
import { namedIn, namedTokens } from "../tools/tool-keep.ts";
import { promptReferenceTexts } from "./prompt-references.ts";

/** The agents tools some texts name, read the way a session's kept tools
 * are (tool-keep.ts namedIn): a compound name as it is, a one-word name
 * (`claim`, `identity`) only when written as code, since it is also an
 * ordinary word of these texts. */
export function agentToolsNamedIn(texts: Iterable<string>): string[] {
  const tokens = namedTokens(texts);
  return [...everyAgentToolName()].filter((name) => namedIn(`agents/${name}`, tokens)).sort();
}

/** The prompt text a chat turn sends (openai-chat.ts messagesFor): its
 * system message, the half that rides a user message (the phone-call
 * instruction, a routine's, the memory) and the turn's own words. */
export function turnPromptTexts(turn: Pick<SendTurnInput, "system" | "systemStable" | "systemVolatile" | "text">): string[] {
  const halves = promptHalves(turn);
  return [halves.stable ?? turn.system ?? "", halves.volatile, turn.text];
}

let guides: ReadonlySet<string> | undefined;

/** The tools named by the guides a `prompt:` route answers with and by the
 * short forms that ride in their place (prompt-references.ts, the one
 * registry such a route reads). */
export function guideNamedTools(): ReadonlySet<string> {
  guides ??= new Set(agentToolsNamedIn(promptReferenceTexts()));
  return guides;
}
