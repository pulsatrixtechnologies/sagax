// guardedSendSchema. Pure move from server/index.ts.
import { z } from "zod";

/** The guarded send contract external interfaces (the Slack worker) opt into.
 * `onBehalfOf` is additive and advertised by /api/health
 * (capabilities.guardedOnBehalfOf): it names the person a relay acts for, so
 * the turn is booked to them rather than to this machine. Only this
 * admin-scoped route reads it; every other send is booked to its own
 * session. */
export const guardedSendSchema = z.object({
  threadId: z.string().regex(/^[\w-]+$/),
  sendId: z.string().regex(/^[A-Za-z0-9_-]{16,80}$/),
  text: z.string().min(1),
  expectedActiveLeafId: z.string().regex(/^[\w-]+$/).nullable(),
  expectedApprovalMode: z.enum(["ask", "full"]).optional(),
  replyToId: z.string().optional(),
  onBehalfOf: z.object({
    email: z.string().trim().toLowerCase().max(254).pipe(z.email()).optional(),
    name: z.string().trim().min(1).max(120).optional()
  }).strict().refine((who) => Boolean(who.email || who.name)).optional()
}).strict();
