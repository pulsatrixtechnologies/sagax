import XCTest

/// Duet's first screen (#9616): the thread rests at one place [M-20261222-002].
///
/// A thread a little shorter than the room between the header and the bars
/// once came down by the height of that free room when the + card opened, and
/// stayed there after the card closed and after a sheet; at launch it showed,
/// dropped, and came back, or stayed down. The end of a card that waits for an
/// answer then stood under the message bar.
///
/// Read here by the place of the first message: at launch, a moment later,
/// with the + card open, closed, after a sheet, after the phone turned and
/// came back, and over several launches in a row. On the demo, by taps only.
/// The two threads are the ones that are short on a tall phone: a finished
/// call (a card the layout does not redraw) and the demo's own first screen.
final class DuetThreadRestUITests: XCTestCase {
    private let threads: [(name: String, arguments: [String])] = [
        ("a finished call", ["-outbound-preview", "-outbound-set", "completed", "-duet-primary", "preview-outbound-completed"]),
        ("the first screen of the demo", []),
    ]

    /// Pull through a quarter of the screen. On a tall phone the short
    /// thread used to stay above its resting position by its spare height.
    @MainActor
    func testShortThreadReturnsAfterPull() throws {
        continueAfterFailure = false
        XCUIDevice.shared.orientation = .portrait
        let app = XCUIApplication()
        app.launchArguments = [
            "-store-preview", "-AppleLanguages", "(fr-CA)", "-AppleLocale", "fr_CA",
            "-companion.onboarding.welcomeSeen", "YES",
            "-companion.onboarding.notificationsSeen", "YES",
            "-paritySkin", "duet-dark",
        ]
        app.launch()
        let first = element("message-scout-user", in: app)
        XCTAssertTrue(first.waitForExistence(timeout: 60))
        pause(3)
        let rest = first.frame.minY
        try XCTSkipIf(rest < app.frame.height * 0.2, "This phone needs to scroll to show the whole thread")
        let from = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.40))
        let to = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.65))
        for speed in [XCUIGestureVelocity(400), XCUIGestureVelocity(950), XCUIGestureVelocity(2000)] {
            from.press(forDuration: 0.05, thenDragTo: to, withVelocity: speed, thenHoldForDuration: 0)
            pause(3)
            XCTAssertEqual(first.frame.minY, rest, accuracy: 0.5, "The short thread stayed displaced after a pull")
        }
    }

    @MainActor
    func testTheThreadRestsAtOnePlace() throws {
        continueAfterFailure = false
        XCUIDevice.shared.orientation = .portrait
        let app = XCUIApplication()
        for thread in threads {
            var rest: CGFloat?
            for run in 1...3 {
                app.terminate()
                app.launchArguments = [
                    "-store-preview",
                    "-AppleLanguages", "(en)", "-AppleLocale", "en_US",
                    "-companion.onboarding.welcomeSeen", "YES",
                    "-companion.onboarding.notificationsSeen", "YES",
                    "-paritySkin", "duet-dark",
                ] + thread.arguments
                app.launch()

                let message = app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH 'message-'")).firstMatch
                XCTAssertTrue(message.waitForExistence(timeout: 60), "\(thread.name): its first message")
                let plus = element("composer-plus", in: app)
                XCTAssertTrue(plus.waitForExistence(timeout: 20), "\(thread.name): the message bar")
                let moment = "\(thread.name), launch \(run)"

                // at launch, then once everything the screen reads on opening has come
                pause(1)
                let first = message.frame.minY
                XCTAssertGreaterThan(first, 0, "\(moment): the first message is on screen")
                if let rest { XCTAssertEqual(first, rest, accuracy: 0.5, "\(moment): the same place as at the launch before") }
                rest = rest ?? first
                pause(4)
                XCTAssertEqual(message.frame.minY, first, accuracy: 0.5, "\(moment): the thread moved in the seconds after the launch")

                // the + card, open then closed
                plus.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
                XCTAssertTrue(element("plus-more", in: app).waitForExistence(timeout: 10), "\(moment): the + card")
                pause(1)
                XCTAssertEqual(message.frame.minY, first, accuracy: 0.5, "\(moment): the thread moved when the + card opened")
                plus.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
                pause(1.5)
                XCTAssertFalse(element("plus-more", in: app).exists, "\(moment): the + card is closed")
                XCTAssertEqual(message.frame.minY, first, accuracy: 0.5, "\(moment): the thread stayed moved once the + card closed")

                // a sheet over the conversation, then closed
                let model = element("composer-model", in: app)
                if model.exists {
                    model.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
                    let done = app.buttons["Done"]
                    XCTAssertTrue(done.waitForExistence(timeout: 10), "\(moment): the model sheet")
                    done.tap()
                    expectation(for: NSPredicate(format: "exists == false"), evaluatedWith: done)
                    waitForExpectations(timeout: 10)
                    pause(1.5)
                    XCTAssertEqual(message.frame.minY, first, accuracy: 0.5, "\(moment): the thread moved after a sheet")
                }

                // the phone turned on its side, and back
                if run == 1 {
                    XCUIDevice.shared.orientation = .landscapeLeft
                    pause(2.5)
                    XCUIDevice.shared.orientation = .portrait
                    pause(2.5)
                    XCTAssertEqual(message.frame.minY, first, accuracy: 0.5, "\(moment): the thread moved after the phone turned and came back")
                }
            }
        }
    }

    private func element(_ identifier: String, in app: XCUIApplication) -> XCUIElement {
        app.descendants(matching: .any).matching(identifier: identifier).firstMatch
    }

    @MainActor
    private func pause(_ seconds: TimeInterval) {
        RunLoop.current.run(until: Date().addingTimeInterval(seconds))
    }
}
