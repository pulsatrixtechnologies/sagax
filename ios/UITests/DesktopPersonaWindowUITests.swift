import XCTest

/// The bot's profile page in the main column (#2136 / #1939): a tap on the
/// bot panel's mascot opens Appearance, and Edit bot in the panel's
/// context menu opens the profile root (General | Knowledge).
///
///   bash ipad-uitests-<prefix>.sh DesktopPersonaWindowUITests
final class DesktopPersonaWindowUITests: XCTestCase {
    private var endpoint = ""
    private var token = ""
    private var environment: String?

    override func setUpWithError() throws {
        continueAfterFailure = false
        let env = ProcessInfo.processInfo.environment
        guard let endpoint = env["PARITY_ENDPOINT"], let token = env["PARITY_TOKEN"], !token.isEmpty else {
            throw XCTSkip("no parity fixture: set TEST_RUNNER_PARITY_ENDPOINT and TEST_RUNNER_PARITY_TOKEN")
        }
        guard UIDevice.current.userInterfaceIdiom == .pad else { throw XCTSkip("the desktop shell is the iPad's") }
        self.endpoint = endpoint
        self.token = token
        environment = env["PARITY_ENVIRONMENT"].flatMap { $0.isEmpty ? nil : $0 }
    }

    @MainActor
    private func launch(_ screen: String, accessibilityText: Bool = false) -> XCUIApplication {
        XCUIDevice.shared.orientation = .landscapeLeft
        let app = XCUIApplication()
        app.terminate()
        var arguments = [
            "-parityEndpoint", endpoint, "-parityToken", token, "-parityIPadScreen", screen,
            "-AppleLanguages", "(en)", "-AppleLocale", "en_US",
            "-companion.onboarding.welcomeSeen", "YES",
            "-companion.onboarding.notificationsSeen", "YES",
            "-companion.sidebarPrefs.parity-harness", "{}",
        ]
        if let environment { arguments += ["-parityEnvironment", environment] }
        if accessibilityText {
            arguments += ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"]
        }
        app.launchArguments = arguments
        app.launch()
        XCTAssertTrue(app.buttons["desktop-sidebar-account"].waitForExistence(timeout: 30), "the desktop shell")
        return app
    }

    private func api(_ method: String, _ path: String, _ body: [String: Any]? = nil) throws -> Any? {
        var request = URLRequest(url: try XCTUnwrap(URL(string: endpoint + path)))
        request.httpMethod = method
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        if let body {
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = try JSONSerialization.data(withJSONObject: body)
        }
        let done = expectation(description: "\(method) \(path)")
        var result: Data?
        URLSession.shared.dataTask(with: request) { data, _, _ in result = data; done.fulfill() }.resume()
        wait(for: [done], timeout: 30)
        return result.flatMap { try? JSONSerialization.jsonObject(with: $0) }
    }

    private func ara() throws -> [String: Any]? {
        let payload = try api("GET", "/api/bots")
        let bots = (payload as? [[String: Any]]) ?? ((payload as? [String: Any])?["bots"] as? [[String: Any]]) ?? []
        return bots.first { $0["name"] as? String == "Ara" }
    }

    private func eventually(_ what: String, timeout: TimeInterval = 20, _ check: () throws -> Bool) throws {
        let deadline = Date().addingTimeInterval(timeout)
        while Date() < deadline {
            if try check() { return }
            RunLoop.current.run(until: Date().addingTimeInterval(0.5))
        }
        XCTFail("never true: \(what)")
    }

    private func element(_ app: XCUIApplication, _ id: String) -> XCUIElement {
        app.descendants(matching: .any)[id].firstMatch
    }

    @MainActor
    func testAccessibilityPanelKeepsCloseInsideWindow() {
        let app = launch("panel-details", accessibilityText: true)
        let close = element(app, "desktop-panel-close")
        XCTAssertTrue(close.waitForExistence(timeout: 40))
        XCTAssertTrue(app.frame.contains(close.frame), "Close must fit completely inside the window")
        XCTAssertTrue(close.isHittable)
        let panel = element(app, "desktop-bot-panel")
        XCTAssertLessThanOrEqual(panel.frame.maxX, app.frame.maxX)
        for control in panel.switches.allElementsBoundByIndex {
            XCTAssertLessThanOrEqual(control.frame.maxX, app.frame.maxX)
        }
    }

    @MainActor
    func testAvatarTapOpensThePickerAndEditBotOpensTheProfile() throws {
        let before = try XCTUnwrap(try ara())
        let id = try XCTUnwrap(before["id"] as? String)
        defer { _ = try? api("PATCH", "/api/bots/\(id)", ["color": "purple", "mascotLook": ["character": "owl"], "mascotSkin": "none"]) }
        _ = try api("PATCH", "/api/bots/\(id)", ["color": "purple", "mascotLook": ["character": "owl"], "mascotSkin": "none"])

        let app = launch("panel-details")
        let avatar = element(app, "desktop-panel-avatar")
        XCTAssertTrue(avatar.waitForExistence(timeout: 30), "the panel's mascot")
        avatar.tap()

        let host = element(app, "desktop-bot-profile-host")
        let picker = element(app, "persona-appearance")
        XCTAssertTrue(picker.waitForExistence(timeout: 10))
        XCTAssertFalse(host.exists)
        let reset = element(app, "persona-appearance.reset")
        for tab in ["bot", "characters", "generate", "upload"] {
            let control = element(app, "persona-appearance.tab.\(tab)")
            XCTAssertTrue(control.exists)
            XCTAssertEqual(control.frame.midY, reset.frame.midY, accuracy: 2)
            XCTAssertLessThan(control.frame.maxX, reset.frame.minX)
        }
        element(app, "persona-appearance.color.teal").tap()
        try eventually("the color saves immediately") { try ara()?["color"] as? String == "teal" }
        reset.tap()
        try eventually("Reset restores the opening color") { try ara()?["color"] as? String == "purple" }
        app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.2)).tap()
        try eventually("a tap outside closes the picker") { !picker.exists }

        let identity = element(app, "bot-panel.identity")
        XCTAssertTrue(identity.waitForExistence(timeout: 10), "the panel stays open")
        identity.press(forDuration: 1.2)
        let editBot = app.buttons["Edit bot"].firstMatch
        XCTAssertTrue(editBot.waitForExistence(timeout: 5), "Edit bot in the context menu")
        editBot.tap()
        XCTAssertTrue(host.waitForExistence(timeout: 10), "Edit bot opens the profile")
        XCTAssertTrue(element(app, "bot-profile-page").waitForExistence(timeout: 5), "the bot profile page")
        let general = element(app, "bot-profile-tab.general")
        let knowledge = element(app, "bot-profile-tab.knowledge")
        let name = element(app, "bot-profile-name")
        try eventually("profile root shows General / Knowledge", timeout: 10) {
            (general.exists && knowledge.exists) || name.exists
        }
        XCTAssertFalse(element(app, "bot-profile-tab.settings").exists, "Settings is folded into General")
    }
}
