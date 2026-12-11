// connector-files.ts (#5138, M-20261120-008): a file a connector returns is
// written into the person's own place and the engine reads a path there,
// never the bytes. Neutral sample data only.
import { describe, expect, it } from "vitest";

import { DEFAULT_RESULT_BUDGET, trimResultText } from "../mcp/mcp-trim.ts";
import { zipArchive } from "../testing/archive-fixtures.mjs";
import { connectorBlobs, connectorFileName, placeConnectorFiles, sniffExtension, type PersonPlace } from "./connector-files.ts";
import { sensitiveReadPath } from "../safety/sensitive-path.ts";

/** A small spreadsheet as Office writes it: a zip naming xl/ parts. */
const SHEET = zipArchive([
  { name: "[Content_Types].xml", data: "<Types/>" },
  { name: "xl/workbook.xml", data: "<workbook/>" },
  { name: "xl/worksheets/sheet1.xml", data: "<worksheet><row><c>Osprey</c></row></worksheet>" },
]);

/** What Perspicax answers for a document download: the JSON (type, size,
 * hash, the vendor's headers) as text, the body as an embedded blob. */
function downloadAnswer(bytes: Buffer, headers: Record<string, string> = {}, mime = "application/octet-stream") {
  const sha256 = "ab".repeat(32);
  return {
    jsonrpc: "2.0",
    id: 7,
    result: {
      content: [
        { type: "text", text: JSON.stringify({ binary: { bytes: bytes.length, content_type: mime, sha256 }, handle: null, headers: { "content-length": String(bytes.length), "content-type": mime, ...headers } }) },
        { type: "resource", resource: { uri: `pulsatrix://result/${sha256}`, mimeType: mime, blob: bytes.toString("base64") } },
      ],
      isError: false,
    },
  };
}

/** A place that keeps what it is given, like the person's computer would. */
function memoryPlace(kind: PersonPlace["kind"], root: string, files = new Map<string, Buffer>()): PersonPlace & { files: Map<string, Buffer> } {
  return {
    kind,
    files,
    save: async (name, bytes) => {
      const path = `${root}/${name}`;
      files.set(path, Buffer.from(bytes));
      return path;
    },
  };
}

const failing = (kind: PersonPlace["kind"], why: string): PersonPlace => ({ kind, save: async () => { throw new Error(why); } });

describe("placeConnectorFiles", () => {
  it("writes a downloaded spreadsheet on the person's computer and gives the engine its path, never the bytes", async () => {
    const computer = memoryPlace("computer", "C:/Users/wren/AppData/Local/Temp/Sagax/attachments");
    const answer = downloadAnswer(SHEET);
    const placed = await placeConnectorFiles(answer, [computer, memoryPlace("environment", "/workspace/attachments")]) as typeof answer;

    expect(computer.files.size).toBe(1);
    const [path, bytes] = [...computer.files][0]!;
    expect(bytes.equals(SHEET)).toBe(true);
    expect(path).toMatch(/\/[0-9a-f]{8}-download\.xlsx$/);
    expect(JSON.stringify(placed)).not.toContain(SHEET.toString("base64"));
    expect(placed.result.content.some((part) => part.type === "resource")).toBe(false);
    const line = placed.result.content[1] as { type: string; text: string };
    expect(line.type).toBe("text");
    expect(line.text).toContain(path);
    expect(line.text).toContain("on the person's own computer");
    expect(line.text).toContain("attach_file");
    // the vendor's JSON beside it is left as it was
    expect(placed.result.content[0]).toEqual(answer.result.content[0]);
  });

  it("goes to the server environment when the computer cannot take it", async () => {
    const environment = memoryPlace("environment", "/workspace/attachments");
    const placed = await placeConnectorFiles(downloadAnswer(SHEET), [failing("computer", "The computer is offline."), environment]) as ReturnType<typeof downloadAnswer>;
    expect([...environment.files.values()][0]!.equals(SHEET)).toBe(true);
    expect((placed.result.content[1] as { text: string }).text).toContain("in the person's server environment: /workspace/attachments/");
  });

  it("keeps nothing when no place of the person can take it, and says why", async () => {
    const placed = await placeConnectorFiles(downloadAnswer(SHEET), []) as ReturnType<typeof downloadAnswer>;
    const text = JSON.stringify(placed);
    expect(text).not.toContain(SHEET.toString("base64"));
    expect(text).toContain("was not kept");
    expect(text).toContain("Nothing was saved on the Sagax server");
  });

  it("uses the vendor's own file name when it gave one", async () => {
    const computer = memoryPlace("computer", "/Users/wren/Library/Caches/Sagax/attachments");
    await placeConnectorFiles(downloadAnswer(SHEET, { "Content-Disposition": "attachment; filename=\"Osprey rates 2027.xlsx\"" }), [computer]);
    expect([...computer.files.keys()][0]).toMatch(/\/[0-9a-f]{8}-Osprey rates 2027\.xlsx$/);
  });

  // #7160: an engine that is given structuredContent shows that object and not
  // the text blocks. The object is only the download's name and size, so the
  // saved path and the spreadsheet rows never reach the bot. The rows stay
  // inside the same text cap as every other office document (OFFICE_TEXT_MAX_CHARS).
  it("gives the bot the spreadsheet rows and the saved path, not only the file size (#7160)", async () => {
    const book = zipArchive([
      { name: "[Content_Types].xml", data: "<Types/>" },
      { name: "xl/workbook.xml", data: "<workbook/>" },
      { name: "xl/sharedStrings.xml", data: "<sst><si><t>Wren</t></si><si><t>Hours</t></si></sst>" },
      { name: "xl/worksheets/sheet1.xml", data: '<worksheet><sheetData><row><c t="s"><v>0</v></c><c t="s"><v>1</v></c></row><row><c t="s"><v>0</v></c><c><v>12.5</v></c></row></sheetData></worksheet>' },
    ]);
    const answer = downloadAnswer(book);
    (answer.result as { structuredContent?: unknown }).structuredContent = JSON.parse((answer.result.content[0] as { text: string }).text);
    const computer = memoryPlace("computer", "C:/Users/wren/AppData/Local/Temp/Sagax/attachments");
    const placed = await placeConnectorFiles(answer, [computer]) as ReturnType<typeof downloadAnswer> & { result: { structuredContent?: unknown } };
    expect(placed.result.structuredContent).toBeUndefined();
    const line = (placed.result.content[1] as { text: string }).text;
    expect(line).toContain("Wren\tHours\nWren\t12.5");
    expect(line).toContain([...computer.files.keys()][0]);
    expect(JSON.stringify(placed)).not.toContain(book.toString("base64"));
  });

  // The default gate splits its budget between metadata and the download block.
  // A long excerpt used to consume that share before the path and attach_file.
  it.each([200, 400])("keeps the saved path and attach_file for a %i-row sheet after the gate (#7160)", async (rowCount) => {
    const rows = Array.from({ length: rowCount }, (_, index) => {
      const name = index < 200 ? "Nimbus" : "Nimbus weekly inventory forecast";
      return `<row><c t="inlineStr"><is><t>${name}</t></is></c><c><v>${index + 1}</v></c></row>`;
    });
    const book = zipArchive([
      { name: "xl/workbook.xml", data: "<workbook/>" },
      { name: "xl/worksheets/sheet1.xml", data: `<worksheet><sheetData>${rows.join("")}</sheetData></worksheet>` },
    ]);
    const answer = downloadAnswer(book);
    const computer = memoryPlace("computer", "/workspace/attachments");
    const placed = await placeConnectorFiles(answer, [computer]) as typeof answer;
    const blocks = placed.result.content.map((part) => (part as { text: string }).text);
    const share = Math.floor(DEFAULT_RESULT_BUDGET / blocks.length);
    const download = blocks[1]!;
    const total = blocks.reduce((sum, block) => sum + block.length, 0);
    const shown = total > DEFAULT_RESULT_BUDGET ? trimResultText({ text: download, budget: share }).text : download;

    expect(shown).toContain([...computer.files.keys()][0]);
    expect(shown).toContain("attach_file");
    expect(shown.split("\n")[0]).toContain("was saved");
    expect(shown).toContain("Nimbus\t1\nNimbus\t2");
    expect(shown).toContain("Nimbus\t200");
    expect(shown.includes(", excerpt:")).toBe(rowCount === 400);
    expect(download.length).toBeLessThanOrEqual(share);
    expect(total).toBeLessThanOrEqual(DEFAULT_RESULT_BUDGET);
  });

  it("still gives the rows when no place keeps the file (#7160)", async () => {
    const book = zipArchive([
      { name: "xl/workbook.xml", data: "<workbook/>" },
      { name: "xl/sharedStrings.xml", data: "<sst><si><t>Wren</t></si></sst>" },
      { name: "xl/worksheets/sheet1.xml", data: '<worksheet><sheetData><row><c t="s"><v>0</v></c><c><v>3</v></c></row></sheetData></worksheet>' },
    ]);
    const answer = downloadAnswer(book);
    (answer.result as { structuredContent?: unknown }).structuredContent = { binary: { bytes: book.length } };
    const placed = await placeConnectorFiles(answer, []) as ReturnType<typeof downloadAnswer> & { result: { structuredContent?: unknown } };
    const line = (placed.result.content[1] as { text: string }).text;
    expect(line).toContain("Wren\t3");
    expect(line).toContain("was not kept");
    expect(placed.result.structuredContent).toBeUndefined();
    expect(JSON.stringify(placed)).not.toContain(book.toString("base64"));
  });

  it("gives csv text the same way (#7160)", async () => {
    // Download notes use the same markup escaping as attached Office documents.
    const csv = Buffer.from("name,hours\n<Wren>,12.5\n");
    const answer = downloadAnswer(csv, {}, "text/csv");
    const placed = await placeConnectorFiles(answer, []) as ReturnType<typeof downloadAnswer>;
    expect((placed.result.content[1] as { text: string }).text).toContain("name,hours\n‹Wren›,12.5");
    expect(JSON.stringify(placed)).not.toContain(csv.toString("base64"));
  });

  it("returns an answer without a file as it is, and places each frame of a batch", async () => {
    const plain = { jsonrpc: "2.0", id: 1, result: { content: [{ type: "text", text: "{}" }] } };
    const computer = memoryPlace("computer", "/c");
    expect(await placeConnectorFiles(plain, [computer])).toBe(plain);
    const batch = await placeConnectorFiles([plain, downloadAnswer(SHEET)], () => [computer]) as unknown[];
    expect(batch[0]).toBe(plain);
    expect(computer.files.size).toBe(1);
  });
});

describe("connector file names", () => {
  it("names the kind of file by its bytes", () => {
    expect(sniffExtension(SHEET, "application/octet-stream")).toBe(".xlsx");
    expect(sniffExtension(Buffer.from("%PDF-1.7\n"), "application/octet-stream")).toBe(".pdf");
    expect(sniffExtension(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]), "application/octet-stream")).toBe(".png");
    expect(sniffExtension(Buffer.from("plain"), "application/pdf")).toBe(".pdf");
    expect(sniffExtension(Buffer.from("plain"), "application/octet-stream")).toBe("");
  });

  it("keeps a name safe as one path component", () => {
    const [blob] = connectorBlobs(downloadAnswer(SHEET));
    expect(connectorFileName(blob!, "../../etc/passwd.xlsx")).toMatch(/^[0-9a-f]{8}-passwd\.xlsx$/);
    expect(connectorFileName(blob!, ".hidden")).not.toMatch(/-\./);
  });

  it("decodes a percent-encoded name, so attach_file can read the file back", () => {
    const [blob] = connectorBlobs(downloadAnswer(SHEET));
    const fromUri = connectorFileName({ ...blob!, uri: "https://files.example.test/reports/Quarterly%20report.xlsx?x=1" }, null);
    const given = connectorFileName(blob!, "Quarterly%20report.xlsx");
    for (const name of [fromUri, given]) {
      expect(name).toMatch(/^[0-9a-f]{8}-Quarterly report\.xlsx$/);
      expect(sensitiveReadPath(`/workspace/attachments/${name}`)).toBe(false);
    }
    // a malformed escape keeps the name as written
    expect(connectorFileName(blob!, "bad%E0%A4%A.xlsx")).toMatch(/^[0-9a-f]{8}-bad%E0%A4%A\.xlsx$/);
  });
});
