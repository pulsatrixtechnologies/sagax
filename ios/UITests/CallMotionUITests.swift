import XCTest

/// Run on both phone and tablet. The tablet's desktop conversation keeps
/// the pill even in Duet. Capture only the call, after the chat has opened.
final class CallMotionUITests: XCTestCase {
    @MainActor
    func testCallAtRestAndSpeaking() {
        continueAfterFailure = false
        XCUIDevice.shared.orientation = .portrait
        let device = UIDevice.current.userInterfaceIdiom == .pad ? "ipad" : "iphone"
        for skin in ["reference-light", "reference-dark", "duet-light", "duet-dark"] {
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
}
