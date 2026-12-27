import XCTest

/// The reference layout on the iPhone (#9671), on the demo, by taps only.
final class GrokLookUITests: XCTestCase {
    @MainActor
    func testPhonePromptLeavesTheRoleInTheHeader() throws {
        try XCTSkipUnless(UIDevice.current.userInterfaceIdiom == .phone)
        let app = launch("reference-light")
        openThread(app)
        let field = element("message-input", app)
        XCTAssertTrue(field.waitForExistence(timeout: 10))
        XCTAssertEqual(field.placeholderValue, "Ask Scout")
        ParityShots.save("grok-phone-prompt", app, ready: field)
    }

    /// The thread rests at one place [M-20261222-002]: a thread shorter than
    /// its room once came down by the free room above it when the + card
    /// opened (130 points on a 6.3 inch phone).
    @MainActor
    func testTheThreadStaysWhenThePlusCardOpens() throws {
        continueAfterFailure = false
        for skin in ["reference-light", "reference-dark"] {
            let app = launch(skin)
            openThread(app)
            let message = app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH 'message-' AND identifier != 'message-input'")).firstMatch
            XCTAssertTrue(message.waitForExistence(timeout: 30), "\(skin): the first message")
            pause(4)
            let rest = message.frame.minY
            for run in 1...4 {
                element("composer-plus", app).tap()
                XCTAssertTrue(element("plus-more", app).waitForExistence(timeout: 10), "\(skin): the + card")
                pause(1.2)
                XCTAssertEqual(message.frame.minY, rest, accuracy: 0.5, "\(skin), \(run): the thread moved when the + card opened")
                app.coordinate(withNormalizedOffset: CGVector(dx: 0.9, dy: 0.2)).tap()
                pause(1.2)
                XCTAssertFalse(element("plus-more", app).exists, "\(skin), \(run): the + card is closed")
                XCTAssertEqual(message.frame.minY, rest, accuracy: 0.5, "\(skin), \(run): the thread stayed moved once the + card closed")
            }
        }
    }

    /// Every button of the bar moves and hides [M-20261220-058]: the
    /// microphone crosses the message field, then hides, and comes back.
    @MainActor
    func testTheMicrophoneMovesAndHides() throws {
        continueAfterFailure = false
        let app = launch("reference-dark")
        openThread(app)
        let field = element("message-input", app), mic = element("composer-mic", app)
        XCTAssertTrue(mic.waitForExistence(timeout: 20))
        customize(app) { reset(app) }
        XCTAssertGreaterThan(mic.frame.minX, field.frame.maxX - 1, "right of the field at first")
        customize(app) { app.buttons["Move Dictation up"].tap(); app.buttons["Move Dictation up"].tap() }
        XCTAssertLessThan(mic.frame.maxX, field.frame.minX + 1, "left of the field once moved")
        customize(app) { app.buttons["Hide Dictation"].tap() }
        XCTAssertFalse(mic.exists, "hidden")
        customize(app) { reset(app) }
        XCTAssertTrue(mic.waitForExistence(timeout: 10), "back")
    }

    @MainActor
    func testLargeTextCardActionsRemainReachable() throws {
        continueAfterFailure = false
        for size in ["XL", "XXXL"] {
            let app = launch("reference-dark", [
                "-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibility\(size)",
                "-composer-camera-preview",
            ])
            openThread(app)
            element("composer-plus", app).tap()
            let first = element("plus-photos", app)
            XCTAssertTrue(first.waitForExistence(timeout: 10))
            for id in ["plus-photos", "plus-camera", "plus-scan", "plus-files", "plus-more"] {
                let row = element(id, app)
                XCTAssertTrue(row.waitForExistence(timeout: 5), id)
                for _ in 0..<4 where !row.isHittable {
                    let start = app.coordinate(withNormalizedOffset: CGVector(dx: 0.4, dy: 0.65))
                    start.press(forDuration: 0.1, thenDragTo: start.withOffset(CGVector(dx: 0, dy: -100)))
                }
                XCTAssertTrue(row.isHittable, id)
                XCTAssertGreaterThanOrEqual(row.frame.minX, app.frame.minX)
                XCTAssertLessThanOrEqual(row.frame.maxX, app.frame.maxX)
            }
            let shot = XCTAttachment(screenshot: app.screenshot())
            shot.name = "Reference card \(size)"
            shot.lifetime = .keepAlways
            add(shot)
        }
    }

    // MARK: -

    @MainActor
    private func customize(_ app: XCUIApplication, _ edit: () -> Void) {
        element("composer-plus", app).press(forDuration: 1.2)
        let entry = app.buttons["Customize"]
        XCTAssertTrue(entry.waitForExistence(timeout: 10), "the + offers Customize")
        entry.tap()
        XCTAssertTrue(app.buttons["Save"].waitForExistence(timeout: 10), "the editor")
        pause(0.8)
        edit()
        app.buttons["Save"].tap()
        pause(1.5)
    }

    /// Reset is the editor's last row, under every zone.
    @MainActor
    private func reset(_ app: XCUIApplication) {
        let button = app.buttons["Reset to defaults"]
        for _ in 0..<8 where !(button.exists && button.isHittable) { app.swipeUp(velocity: .fast) }
        button.tap()
    }

    @MainActor
    private func launch(_ skin: String, _ arguments: [String] = []) -> XCUIApplication {
        let app = XCUIApplication()
        app.terminate()
        app.launchArguments = [
            "-store-preview", "-AppleLanguages", "(en)", "-AppleLocale", "en_US",
            "-companion.onboarding.welcomeSeen", "YES", "-companion.onboarding.notificationsSeen", "YES",
            "-paritySkin", skin,
        ] + arguments
        app.launch()
        return app
    }

    @MainActor
    private func openThread(_ app: XCUIApplication) {
        let row = element("chat-row.preview-scout", app)
        XCTAssertTrue(row.waitForExistence(timeout: 60), "the list")
        row.tap()
        XCTAssertTrue(element("composer-plus", app).waitForExistence(timeout: 20), "the message bar")
    }

    @MainActor
    private func element(_ identifier: String, _ app: XCUIApplication) -> XCUIElement {
        app.descendants(matching: .any).matching(identifier: identifier).firstMatch
    }

    @MainActor
    private func pause(_ seconds: TimeInterval) { RunLoop.current.run(until: Date().addingTimeInterval(seconds)) }
}
