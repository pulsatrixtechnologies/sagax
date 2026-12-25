import XCTest

/// Run against the solo parity fixture. My profile is for everyone (#6476):
/// no server setting turns it on.
final class MyProfileUITests: XCTestCase {
    @MainActor
    func testProfileNavigation() async throws {
        continueAfterFailure = false
        let env = ProcessInfo.processInfo.environment
        guard let endpoint = env["PARITY_ENDPOINT"], let token = env["PARITY_TOKEN"] else {
            throw XCTSkip("Run with the isolated parity fixture.")
        }

        let app = XCUIApplication()
        app.launchArguments = [
            "-parityEndpoint", endpoint, "-parityToken", token, "-parityIPadScreen", "main",
            "-AppleLanguages", "(en)", "-AppleLocale", "en_US",
            "-companion.onboarding.welcomeSeen", "YES", "-companion.onboarding.notificationsSeen", "YES",
        ]
        if let environment = env["PARITY_ENVIRONMENT"], !environment.isEmpty {
            app.launchArguments += ["-parityEnvironment", environment]
        }

        app.launch()
        let sidebar = app.buttons["desktop-sidebar-account"]
        let phone = UIDevice.current.userInterfaceIdiom == .phone
        if phone {
            let apps = app.buttons["home-apps"]
            XCTAssertTrue(apps.waitForExistence(timeout: 20))
            apps.tap()
            let header = app.menuRow("account-menu.header")
            XCTAssertTrue(header.waitForExistence(timeout: 20))
            XCTAssertFalse(app.menuRow("account-menu.automations").exists)
            XCTAssertFalse(app.menuRow("account-menu.memory").exists)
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
}
