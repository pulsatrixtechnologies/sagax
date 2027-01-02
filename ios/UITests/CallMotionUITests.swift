import XCTest

/// Run on both phone and tablet. The tablet's desktop conversation keeps
/// the pill even in Duet. Capture only the call, after the chat has opened.
final class CallMotionUITests: XCTestCase {
    /// The first questions to a cold simulator can wait past their limit, which is a failure by
    /// itself: open the app once, and ask it something whose failure counts for nothing.
    @MainActor private static var warm = false

    @MainActor
    func testReferenceLight() { play("reference-light") }
    @MainActor
    func testReferenceDark() { play("reference-dark") }
    @MainActor
    func testDuetLight() { play("duet-light") }
    @MainActor
    func testDuetDark() { play("duet-dark") }

    @MainActor
    private func play(_ skin: String) {
        continueAfterFailure = false
        XCUIDevice.shared.orientation = .portrait
        let device = UIDevice.current.userInterfaceIdiom == .pad ? "ipad" : "iphone"
        if !Self.warm {
            Self.warm = true
            let app = XCUIApplication()
            app.launchArguments = ["-store-preview"]
            app.launch()
            sleep(40)
            let options = XCTExpectedFailure.Options()
            options.isStrict = false
            continueAfterFailure = true
            XCTExpectFailure("a cold simulator", options: options) {
                for _ in 0..<3 { _ = app.buttons.firstMatch.waitForExistence(timeout: 20) }
                _ = XCUIScreen.main.screenshot()
            }
            continueAfterFailure = false
            app.terminate()
        }
        for sample in ["rest", "speaking"] {
            let app = XCUIApplication()
            app.launchArguments = [
                "-store-preview", "-paritySkin", skin,
                "-AppleLanguages", "(en)", "-AppleLocale", "en_US", "-companion.prefs.language", "en",
                "-companion.onboarding.welcomeSeen", "YES",
                "-companion.onboarding.notificationsSeen", "YES",
                "-call-preview", sample
            ]
            if skin.hasPrefix("duet") {
                app.launchArguments += ["-duet-primary", "preview-scout"]
            }
            if device == "ipad" || !skin.hasPrefix("duet") {
                app.launchArguments += ["-previewOpenBot", "preview-scout"]
            }
            app.launch()
            let elements = app.descendants(matching: .any)
            let end = elements["call-end"].firstMatch
            XCTAssertTrue(end.waitForExistence(timeout: 45))
            let avatar = elements["call-avatar"].firstMatch
            XCTAssertTrue(avatar.waitForExistence(timeout: 15))
            // Allow the bounded Duet entrance and a full wave to finish.
            sleep(3)
            let pill = elements["call-pill"].firstMatch
            let expectsPage = skin.hasPrefix("duet") && (device == "iphone" || app.frame.width < 768)
            XCTAssertEqual(pill.exists, !expectsPage)
            let surface = expectsPage ? avatar : pill
            if expectsPage {
                // the bot stands in the middle of the screen, not in the header
                let opened = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
                    avatar.frame.midY > app.frame.height * 0.35
                }, object: nil)
                let result = XCTWaiter.wait(for: [opened], timeout: 40)
                if result != .completed {
                    let closed = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
                    closed.name = "\(device)-\(skin)-call-\(sample)-closed"
                    closed.lifetime = .keepAlways
                    add(closed)
                }
                XCTAssertEqual(result, .completed, "The call page did not open on \(skin)")
            }
            // the page is still coming in on a slow simulator
            let reachable = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in end.isHittable }, object: nil)
            XCTAssertEqual(XCTWaiter.wait(for: [reachable], timeout: 30), .completed, "End cannot be pressed on \(skin)")
            XCTAssertFalse(surface.frame.isEmpty)
            let status = sample == "speaking" ? "Speaking" : "Listening"
            XCTAssertTrue((avatar.value as? String)?.contains(status) == true, "Expected \(status) on \(skin)")
            let shot = XCTAttachment(screenshot: surface.screenshot())
            shot.name = "\(device)-\(skin)-call-\(sample)"
            shot.lifetime = .keepAlways
            add(shot)
            app.terminate()
        }
    }
}
