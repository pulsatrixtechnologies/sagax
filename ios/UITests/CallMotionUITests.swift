import XCTest

/// Run on both phone and tablet. The tablet's desktop conversation keeps
/// the pill even in Duet. Capture only the call, after the chat has opened.
final class CallMotionUITests: XCTestCase {
    /// The first question to a cold simulator can wait past its limit: open the app once, ask nothing.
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
            XCTAssertTrue(end.isHittable)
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
