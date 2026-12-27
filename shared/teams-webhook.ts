// "Me joindre" in a Teams channel: the addresses Sagax accepts to post to.
// Pure, shared by the bot page (a wrong address is said as soon as it is
// entered) and the server (checked again before anything is saved or sent).
//
// The accepted list is the two hosts of the Teams Workflows webhooks ("Post
// to a channel when a webhook request is received"). The older Office 365
// connector addresses no longer take messages: they get their own sentence.

/** Host suffixes a Workflows webhook address ends with. */
export const TEAMS_WEBHOOK_HOSTS = [".logic.azure.com", ".environment.api.powerplatform.com"] as const;
const RETIRED_HOSTS = ["webhook.office.com", "outlook.office.com"];
export const TEAMS_WEBHOOK_MAX = 2_000;

export type TeamsWebhookRefusal = "empty" | "notUrl" | "notHttps" | "host" | "retired" | "incomplete";
export type TeamsWebhookCheck = { ok: true; url: string } | { ok: false; reason: TeamsWebhookRefusal };

export function checkTeamsWebhookUrl(value: unknown): TeamsWebhookCheck {
  const text = typeof value === "string" ? value.trim() : "";
  if (!text) return { ok: false, reason: "empty" };
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return { ok: false, reason: "notUrl" };
  }
  if (url.protocol !== "https:") return { ok: false, reason: "notHttps" };
  const host = url.hostname.toLowerCase();
  if (RETIRED_HOSTS.some((retired) => host === retired || host.endsWith(`.${retired}`))) return { ok: false, reason: "retired" };
  if (url.username || url.password || url.port || !TEAMS_WEBHOOK_HOSTS.some((suffix) => host.endsWith(suffix))) return { ok: false, reason: "host" };
  // a copy cut short loses the path or the signature at its end
  if (text.length > TEAMS_WEBHOOK_MAX || !url.pathname.includes("/workflows/") || !url.searchParams.get("sig")) return { ok: false, reason: "incomplete" };
  return { ok: true, url: url.href };
}
