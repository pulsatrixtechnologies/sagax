import XCTest

/// A call on a device whose microphone cannot be used says so. Voice
/// processing raises an Objective-C exception then, which `try` does not
/// catch: the app closed as the call opened.
final class CallAudioInputTests: XCTestCase {
    func testTheInputIsCheckedBeforeVoiceProcessing() throws {
        let ios = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        let audio = try String(contentsOf: ios.appendingPathComponent("App/Call/CallAudioIO.swift"), encoding: .utf8)
        let processing = try XCTUnwrap(audio.range(of: "setVoiceProcessingEnabled(true)"))
        let before = audio[..<processing.lowerBound]
        for check in ["isInputAvailable", "usable(input.inputFormat(forBus: 0))", "usable(engine.outputNode.outputFormat(forBus: 0))"] {
            XCTAssertTrue(before.contains(check), "\(check) comes before voice processing")
        }
        XCTAssertEqual(audio.components(separatedBy: "setVoiceProcessingEnabled(true)").count, 2)
    }
}
