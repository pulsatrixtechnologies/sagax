import { z } from "zod";
import { POLLER_INTERVAL_MAX, POLLER_LEAD_MAX, TRIGGER_POLLER_KINDS } from "../../shared/trigger-sources.ts";

const GRAPH_RESOURCE = /^(?:me|users|teams|chats|groups)[A-Za-z0-9/()'%:@._,-]*$/;
export const graphConfigSchema = z.object({
  connector: z.string().trim().min(1).max(64).regex(/^[A-Za-z0-9_.-]+$/, "Choose a connector"),
  account: z.string().trim().max(32).regex(/^[a-z0-9-]*$/).optional(),
  resource: z.string().trim().max(300).regex(GRAPH_RESOURCE, "The Graph resource looks like me/events or teams/<id>/channels/<id>/messages").optional(),
});
const HOST_NAME = /^(?=.{1,253}$)[A-Za-z0-9](?:[A-Za-z0-9-]{0,62}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,62}[A-Za-z0-9])?)*$/;
export const pollerConfigSchema = z.object({
  kind: z.enum(TRIGGER_POLLER_KINDS),
  host: z.string().trim().max(253).regex(HOST_NAME, "Enter the mail server's host name").optional(),
  port: z.number().int().min(1).max(65_535).optional(),
  // A mailbox name goes inside an IMAP quoted string: no quote, backslash or line break.
  mailbox: z.string().trim().max(200).regex(/^[^"\\\r\n\0]*$/, "That mailbox name has characters that are not allowed").optional(),
  username: z.string().trim().max(320).regex(/^[^\r\n\0]*$/).optional(),
  url: z.string().trim().max(2_000).optional(),
  intervalMinutes: z.number().int().min(1).max(POLLER_INTERVAL_MAX).optional(),
  leadMinutes: z.number().int().min(0).max(POLLER_LEAD_MAX).optional(),
});
export const graphSubscriptionStateSchema = z.object({
  id: z.string().min(1).max(200),
  resource: z.string().max(300),
  connector: z.string().max(64),
  account: z.string().max(32).optional(),
  expiresAt: z.number().finite().nonnegative(),
  /** First 16 hex of SHA-256 of the clientState the subscription was made
   *  with: a rotated secret means a new subscription. */
  clientStateHash: z.string().max(64),
});
export const automationStatusSchema = z.object({
  kind: z.enum(["graph", "poller"]),
  state: z.enum(["ok", "error", "pending"]),
  code: z.string().max(40).optional(),
  at: z.number().finite().nonnegative(),
  expiresAt: z.number().finite().nonnegative().optional(),
});
export const pollerCursorSchema = z.object({
  /** Which poller config the cursor belongs to (host, mailbox, user). */
  scope: z.string().max(200),
  uidValidity: z.string().max(20).optional(),
  lastUid: z.number().int().nonnegative().optional(),
  lastPolledAt: z.number().finite().nonnegative().optional(),
});
