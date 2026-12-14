import { describe, expect, it, beforeEach } from "vitest";
import { beginLocalSend, cancelLocalSend, claimInFlightSend, finishSend, resetSendCancel, sendLeftMessageBox } from "./send-cancel";

describe("cancel a reply that has not left", () => {
  beforeEach(() => resetSendCancel());

  it("cancels while the send is only on screen", () => {
    beginLocalSend("s1");
    expect(cancelLocalSend("s1")).toBe("cancelled");
    expect(claimInFlightSend("s1")).toBe(false);
  });

  it("refuses once the request is on the wire", () => {
    beginLocalSend("s1");
    expect(claimInFlightSend("s1")).toBe(true);
    expect(cancelLocalSend("s1")).toBe("already-sending");
  });

  it("refuses a send it does not know", () => {
    expect(cancelLocalSend("gone")).toBe("already-sending");
    finishSend("s1");
  });

  // A chosen follow-up suggestion never touched the message box: its cancel
  // must not put words back there, where a draft may be waiting.
  it("knows which sends left the message box, through a cancel, until they finish", () => {
    beginLocalSend("typed", true);
    beginLocalSend("chosen");
    expect(sendLeftMessageBox("typed")).toBe(true);
    expect(sendLeftMessageBox("chosen")).toBe(false);
    expect(cancelLocalSend("typed")).toBe("cancelled");
    expect(sendLeftMessageBox("typed")).toBe(true);
    finishSend("typed");
    expect(sendLeftMessageBox("typed")).toBe(false);
  });
});
