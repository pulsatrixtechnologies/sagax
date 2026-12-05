import XCTest

/// Run against the solo parity fixture, with PARITY_CONFIG_ENDPOINT pointing
/// at its loopback server (the endpoint in session.json may be a proxy).
final class MyProfileUITests: XCTestCase {
    @MainActor
    func testServerSwitchAndProfileNavigation() async throws {
        continueAfterFailure = false
        let env = ProcessInfo.processInfo.environment
        guard let endpoint = env["PARITY_ENDPOINT"], let token = env["PARITY_TOKEN"],
              let configEndpoint = env["PARITY_CONFIG_ENDPOINT"],
              let url = URL(string: configEndpoint + "/api/config") else {
            throw XCTSkip("Run with the isolated parity fixture and its config endpoint.")
        }

        let app = XCUIApplication()
        app.launchArguments = [
            "-parityEndpoint", endpoint, "-parityToken", token, "-parityIPadScreen", "main",
            "-home-apps-menu-preview", "-AppleLanguages", "(en)", "-AppleLocale", "en_US",
            "-companion.onboarding.welcomeSeen", "YES", "-companion.onboarding.notificationsSeen", "YES",
        ]
        if let environment = env["PARITY_ENVIRONMENT"], !environment.isEmpty {
            app.launchArguments += ["-parityEnvironment", environment]
        }

        try await setProfileSwitch(false, url: url)
        app.launch()
        let sidebar = app.buttons["desktop-sidebar-account"]
        let phone = UIDevice.current.userInterfaceIdiom == .phone
        if phone {
            XCTAssertTrue(app.buttons["account-menu.automations"].waitForExistence(timeout: 20))
            XCTAssertTrue(app.buttons["account-menu.memory"].exists)
            XCTAssertFalse(app.buttons["account-menu.header"].exists)
        } else {
            XCTAssertTrue(sidebar.waitForExistence(timeout: 20))
            sidebar.tap()
            XCTAssertTrue(app.buttons["desktop-menu.tools"].waitForExistence(timeout: 5))
            XCTAssertFalse(app.buttons["desktop-menu.my-profile"].exists)
        }
        app.terminate()

        try await setProfileSwitch(true, url: url)
        app.launch()
        if phone {
            let header = app.buttons["account-menu.header"]
            XCTAssertTrue(header.waitForExistence(timeout: 20))
            XCTAssertFalse(app.buttons["account-menu.automations"].exists)
            XCTAssertFalse(app.buttons["account-menu.memory"].exists)
            header.tap()
        } else {
            XCTAssertTrue(sidebar.waitForExistence(timeout: 20))
            sidebar.tap()
            let entry = app.buttons["desktop-menu.my-profile"]
            XCTAssertTrue(entry.waitForExistence(timeout: 10))
            XCTAssertFalse(app.buttons["desktop-menu.tools"].exists)
            entry.tap()
            XCTAssertTrue(sidebar.isHittable)
        }

        let memory = app.buttons["my-profile-entry.memory"]
        XCTAssertTrue(memory.waitForExistence(timeout: 10))
        memory.tap()
        let back = app.buttons["my-profile-back"]
        XCTAssertTrue(back.waitForExistence(timeout: 10))
        back.tap()
        XCTAssertTrue(memory.exists)
        memory.tap()
        app.buttons["my-profile-pill"].tap()
        XCTAssertTrue(memory.exists)
        app.buttons["my-profile-close"].tap()
        XCTAssertFalse(memory.waitForExistence(timeout: 3))
    }

    private func setProfileSwitch(_ enabled: Bool, url: URL) async throws {
        var request = URLRequest(url: url)
        request.httpMethod = "PUT"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try JSONEncoder().encode(["features": ["profilePage": enabled]])
        let (_, response) = try await URLSession.shared.data(for: request)
        XCTAssertEqual((response as? HTTPURLResponse)?.statusCode, 200)
    }
}
