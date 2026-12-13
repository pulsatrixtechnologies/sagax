// M-20261210-026: a bot's file link on the computer it worked on opens for
// the person whose computer it is, and for no one else.
import { describe, expect, it, vi } from "vitest";

import { PROTECTED_PATH_REFUSAL } from "../../electron/personal-secret-paths.mjs";
import type { DesktopBridgeOperation } from "../desktop/desktop-bridge.ts";
import { computerFilesFor, type ComputerFilesHost } from "./computer-files.ts";

const drawing = Buffer.from("<svg/>");

/** A desktop that answers read_file the way electron/desktop-bridge.mjs does:
 * base64 in chunks, the desktop's own words when the file is not there. */
function host(over: Partial<ComputerFilesHost> = {}) {
  const request = vi.fn(async (_person: string, operation: DesktopBridgeOperation, _desktopId: string) => {
    if (operation.action !== "read_file") throw new Error("unexpected operation");
    if (operation.path !== "~/Desktop/drawing.svg") return { content: [{ type: "text", text: `ENOENT: no such file or directory, open '${operation.path}'` }], isError: true };
    const offset = operation.offset ?? 0;
    const part = drawing.subarray(offset, offset + 4);
    const rest = drawing.length - offset - part.length;
    return { content: [{ type: "text", text: part.toString("base64") + (rest ? `\n[${rest} more bytes; read again with offset ${offset + part.length}]` : "") }] };
  });
  const value: ComputerFilesHost = {
    organization: true,
    home: () => "/home/ada",
    computerPerson: () => "pr_ada",
    threadPerson: (threadId) => ({ "t-ada": "PR_Ada", "t-bea": "pr_bea" } as Record<string, string>)[threadId] ?? null,
    desktop: (person) => (person === "pr_ada" ? { id: "desk-ada" } : person === "pr_bea" ? { id: "desk-bea" } : null),
    request,
    ...over,
  };
  return { value, request };
}

describe("the computer a bot's file link opens on", () => {
  it("on a solo server, is this computer's home for its own person only", () => {
    const { value } = host({ organization: false });
    expect(computerFilesFor(value, " PR_ADA ", "t-any")).toEqual({ kind: "home", home: "/home/ada" });
    // a channel guest or any other session on that computer never gets its home
    expect(computerFilesFor(value, "pr_bea", "t-any")).toBeNull();
    expect(computerFilesFor(value, "", "t-any")).toBeNull();
  });

  it("on an organization server, is the reader's own computer, for their own conversation only", async () => {
    const { value, request } = host();
    const own = computerFilesFor(value, "pr_ada", "t-ada");
    expect(own?.kind).toBe("desktop");
    if (own?.kind !== "desktop") throw new Error("expected the person's computer");
    await expect(own.read("~/Desktop/drawing.svg")).resolves.toEqual({ name: "drawing.svg", mime: "application/octet-stream", bytes: drawing });
    expect(request.mock.calls.every(([person, , desktopId]) => person === "pr_ada" && desktopId === "desk-ada")).toBe(true);

    // Two people: another person's conversation, or a room, reads no computer at all.
    request.mockClear();
    expect(computerFilesFor(value, "pr_ada", "t-bea")).toBeNull();
    expect(computerFilesFor(value, "pr_bea", "t-ada")).toBeNull();
    expect(computerFilesFor(value, "pr_ada", "t-room")).toBeNull();
    expect(request).not.toHaveBeenCalled();
  });

  it("reads only an absolute or home path, never a secret, and says when the file or the computer is not there", async () => {
    const { value, request } = host();
    const own = computerFilesFor(value, "pr_ada", "t-ada");
    if (own?.kind !== "desktop") throw new Error("expected the person's computer");
    await expect(own.read("drawing.svg")).rejects.toMatchObject({ status: 404 });
    await expect(own.read("//server/share/drawing.svg")).rejects.toMatchObject({ status: 404 });
    for (const secret of ["~/.ssh/id_test", "~/notes/.sagax-secrets/token.txt", "/home/ada/.aws/credentials"]) {
      await expect(own.read(secret)).rejects.toMatchObject({ status: 403, code: "secret_file" });
    }
    expect(request).not.toHaveBeenCalled();
    await expect(own.read("~/Desktop/gone.svg")).rejects.toMatchObject({ status: 404 });

    const asleep = computerFilesFor(host({ desktop: () => null }).value, "pr_ada", "t-ada");
    if (asleep?.kind !== "desktop") throw new Error("expected the person's computer");
    await expect(asleep.read("~/Desktop/drawing.svg")).rejects.toMatchObject({ status: 503, code: "computer_offline" });
    const dropped = host({ request: vi.fn(async () => { throw Object.assign(new Error("offline"), { status: 409, code: "not_connected" }); }) });
    const gone = computerFilesFor(dropped.value, "pr_ada", "t-ada");
    if (gone?.kind !== "desktop") throw new Error("expected the person's computer");
    await expect(gone.read("~/Desktop/drawing.svg")).rejects.toMatchObject({ status: 503, code: "computer_offline" });
  });

  it("maps a desktop refusal of a protected path to 403", async () => {
    // The desktop answers this sentence with no HTTP status. Rethrowing it
    // made the chat link a 500. It is the same credential refusal (secret_file).
    const refused = host({
      request: vi.fn(async () => ({ content: [{ type: "text", text: PROTECTED_PATH_REFUSAL }], isError: true })),
    });
    const own = computerFilesFor(refused.value, "pr_ada", "t-ada");
    if (own?.kind !== "desktop") throw new Error("expected the person's computer");
    await expect(own.read("~/Library/Cookies/Cookies.binarycookies")).rejects.toMatchObject({ status: 403, code: "secret_file" });
  });
});
