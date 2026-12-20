// The Messages (iMessage and Apple apps) MCP route of the environments
// handlers, split out of internal-environments-handlers.ts.
import { namedDesktopTarget, turnComputersFor } from "../computer/device-choice.ts";
import { homedir } from "node:os";
import { join } from "node:path";
import { DESKTOP_DEVICE_OFFLINE } from "../desktop/desktop-bridge.ts";
import { MAC_OFFLINE_MESSAGE, relayMacAppCall } from "../desktop/desktop-bridge-tools.ts";
import { legacyNamedMac } from "../desktop/named-mac-tools.ts";
import { macAppRelayFiles } from "../imessage/mac-app-files.ts";
import { messagesOnBotMac } from "../../shared/imessage.ts";
import type { MacAppId, MacAppToolResult } from "../../electron/mac-apps.mjs";
import type { InternalRouteContext } from "./internal-route.ts";
import { PASS } from "./table.ts";
import type { InternalEnvironmentsDeps } from "./internal-environments-handlers.ts";
import type { ClosedProjectsDeps } from "../projects/project-paths.ts";

// A Messages or Mail send leaves out a project's folder where the
// conversation's verdict shuts it (M-20261216-012): that dep joins the
// environments deps here, which keeps internal-environments-handlers.ts at
// its size pin.
declare module "./internal-environments-handlers.ts" {
  interface InternalEnvironmentsDeps extends ClosedProjectsDeps {}
}

type EnvironmentAnswer = typeof PASS | Promise<void>;

export function routeMessagesMcp(deps: InternalEnvironmentsDeps, ctx: InternalRouteContext): EnvironmentAnswer {
  const { path, method } = ctx;
  if (!(method === "POST" && path === "/api/internal/messages/mcp")) return PASS;
  return answerMessagesMcp(deps, ctx);
}

async function answerMessagesMcp(deps: InternalEnvironmentsDeps, ctx: InternalRouteContext): Promise<void> {
  const { res, json, capability, readBody } = ctx;
  deps.requireActive(capability);
  const body = await readBody();
  const sender = deps.bot(capability.botId)!;
  const unasked = ["auto", "full"].includes(deps.sourceApprovalMode(sender.id, capability.threadId));
  const kept = (tool: string) => Boolean(deps.keptCardRule?.(sender, capability.threadId, macAppRule(tool)));
  // Organization server: the turn's person's own Mac runs the Apple apps,
  // through their desktop app. Offline, the tools stay and say so.
  const relayPerson = capability.desktopPrincipalId
    && !messagesOnBotMac({ platform: deps.platform(), identityKind: deps.identityKind() }).ok
    ? capability.desktopPrincipalId : null;
  // A read_attachment tool saves into this conversation's folder.
  const saveDir = join(deps.taskWorkspacesDir(), sender.id, capability.threadId);
  // The turn's computer (named, or from the project or a saved order). Its
  // apps only; a turn with no computer keeps every Mac of the person.
  const workplace = deps.turnWorkplace(capability.threadId);
  let namedComputer = workplace?.device;
  let desktopId: string | undefined;
  // A call names a computer that is not connected, or not this person's.
  // The same offline sentence as the relay, and nothing is sent. Listing
  // still answers, so the tools stay visible.
  const calling = Boolean(body && typeof body === "object" && (body as { method?: unknown }).method === "tools/call");
  if (relayPerson && calling) {
    const args = (body as { params?: { arguments?: unknown } }).params?.arguments;
    if (args && typeof args === "object" && "computer" in args) {
      try {
        const target = namedDesktopTarget(turnComputersFor(deps, capability), key => deps.deviceIdFor?.(relayPerson, key), args.computer as string);
        namedComputer = target.key;
        desktopId = target.desktopId;
      } catch (error) {
        return json(res, 200, { result: { content: [{ type: "text", text: (error as Error).message }], isError: true } });
      }
    }
  }
  if (relayPerson && namedComputer && calling && deps.deviceIdFor) {
    desktopId ??= deps.deviceIdFor(relayPerson, namedComputer);
    if (!desktopId || desktopId === DESKTOP_DEVICE_OFFLINE) {
      return json(res, 200, { result: { content: [{ type: "text", text: MAC_OFFLINE_MESSAGE }], isError: true } });
    }
  }
  // An older Mac whose desktop never reported its apps (no entry at all)
  // keeps the legacy behavior of the unnamed call, as the desktop route
  // does: a named call there is not read as "off" (#9094).
  const legacyNamed = Boolean(relayPerson && namedComputer && legacyNamedMac(
    turnComputersFor(deps, capability),
    namedComputer,
    deps.desktopBridgeMacAppsOn?.(relayPerson, namedComputer) ?? [],
    deps.desktopBridgeMacAppTools?.(relayPerson, namedComputer),
  ));
  const relayMacApps = relayPerson ? {
    macApps: {
      enabled: (app: MacAppId) => legacyNamed || (deps.desktopBridgeMacAppsOn?.(relayPerson, namedComputer) ?? []).includes(app),
      tools: () => deps.desktopBridgeMacAppTools?.(relayPerson, namedComputer) ?? null,
      run: (tool: string, args: Record<string, unknown>, context?: { saveDir?: string }) => relayMacAppCall(async (operation) => {
        const detail = `mac_app ${tool}`;
        try {
          const answer = await deps.desktopBridgesRequest(relayPerson, operation, () => deps.isActive(capability), undefined, { botId: capability.botId, threadId: capability.threadId, desktopId });
          deps.bridgeAuditRecord({ person: relayPerson, botId: capability.botId, threadId: capability.threadId, target: "user-desktop", kind: "tool", detail, ok: (answer as { isError?: boolean } | null)?.isError !== true });
          return answer;
        } catch (error) {
          deps.bridgeAuditRecord({ person: relayPerson, botId: capability.botId, threadId: capability.threadId, target: "user-desktop", kind: "tool", detail, ok: false, error: (error as Error).message });
          throw error;
        }
      }, tool, args, macAppRelayFiles(context?.saveDir ?? null)) as Promise<MacAppToolResult>,
      unasked,
      kept,
      relay: { person: relayPerson, ...(namedComputer ? { computer: namedComputer } : {}) },
    },
  } : null;
  const handled = await deps.handleMessagesMcp(body, {
    host: { platform: deps.platform(), identityKind: deps.identityKind(), bridgeAction: false },
    useMessages: deps.messagesUseMessages(),
    dbDir: messagesOnBotMac({ platform: deps.platform(), identityKind: deps.identityKind() }).ok
      ? join(homedir(), "Library", "Messages")
      : null,
    filesRoots: [deps.workspaceDir(sender.id), saveDir],
    // a project's folder stays its person's (M-20261216-012)
    closedProjects: deps.closedProjectsForThread(sender.id, capability.threadId, [capability.desktopPrincipalId]),
    saveDir,
    allowedRecipients: sender.allowedRecipients,
    grantsAllowed: deps.standingGrantsAllowed(),
    stepUp: (args) => deps.autoAnswerStepUp(sender, capability.threadId, {
      tool: "send_message",
      input: JSON.stringify(args),
      summary: "Send a message",
    }).length > 0,
    botId: sender.id,
    threadId: capability.threadId,
    ...(relayMacApps ?? (deps.macAppEnabled && deps.runMacApp ? {
      macApps: {
        enabled: (app: MacAppId) => deps.macAppEnabled!(app),
        run: (tool: string, args: Record<string, unknown>, context?: { saveDir?: string }) => deps.runMacApp!(tool, args, context),
        unasked,
        // Always allow on the card keeps this rule; kept, the write acts unasked.
        kept,
      },
    } : {})),
    openCard: (pending) => {
      // An Apple app write (a Messages send included) in Ask mode; Auto and
      // Full act unasked (macApps.unasked). full-access: send
      const message = deps.appendMessage(capability.threadId, {
        role: "bot",
        kind: "options",
        from: { botId: sender.id, name: sender.name, color: sender.color },
        card: {
          title: "Approval needed",
          subtitle: pending.to,
          options: ["Allow", "Deny"],
          requestId: pending.requestId,
          // full-access: send
          requestType: "permission",
          tool: pending.macApp.tool,
          toolInput: JSON.stringify(pending.macApp.args),
          plain: { title: pending.to, line: pending.macApp.tool, risk: "write" },
          // Always allow keeps this Apple app action for the bot (#2091).
          ownerRule: macAppRule(pending.macApp.tool),
          // #8721: the write lands on the turn's person's Mac through the
          // relay, so that person answers the card, not the bot owner.
          ...(relayPerson ? { destinationAnswerer: relayPerson } : {}),
        },
      });
      deps.bindImessageMessage(pending.requestId, message.id);
    },
  });
  return json(res, 200, handled);
}

/** What Always allow keeps on an Apple app write card: that action of that
 * app, for this bot (2026-11-06, every card offers Always allow, #2091). */
export function macAppRule(tool: string): { tool: string; scope: Record<string, string>; description: string } {
  return { tool: `mac-app:${tool}`, scope: {}, description: `Use ${tool} on this Mac` };
}
