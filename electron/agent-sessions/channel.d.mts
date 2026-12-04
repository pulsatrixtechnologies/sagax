type SessionEndpoint = { port: number; token: string };
export function startSessionChannel(): Promise<{
  hook: SessionEndpoint;
  app: SessionEndpoint;
  operate(args: unknown, scope: string): unknown;
  close(): void;
}>;
export function requestSessionChannel(endpoint: SessionEndpoint, route: "app" | "hook", body: object): Promise<unknown>;
