import XCTest

/// Opening a call never closes the app, whatever the microphone does. On a
/// Mac without one this is the crash itself; with one, the call opens.
final class CallWithoutMicrophoneUITests: XCTestCase {
    @MainActor
    func testOpeningACallKeepsTheAppOpen() throws {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = [
            "-reset-pairings", "-demo", "-demo-skip-terms", "-AppleLanguages", "(fr-CA)", "-AppleLocale", "fr_CA",
            "-companion.onboarding.welcomeSeen", "YES",
            "-companion.onboarding.notificationsSeen", "YES",
        ]
        app.launch()
        defer { app.terminate() }
        openDemoCall(app)
        // RepairScreensUITests keeps the picture of this screen: taken here, as the first one of
        // a cold simulator, it waited for minutes and brought the simulator down.
        XCTAssertEqual(app.state, .runningForeground)
    }
}

extension XCTestCase {
    /// Microphone and speech recognition prompts, if the system asks.
    @MainActor
    func allowSystemPrompts(timeout: TimeInterval = 3) {
        let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        for _ in 0..<3 {
            let allow = springboard.buttons.matching(NSPredicate(format: "label IN %@", ["Allow", "OK", "Autoriser"])).firstMatch
            guard allow.waitForExistence(timeout: timeout) else { return }
            allow.tap()
        }
    }

    @MainActor
    func openDemoCall(_ app: XCUIApplication) {
        openOfflineChat("demo-scout", in: app)
        let voice = app.buttons.matching(NSPredicate(
            format: "identifier IN %@", ["composer-voice", "desktop-composer-voice"]
        )).firstMatch
        XCTAssertTrue(voice.waitForExistence(timeout: 30))
        voice.tap()
        // The speech request can follow the microphone permission after
        // the bar has already appeared. Do not leave it for the next test.
        allowSystemPrompts(timeout: 12)
        XCTAssertTrue(app.descendants(matching: .any)["call-pill"].firstMatch.waitForExistence(timeout: 30))
        let closed = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in app.state != .runningForeground }, object: nil)
        closed.isInverted = true
        XCTAssertEqual(XCTWaiter.wait(for: [closed], timeout: 8), .completed, "The app closed as the call opened")
        let systemAlert = XCUIApplication(bundleIdentifier: "com.apple.springboard").alerts.firstMatch
        XCTAssertFalse(systemAlert.exists, "A permission prompt covers the call")
        XCTAssertTrue(app.descendants(matching: .any)["call-pill"].firstMatch.exists, "The call is on screen, with its reason when it could not start")
    }
}
