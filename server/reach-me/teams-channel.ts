// "Me joindre" in a Teams channel: the person's own Workflows webhook for a
// channel they chose. No Teams app, no account of ours, no admin.
//
// - Connect: the address must be on the accepted list
//   (shared/teams-webhook.ts) and take a confirmation message right away, so a
//   wrong one is said while the person is there. Then it is sealed
//   (./secrets.ts): the address carries its own signature.
// - Out: an Adaptive Card of plain text. One way: a webhook hears no reply, so
//   the message carries no code and says to answer in Sagax.
// - The address is never logged, never in an answer, an audit row or a prompt.
import { checkTeamsWebhookUrl, type TeamsWebhookRefusal } from "../../shared/teams-webhook.ts";
import { composeReachText, type ReachChannel } from "./channel.ts";
import type { ReachMeSecrets } from "./secrets.ts";

export interface ReachTeamsChannelDeps {
  secrets: Pick<ReachMeSecrets, "teamsWebhook" | "setTeamsWebhook">;
  language(person: string): "fr" | "en";
  fetch?: typeof fetch;
}

/** `code` names the refusal for the page's own catalog; `error` is for a bot or a log. */
export type TeamsChannelRefusal = TeamsWebhookRefusal | "rejected" | "unreachable";
export type TeamsChannelConnect = { ok: true } | { ok: false; error: string; status: number; code?: TeamsChannelRefusal };
type Posted = { ok: true } | { ok: false; reason: string; code: "rejected" | "unreachable" };

const REFUSALS: Record<TeamsWebhookRefusal, string> = {
  empty: "Paste your Teams channel's webhook address.",
  notUrl: "This is not a web address. Copy the whole address Teams gave you.",
  notHttps: "The address must start with https://.",
  host: "This address is not accepted. Use a Teams Workflows webhook address (it ends in logic.azure.com or environment.api.powerplatform.com).",
  retired: "Office 365 connector addresses no longer work. In your channel, create a Workflows webhook and paste its address.",
  incomplete: "This address looks cut short. Copy it again from the Workflows window in Teams.",
};

export class ReachTeamsChannel {
  private readonly deps: ReachTeamsChannelDeps;
  private readonly fetcher: typeof fetch;

  constructor(deps: ReachTeamsChannelDeps) {
    this.deps = deps;
    this.fetcher = deps.fetch ?? fetch;
  }

  private async post(address: string, text: string): Promise<Posted> {
    // one block per line, as runs: a card's words are never read as Markdown
    const body = text.split("\n").map((line) => ({ type: "RichTextBlock", inlines: [{ type: "TextRun", text: line }] }));
    try {
      const response = await this.fetcher(address, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          type: "message",
          attachments: [{
            contentType: "application/vnd.microsoft.card.adaptive",
            content: { $schema: "http://adaptivecards.io/schemas/adaptive-card.json", type: "AdaptiveCard", version: "1.4", body },
          }],
        }),
        signal: AbortSignal.timeout(15_000),
        redirect: "error",
      });
      return response.ok ? { ok: true } : { ok: false, code: "rejected", reason: `Teams refused the message (${response.status}).` };
    } catch {
      // never the cause: it can quote the address
      return { ok: false, code: "unreachable", reason: "Teams could not be reached." };
    }
  }

  async connect(person: string, botId: string, address: string, botName: string): Promise<TeamsChannelConnect> {
    const checked = checkTeamsWebhookUrl(address);
    if (!checked.ok) return { ok: false, status: 400, code: checked.reason, error: REFUSALS[checked.reason] };
    const hello = this.deps.language(person) === "fr"
      ? `${botName} publiera ses notifications dans ce canal.`
      : `${botName} will post its notifications in this channel.`;
    const sent = await this.post(checked.url, hello);
    if (!sent.ok) return { ok: false, status: 502, code: sent.code, error: `${sent.reason} Check the address and try again.` };
    try {
      this.deps.secrets.setTeamsWebhook(person, botId, checked.url);
    } catch (error) {
      return { ok: false, status: 500, error: error instanceof Error ? error.message : "The address could not be saved." };
    }
    return { ok: true };
  }

  disconnect(person: string, botId: string): void {
    try { this.deps.secrets.setTeamsWebhook(person, botId, undefined); } catch { /* already gone */ }
  }

  /** What the bot page shows: whether an address is saved, never the address. */
  view(person: string, botId: string): { ready: boolean; connected: boolean; reason?: string } {
    const connected = Boolean(this.deps.secrets.teamsWebhook(person, botId));
    return connected ? { ready: true, connected } : { ready: false, connected, reason: "Add your Teams channel's webhook address." };
  }

  channel(): ReachChannel {
    return {
      id: "teamschannel",
      status: (person, botId) => {
        const { connected: _connected, ...status } = this.view(person, botId);
        return status;
      },
      send: async (out) => {
        // checked again: only a listed address is ever written to
        const checked = checkTeamsWebhookUrl(this.deps.secrets.teamsWebhook(out.person, out.botId));
        if (!checked.ok) return { ok: false, reason: "No Teams channel address saved." };
        return this.post(checked.url, composeReachText({ ...out, oneWay: true }));
      },
    };
  }
}
