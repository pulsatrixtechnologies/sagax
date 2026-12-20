// DirectSendRefused. Pure move from server/index.ts.

/** Refusal from acceptDirectSend: the route turns it into its HTTP answer. */
export class DirectSendRefused extends Error {
  readonly status: number;
  readonly body: Record<string, unknown>;
  constructor(status: number, body: Record<string, unknown>) {
    super(typeof body.error === "string" ? body.error : "send refused");
    this.status = status;
    this.body = body;
  }
}
