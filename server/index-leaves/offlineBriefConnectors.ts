import { CALL_CONNECTOR_TOOL, isCallConnectorTool } from "../../shared/connector-call.ts";
import { offlineSendRefusal } from "../../shared/send-state.ts";
import { allowsTool } from "../../shared/tool-scope.ts";
import type { ConnectorTurnPlan } from "../connectors/turn-plan.ts";
import { DEF_CALL_CONNECTOR } from "../drivers/agents-tools/connectors.ts";
import type { ChatToolCall } from "../drivers/openai-chat-protocol.ts";
import { personLanguageCode, personWord } from "../people/person-words.ts";
import { callBody, findConnectorCall, runConnectorCall } from "../routes/internal-connectors.ts";

/** Only the local speaker's sign-ins are in this plan. A named organization
 * MCP call never falls through to a personal account with the same name. */
export function offlineBriefConnectors(host: Record<string, any>,
  input: { botId: string; threadId: string; speaker?: unknown }, bot: { toolScope?: unknown }, engine: unknown) {
  const plan: ConnectorTurnPlan | undefined = engine && input.speaker
    ? host.connectorPlanForTurn?.(bot, engine, input.speaker, input.threadId) : undefined;
  const language = personLanguageCode(host.languageOfPerson?.(plan?.principal || null) || host.cfg?.language || "en");
  const accounts = plan?.principal && !plan.guestConfined && !host.cloudGuestDriven?.(input.threadId)
    && !host.botmailConfined?.(input.threadId) && allowsTool(bot.toolScope, { kind: "mcp", server: "agents", name: CALL_CONNECTOR_TOOL })
    ? plan.accounts() : [];
  const names = accounts.flatMap(account => account.connectors.map(entry =>
    [entry.name, ...entry.tools.map(tool => tool.id)].join(" ")));
  const tools = names.length ? [{
    type: "function" as const,
    function: {
      name: DEF_CALL_CONNECTOR.name,
      description: DEF_CALL_CONNECTOR.description + "\n" + names.join("\n"),
      parameters: DEF_CALL_CONNECTOR.inputSchema,
    },
  }] : [];

  async function answer(calls: ChatToolCall[] = []) {
    const replies = new Set<string>();
    const unavailable = personWord(language, "offlineBrief.connectorUnavailable");
    for (const { function: fn } of calls) {
      if (!isCallConnectorTool(fn.name)) {
        const name = fn.name.replace(/^mcp__/, "");
        replies.add((name.includes("__") && !name.startsWith("agents__")) || /^(agents__)?connectors$/.test(name)
          ? unavailable : offlineSendRefusal("The organization server"));
        continue;
      }
      let args: unknown;
      try { args = JSON.parse(fn.arguments); } catch { /* no valid personal call */ }
      const parsed = callBody.safeParse(args);
      if (!plan || !parsed.success || !names.length) {
        replies.add(unavailable);
        continue;
      }
      const request = parsed.data;
      const target = findConnectorCall(host.connectorHub, accounts, request.connector, request.tool);
      if (!target.ok) {
        replies.add(target.reason === "no_connector" ? unavailable : target.error);
        continue;
      }
      const run = await runConnectorCall(host.connectorHub, target, plan.principal, input, request.arguments ?? {},
        hold => host.holdConnectorCall(hold, engine));
      replies.add(run.ok ? run.called.text : run.error);
    }
    return [...replies].join("\n");
  }
  return { language, tools, answer };
}
