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
        monitorMicrophone()
        app.launch()
        defer { app.terminate() }
        openDemoCall(app)
        let shot = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        shot.name = "call"
        shot.lifetime = .keepAlways
        add(shot)
    }
}

extension XCTestCase {
    @MainActor
    func monitorMicrophone() {
        addUIInterruptionMonitor(withDescription: "microphone") { alert in
            let allow = alert.buttons.element(boundBy: alert.buttons.count - 1)
            guard allow.exists else { return false }
            allow.tap()
            return true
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
        app.tap()
        XCTAssertTrue(app.descendants(matching: .any)["call-pill"].firstMatch.waitForExistence(timeout: 30))
        let closed = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in app.state != .runningForeground }, object: nil)
        closed.isInverted = true
        XCTAssertEqual(XCTWaiter.wait(for: [closed], timeout: 8), .completed, "The app closed as the call opened")
        XCTAssertTrue(app.descendants(matching: .any)["call-pill"].firstMatch.exists, "The call is on screen, with its reason when it could not start")
    }
}
