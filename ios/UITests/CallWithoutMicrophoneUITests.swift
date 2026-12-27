import XCTest

/// Opening a call never closes the app, whatever the microphone does. On a
/// Mac without one this is the crash itself; with one, the call opens.
final class CallWithoutMicrophoneUITests: XCTestCase {
    @MainActor
    func testOpeningACallKeepsTheAppOpen() throws {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = [
            "-store-preview", "-open-first", "-AppleLanguages", "(fr-CA)", "-AppleLocale", "fr_CA",
            "-companion.onboarding.welcomeSeen", "YES",
            "-companion.onboarding.notificationsSeen", "YES",
        ]
        addUIInterruptionMonitor(withDescription: "microphone") { alert in
            let allow = alert.buttons.element(boundBy: alert.buttons.count - 1)
            guard allow.exists else { return false }
            allow.tap()
            return true
        }
        app.launch()
        defer { app.terminate() }
        let voice = app.buttons["composer-voice"].firstMatch
        XCTAssertTrue(voice.waitForExistence(timeout: 30))
        voice.tap()
        app.tap()
        let closed = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in app.state != .runningForeground }, object: nil)
        closed.isInverted = true
        XCTAssertEqual(XCTWaiter.wait(for: [closed], timeout: 8), .completed, "The app closed as the call opened")
        let shot = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        shot.name = "call"
        shot.lifetime = .keepAlways
        add(shot)
    }
}
