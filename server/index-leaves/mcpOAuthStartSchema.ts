// mcpOAuthStartSchema. Pure move from server/index.ts.
import { isMcpAccountId } from "../mcp/mcp-oauth.ts";
import { z } from "zod";

/** A sign-in may carry a client the user registered with the provider,
 * for servers that offer no dynamic registration. */
export const mcpOAuthStartSchema = z.object({
  clientId: z.string().trim().min(1).max(512).regex(/^[\x21-\x7e]+$/, "The client ID has characters that are not allowed.").optional(),
  clientSecret: z.string().trim().max(2_048).regex(/^[\x21-\x7e]*$/, "The client secret has characters that are not allowed.").optional(),
  // A phone's sign-in sheet: the app address the callback sends it back to
  // (phoneOAuthReturns, exact match) and, through a paired phone's companion,
  // the public origin the phone reached this computer on.
  returnTo: z.string().max(512).optional(),
  callbackOrigin: z.string().max(512).optional(),
  // Sign in again to one saved account, or add another one with its name.
  account: z.string().refine(isMcpAccountId, "Unknown account.").optional(),
  newAccount: z.object({
    label: z.string().trim().min(1).max(60).regex(/^[^\r\n]+$/, "An account name is one line.")
  }).strict().optional()
}).strict();
