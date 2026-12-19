export function executeSharedOperation(
  grant: unknown,
  operation: unknown,
  signal: { throwIfAborted(): void },
  cua: () => Promise<unknown>,
): Promise<unknown>;
export function sharedComputerError(error?: { message?: string }): {
  content: Array<{ type: "text"; text: string }>;
  isError: true;
};