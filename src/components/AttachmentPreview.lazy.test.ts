import { expect, it } from "vitest";
import { AttachmentPreviewDialog } from "./AttachmentPreview";

it("defers the image dialog until requested", async () => {
  expect(AttachmentPreviewDialog).toHaveProperty("preload");
  expect(await AttachmentPreviewDialog.preload()).toBeTypeOf("function");
});
