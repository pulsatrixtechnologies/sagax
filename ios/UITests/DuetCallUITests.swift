import XCTest

/// Duet's own bars around a turn and a call (#10680), on the demo and the
/// store preview (no fixture server). ParityShots keeps the pictures.
final class DuetCallUITests: XCTestCase {
    private let shown = ["-companion.onboarding.welcomeSeen", "YES", "-companion.onboarding.notificationsSeen", "YES"]

    /// Scout waits for a yes: the call page covers the card, and opens it.
    @MainActor
    func testAnApprovalIsReadAndAnsweredWithoutHangingUp() throws {
        try XCTSkipUnless(UIDevice.current.userInterfaceIdiom == .phone)
        continueAfterFailure = false
        XCUIDevice.shared.orientation = .portrait
        for mode in ["light", "dark"] {
            let app = XCUIApplication()
            app.launchArguments = ["-demo", "-demo-skip-terms", "-paritySkin", "duet-\(mode)", "-AppleLanguages", "(fr-CA)", "-AppleLocale", "fr_CA", "-companion.prefs.language", "fr"] + shown
            app.launch()
            let menu = element("duet-menu", in: app)
            XCTAssertTrue(menu.waitForExistence(timeout: 60), "Duet's first screen")
            menu.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
            let row = element("chat-row.demo-scout", in: app)
            XCTAssertTrue(row.waitForExistence(timeout: 15), "Scout, in the drawer")
            row.tap()
            let voice = element("composer-voice", in: app)
            XCTAssertTrue(voice.waitForExistence(timeout: 15), "the voice round of Scout's conversation")
            voice.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
            allowSystemPrompts()
            XCTAssertTrue(element("call-avatar", in: app).waitForExistence(timeout: 20), "the call page")
            let review = element("duet-call-approval", in: app)
            XCTAssertTrue(review.waitForExistence(timeout: 10), "the way to the approval the page covers")
            RunLoop.current.run(until: Date().addingTimeInterval(2))
            ParityShots.save("duet-call-\(mode)", app)
            review.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
            XCTAssertTrue(element("approval-dock-title", in: app).waitForExistence(timeout: 10), "the whole card")
            RunLoop.current.run(until: Date().addingTimeInterval(1))
            ParityShots.save("duet-call-approval-\(mode)", app)
            app.terminate()
        }
    }

    private func element(_ identifier: String, in app: XCUIApplication) -> XCUIElement {
        app.descendants(matching: .any).matching(identifier: identifier).firstMatch
    }

    /// Microphone and speech recognition, if the system asks.
    @MainActor
    private func allowSystemPrompts() {
        let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        for _ in 0..<3 {
            let allow = springboard.buttons.matching(NSPredicate(format: "label IN %@", ["Allow", "OK", "Autoriser"])).firstMatch
            guard allow.waitForExistence(timeout: 3) else { return }
            allow.tap()
        }
    }
}
