/** Run one operation on this computer (see desktop-bridge.mjs). Only what
 * the server's tests call is declared here. */
export function executeBridgeOperation(
  operation: Record<string, unknown> & { action: string },
  deps: { home: string; attachmentsDir?: string; protectedPaths?: string[]; appDataPaths?: string[] },
  signal: AbortSignal,
): Promise<unknown>;
