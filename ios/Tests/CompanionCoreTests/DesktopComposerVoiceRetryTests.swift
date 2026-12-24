// The iPad voice button keeps two decisions that edited the same action.
// An unavailable call opens its help and asks the server again, so a source
// that is back can start at once. A ready call starts the conversation
// directly. The retired voice-mode chevron stays gone: the mic and the
// conversation button sit side by side while the box is empty.
import XCTest

final class DesktopComposerVoiceRetryTests: XCTestCase {
    private func source(_ path: String) throws -> String {
        let ios = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        return try String(contentsOf: ios.appendingPathComponent(path), encoding: .utf8)
    }

    /// From `start` to the next declaration at the same indent.
    private func member(_ text: String, from start: String) throws -> String {
        let begin = try XCTUnwrap(text.range(of: start), "\(start) is gone")
        let rest = text[begin.upperBound...]
        let end = rest.range(of: "\n    private ")?.lowerBound ?? rest.endIndex
        return String(text[begin.lowerBound..<end])
    }

    func testUnavailableCallAsksAgainAndAReadyCallStarts() throws {
        let composer = try source("App/Desktop/DesktopComposer.swift")
        let button = try member(composer, from: "private var voiceButton: some View {")
        let actionStart = try XCTUnwrap(button.range(of: "Button {"))
        let after = button[actionStart.upperBound...]
        let label = try XCTUnwrap(after.range(of: "} label:"))
        let body = String(after[..<label.lowerBound])

        XCTAssertTrue(body.contains("if realtimeReady == false {"))
        XCTAssertTrue(body.contains("callHelpOpen.toggle()"))
        XCTAssertTrue(body.contains("if callHelpOpen, bot != nil { session.forgetVoiceModeStatus(); callAsked += 1 }"))
        XCTAssertTrue(body.contains("voice()"))
        XCTAssertFalse(body.contains("DesktopComposerVoiceMode"), "a ready call does not restore the retired voice-mode chevron")
        XCTAssertFalse(composer.contains("enum DesktopComposerVoiceMode"))
        XCTAssertTrue(button.contains(#"bot.map { "\($0.id)|\(callAsked)|\(voiceChoice)" }"#), "asking again refetches the status")
        XCTAssertTrue(composer.contains("dictationButton\n                    if !canSend && !busy { voiceButton }"))
    }
}
