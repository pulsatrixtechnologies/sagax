import XCTest

/// Settings > Appearance > App icon on the iPhone and the iPad, against the
/// parity fixture server: a tile changes the app's icon, the system keeps it
/// across a relaunch and Reset brings the default back.
///
///   node ios/parity/fixture-server.mjs &
///   TEST_RUNNER_PARITY_ENDPOINT=... TEST_RUNNER_PARITY_TOKEN=... \
///   xcodebuild test -only-testing:SagaxUITests/AppIconUITests ...
///
/// `TEST_RUNNER_APP_ICON_CHOICES` (ids, comma separated) picks which tiles,
/// `TEST_RUNNER_APP_ICON_SHOTS` (a folder of the Mac) keeps the screens and
/// the Home Screen icon, `TEST_RUNNER_APP_ICON_LANG` sets the language.
/// Skipped without a fixture.
final class AppIconUITests: XCTestCase {
    private var endpoint = ""
    private var token = ""
    private let env = ProcessInfo.processInfo.environment

    private var pad: Bool { UIDevice.current.userInterfaceIdiom == .pad }

    override func setUpWithError() throws {
        continueAfterFailure = false
        guard let endpoint = env["PARITY_ENDPOINT"], let token = env["PARITY_TOKEN"], !token.isEmpty else {
            throw XCTSkip("no parity fixture: set TEST_RUNNER_PARITY_ENDPOINT and TEST_RUNNER_PARITY_TOKEN")
        }
        self.endpoint = endpoint
        self.token = token
    }

    @MainActor
    func testATileChangesTheIconTheChoiceStaysAndResetRestoresTheDefault() {
        let choices = (env["APP_ICON_CHOICES"] ?? "owl:snowy,sagax-owl").split(separator: ",").map(String.init)
        var app = launch()
        open(app)
        shot("00-picker-default")
        shotHome(app, "home-00-default")

        for (index, id) in choices.enumerated() {
            let tile = app.buttons["appIcon.tile.\(id)"]
            bring(tile, in: app)
            tile.tap()
            acknowledge(app, keep: index == 0 ? "01-system-alert" : nil)
            restorePickerIfDismissed(&app, identifier: "appIcon.tile.\(id)")
            XCTAssertTrue(app.buttons["appIcon.tile.\(id)"].waitForSelected(), "\(id) is not selected")
            shot("picker-\(id.replacingOccurrences(of: ":", with: "-"))")
            shotHome(app, "home-\(id.replacingOccurrences(of: ":", with: "-"))")
        }

        guard let last = choices.last else { return }
        app.terminate()
        app = launch()
        open(app)
        let kept = app.buttons["appIcon.tile.\(last)"]
        bring(kept, in: app)
        XCTAssertTrue(kept.isSelected, "\(last) is not kept after a relaunch")
        shot("kept-after-relaunch")
        shotHome(app, "home-after-relaunch")

        let reset = app.buttons["appIcon.reset"]
        bring(reset, in: app)
        shot("before-reset")
        reset.tap()
        acknowledge(app, keep: nil)
        restorePickerIfDismissed(&app, identifier: "appIcon.reset")
        XCTAssertTrue(app.buttons["appIcon.reset"].waitForDisabled(), "Reset left an alternate icon")
        shot("after-reset")
        shotHome(app, "home-after-reset")
    }

    /// On iPad the system confirmation can dismiss the settings window.
    /// Return to Appearance and check the persisted state without tapping
    /// the choice again.
    @MainActor
    private func restorePickerIfDismissed(_ app: inout XCUIApplication, identifier: String) {
        guard pad, !app.buttons[identifier].exists, !app.buttons["settings.appIcon"].exists else { return }
        app = launch()
        open(app)
        bring(app.buttons[identifier], in: app)
    }

    @MainActor
    private func launch() -> XCUIApplication {
        if pad { XCUIDevice.shared.orientation = .landscapeLeft }
        let app = XCUIApplication()
        app.terminate()
        let language = env["APP_ICON_LANG"] ?? "en"
        app.launchArguments = [
            "-paritySkin", "system", "-parityEndpoint", endpoint, "-parityToken", token,
            "-AppleLanguages", "(\(language))", "-AppleLocale", language == "fr" ? "fr_CA" : "en_US",
            "-companion.onboarding.welcomeSeen", "YES",
            "-companion.onboarding.notificationsSeen", "YES",
        ] + (pad ? ["-parityIPadScreen", "settings-appearance"]
                 : ["-parityScreen", "12-settings-top", "-paritySettingsRoute", "appearance"])
        if let environment = env["PARITY_ENVIRONMENT"], !environment.isEmpty {
            app.launchArguments += ["-parityEnvironment", environment]
        }
        app.launch()
        return app
    }

    @MainActor
    private func open(_ app: XCUIApplication) {
        let row = app.buttons["settings.appIcon"]
        bring(row, in: app)
        shot("row-closed")
        row.tap()
    }

    /// Scrolls the settings page until the element can be tapped.
    @MainActor
    private func bring(_ element: XCUIElement, in app: XCUIApplication) {
        _ = element.waitForExistence(timeout: 20)
        let window = app.windows.firstMatch
        // The tablet scrolls inside DesktopModalGeometry, not the whole
        // window. XCTest can report a visible pill as unhittable there.
        // Use its frame inside the page and let the actual tap verify it.
        let bounds = window.frame
        let pageHeight = min(700, bounds.height - 96)
        let page = bounds.insetBy(dx: 0, dy: (bounds.height - pageHeight) / 2 + 12)
        for step in 0..<40 {
            let frame = element.exists ? element.frame : .zero
            if pad {
                if !frame.isEmpty, page.contains(frame) { return }
            } else if element.exists, element.isHittable, frame.maxY < bounds.height * 0.92 {
                return
            }
            let up = !frame.isEmpty ? frame.midY > bounds.midY : step < 20
            let from = window.coordinate(withNormalizedOffset: CGVector(dx: 0.62, dy: up ? 0.68 : 0.4))
            let to = window.coordinate(withNormalizedOffset: CGVector(dx: 0.62, dy: up ? 0.42 : 0.66))
            from.press(forDuration: 0.05, thenDragTo: to, withVelocity: .slow, thenHoldForDuration: 0.2)
        }
        XCTFail("\(element) cannot be reached")
    }

    /// The system's own "You have changed the icon" alert.
    @MainActor
    private func acknowledge(_ app: XCUIApplication, keep name: String?) {
        let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        let deadline = Date().addingTimeInterval(15)
        while Date() < deadline {
            for alert in [app.alerts.firstMatch, springboard.alerts.firstMatch] where alert.exists {
                if let name { shot(name) }
                alert.buttons.firstMatch.tap()
                XCTAssertTrue(alert.waitForNonExistenceCompat(timeout: 5))
                return
            }
            RunLoop.current.run(until: Date().addingTimeInterval(0.2))
        }
        XCTFail("the system showed no alert for the icon change")
    }

    @MainActor
    private func shotHome(_ app: XCUIApplication, _ name: String) {
        guard env["APP_ICON_SHOTS"] != nil else { return }
        XCUIDevice.shared.press(.home)
        let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        let icon = springboard.icons["Sagax"].firstMatch
        _ = icon.waitForExistence(timeout: 10)
        for _ in 0..<4 where !(icon.exists && icon.isHittable) { springboard.swipeLeft() }
        XCTAssertTrue(icon.isHittable, "Sagax is not on the Home Screen")
        // the system redraws the icon a moment after the change
        RunLoop.current.run(until: Date().addingTimeInterval(1.5))
        shot(name)
        write(icon.screenshot(), "icon-" + name)
        app.activate()
    }

    @MainActor
    private func shot(_ name: String) {
        RunLoop.current.run(until: Date().addingTimeInterval(0.6))
        write(XCUIScreen.main.screenshot(), name)
    }

    private func write(_ screenshot: XCUIScreenshot, _ name: String) {
        guard let folder = env["APP_ICON_SHOTS"] else { return }
        let url = URL(fileURLWithPath: folder).appendingPathComponent("\(name).png")
        XCTAssertNoThrow(try screenshot.pngRepresentation.write(to: url))
    }
}

private extension XCUIElement {
    func waitForSelected(timeout: TimeInterval = 10) -> Bool {
        wait(until: { $0.isSelected }, timeout: timeout)
    }

    func waitForDisabled(timeout: TimeInterval = 10) -> Bool {
        wait(until: { !$0.isEnabled }, timeout: timeout)
    }

    func waitForNonExistenceCompat(timeout: TimeInterval) -> Bool {
        wait(until: { !$0.exists }, timeout: timeout)
    }

    private func wait(until done: (XCUIElement) -> Bool, timeout: TimeInterval) -> Bool {
        let deadline = Date().addingTimeInterval(timeout)
        while !done(self) {
            if Date() > deadline { return false }
            RunLoop.current.run(until: Date().addingTimeInterval(0.2))
        }
        return true
    }
}
