// A route of the app's own tools whose request waits for a person's yes in the app (server/request-pipeline/
// unproven-action.ts) answers with these after a while, and the tool's proxy sends the same request again
// (server/drivers/agents-client.ts): the card can wait longer than one HTTP request does.
export const APPROVAL_WAITING_STATUS = 425;
export const APPROVAL_WAITING_CODE = "approval_waiting";

/** What a route answers for a call the person was asked about first and that was not placed, or not yet
 * (server/request-pipeline/unproven-action.ts callAnswer). */
export interface CallRefusal { status: number; body: { error: string; code: string } }
