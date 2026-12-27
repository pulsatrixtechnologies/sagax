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
            ParityShots.save("duet-call-\(mode)", app, ready: review)
            review.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
            XCTAssertTrue(element("approval-dock-title", in: app).waitForExistence(timeout: 10), "the whole card")
            RunLoop.current.run(until: Date().addingTimeInterval(1))
            ParityShots.save("duet-call-approval-\(mode)", app, ready: element("approval-dock-title", in: app))
            app.terminate()
        }
    }

    /// Forge works in the preview. With the voice button hidden, the message
    /// bar still holds the turn's Stop; with words typed, the thread does.
    @MainActor
    func testTheStopStaysWithTheVoiceButtonHidden() throws {
        try XCTSkipUnless(UIDevice.current.userInterfaceIdiom == .phone)
        continueAfterFailure = false
        XCUIDevice.shared.orientation = .portrait
        let layout = #"{"version":1,"zones":{"composerBar":{"order":["plus","model","usage"],"hidden":["voice"],"left":1}}}"#
        let stored = String(decoding: try JSONEncoder().encode(["sagax.uiLayout.v1": layout]), as: UTF8.self)
        let app = XCUIApplication()
        app.launchArguments = ["-store-preview", "-duet-primary", "preview-forge", "-paritySkin", "duet-dark", "-AppleLanguages", "(fr-CA)", "-AppleLocale", "fr_CA",
                               "-companion.sidebarPrefs.preview-current", stored] + shown
        app.launch()
        let stop = element("composer-stop", in: app)
        XCTAssertTrue(stop.waitForExistence(timeout: 60), "the Stop, with the voice button hidden")
        XCTAssertTrue(stop.isEnabled)
        ParityShots.save("duet-stop-voice-hidden", app, ready: stop)
        let field = element("message-input", in: app)
        field.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
        field.typeText("Bonjour")
        XCTAssertTrue(element("composer-send", in: app).waitForExistence(timeout: 10))
        XCTAssertTrue(element("chat-working-stop", in: app).waitForExistence(timeout: 5), "words typed: the Stop stands in the thread")
        ParityShots.save("duet-stop-while-typing", app, ready: element("chat-working-stop", in: app))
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
