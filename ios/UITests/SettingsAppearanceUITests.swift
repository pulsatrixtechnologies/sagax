import XCTest

/// WP12 of the iOS feature parity matrix against the parity fixture: the
/// Settings search (ST11), About (ST12), notification sounds (ST3), usage by
/// bot and its history (ST10), achievements (ST9), and on an organization
/// server the Organization page and the routine delegation prompt (ST8,
/// AU19). Every write is read back through the server's API.
///
///   node ios/parity/fixture-server.mjs &                      # the solo tests
///   PARITY_ORG=1 PARITY_ORG_PHONE=1 node ios/parity/fixture-server.mjs &   # + the org tests
///   TEST_RUNNER_PARITY_ENDPOINT=... TEST_RUNNER_PARITY_TOKEN=... \
///   TEST_RUNNER_PARITY_ENVIRONMENT=... xcodebuild test \
///     -only-testing:SagaxUITests/SettingsAppearanceUITests ...
final class SettingsAppearanceUITests: XCTestCase {
    private var endpoint = ""
    private var token = ""
    private var environment: String?

    override func setUpWithError() throws {
        continueAfterFailure = false
        // phone shell only: the iPad runs the desktop shell, which ignores the phone's parity screens
        try XCTSkipIf(UIDevice.current.userInterfaceIdiom == .pad, "the phone's Settings sheet (settings-close); the iPad's is covered by DesktopSettings*UITests")
        let env = ProcessInfo.processInfo.environment
        guard let endpoint = env["PARITY_ENDPOINT"], let token = env["PARITY_TOKEN"] else {
            throw XCTSkip("no parity fixture: set TEST_RUNNER_PARITY_ENDPOINT and TEST_RUNNER_PARITY_TOKEN")
        }
        self.endpoint = endpoint
        self.token = token
        environment = env["PARITY_ENVIRONMENT"].flatMap { $0.isEmpty ? nil : $0 }
    }

    // MARK: Launch and navigation

    @MainActor
    private func launch(_ extra: [String] = []) -> XCUIApplication {
        let app = XCUIApplication()
        app.terminate()
        var arguments = [
            "-parityEndpoint", endpoint, "-parityToken", token, "-parityScreen", "12-settings-top",
            "-AppleLanguages", "(en)", "-AppleLocale", "en_US", "-achievementsLive",
        ]
        if let environment { arguments += ["-parityEnvironment", environment] }
        app.launchArguments = arguments + extra
        app.launch()
        XCTAssertTrue(app.element("settings-close").waitForExistence(timeout: 30))
        return app
    }

    /// A row of the Settings list (the root, in the desktop's order).
    @MainActor
    private func openRow(_ id: String, _ app: XCUIApplication) {
        let row = app.element(id)
        XCTAssertTrue(row.waitForExistence(timeout: 10), id)
        for _ in 0..<10 where !row.isHittable { app.swipeUp() }
        row.tap()
    }

    /// The search field at the top of Settings.
    @MainActor
    private func search(_ text: String, _ app: XCUIApplication) -> XCUIElement {
        // The reference's sheet (#4103): the search waits above the first
        // card, out of sight and out of reach; pulling the list down a
        // little shows it (a short slow drag, so the sheet stays open).
        // (Hidden, it is out of the accessibility tree too.)
        let field = app.textFields["settings-search"]
        XCTAssertTrue(app.element("settings-appearance").waitForExistence(timeout: 10))
        for _ in 0..<3 where !(field.exists && field.isHittable) {
            let start = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.35))
            start.press(forDuration: 0.1, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.47)))
        }
        XCTAssertTrue(field.waitForExistence(timeout: 5) && field.isHittable, "the pulled list shows the search")
        field.tap()
        field.typeText(text)
        return field
    }

    // MARK: API

    @discardableResult
    private func api(_ method: String, _ path: String, body: [String: Any]? = nil) -> (Int, [String: Any]) {
        var request = URLRequest(url: URL(string: endpoint + path)!, timeoutInterval: 60)
        request.httpMethod = method
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        if let body {
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = try? JSONSerialization.data(withJSONObject: body)
        }
        let done = DispatchSemaphore(value: 0)
        var result: (Int, [String: Any]) = (0, [:])
        URLSession.shared.dataTask(with: request) { data, response, _ in
            let status = (response as? HTTPURLResponse)?.statusCode ?? 0
            let json = data.flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] } ?? [:]
            result = (status, json)
            done.signal()
        }.resume()
        _ = done.wait(timeout: .now() + 70)
        return result
    }

    private func eventually(_ timeout: TimeInterval = 15, _ check: () -> Bool) -> Bool {
        let deadline = Date().addingTimeInterval(timeout)
        while Date() < deadline {
            if check() { return true }
            Thread.sleep(forTimeInterval: 0.4)
        }
        return check()
    }

    private var organization: Bool {
        let (status, body) = api("GET", "/api/org")
        return status == 200 && ((body["org"] as? [String: Any])?["identity"] as? [String: Any])?["kind"] as? String == "perspicax"
    }

    // MARK: ST11, ST12

    @MainActor
    func testSearchFindsPagesByNameAndKeyword() {
        let app = launch()
        let field = search("chime", app)
        let haptics = app.element("settings-search.haptics")
        XCTAssertTrue(haptics.waitForExistence(timeout: 5), "a keyword finds the sounds")
        XCTAssertFalse(app.element("settings-search.about").exists)
        app.buttons["Clear"].firstMatch.tap()
        field.typeText("zzqq")
        XCTAssertTrue(app.element("settings-search-empty").waitForExistence(timeout: 5))
        // A name opens its page.
        app.buttons["Clear"].firstMatch.tap()
        field.typeText("About")
        app.element("settings-search.about").tap()
        XCTAssertTrue(app.element("about-version").waitForExistence(timeout: 5))
    }

    @MainActor
    func testAboutShowsTheVersionAndTheDesktopsLinks() {
        // About is in the account menu; in Settings, the search finds it
        let app = launch()
        _ = search("About", app)
        openRow("settings-search.about", app)
        let version = app.element("about-version")
        XCTAssertTrue(version.waitForExistence(timeout: 5))
        XCTAssertTrue(version.label.hasPrefix("Version "))
        XCTAssertTrue(app.element("about-release-notes").exists)
        XCTAssertFalse(app.element("about-computer").exists, "the desktop shows no computer")
        XCTAssertTrue(app.element("about-license").exists)
    }

    // MARK: ST3

    @MainActor
    func testNotificationSoundsSwitchIsKept() {
        // #222: the sounds live in Settings > Notifications with the nudge rows
        let app = launch()
        openRow("settings-notifications", app)
        XCTAssertTrue(app.element("settings-nudge-sound.toggle").waitForExistence(timeout: 5))
        XCTAssertTrue(app.element("settings-nudge-haptic.toggle").exists)
        XCTAssertTrue(app.element("settings-notification-badge.toggle").exists)
        let toggle = app.element("settings-notification-sounds.toggle")
        XCTAssertTrue(toggle.waitForExistence(timeout: 5))
        let before = toggle.value as? String ?? "1"
        let flipped = before == "1" ? "0" : "1"
        toggle.tap()
        XCTAssertTrue(eventually(5) { toggle.value as? String == flipped })
        // Kept on this phone after a relaunch, then put back.
        let again = launch()
        openRow("settings-notifications", again)
        let kept = again.element("settings-notification-sounds.toggle")
        XCTAssertTrue(kept.waitForExistence(timeout: 5))
        XCTAssertEqual(kept.value as? String, flipped)
        kept.tap()
        XCTAssertTrue(eventually(5) { kept.value as? String == before })
    }

    // MARK: ST10

    /// Usage (#518): the signed-in person's own cost, by bot and by model.
    /// The per-bot table and the installation's history left for Sagax
    /// Business, so the page is the personal section only.
    @MainActor
    func testUsageShowsThePersonalCost() {
        let app = launch()
        let usage = app.element("settings-usage")
        XCTAssertTrue(usage.waitForExistence(timeout: 15))
        usage.tap()
        XCTAssertTrue(app.element("usage-personal-cost").waitForExistence(timeout: 15))
    }

    // MARK: ST9

    @MainActor
    func testAchievementsShowThePersonAndSaveTheSwitches() throws {
        let (status, before) = api("GET", "/api/me/achievements")
        guard status == 200 else { throw XCTSkip("this pairing keeps no achievements (\(status))") }
        let wasPublic = (before["settings"] as? [String: Any])?["public"] as? Bool ?? false
        let app = launch()
        // #220: Achievements left Settings for their own window, opened
        // from My profile (#6476), which the account menu's header opens
        XCTAssertFalse(app.element("settings-achievements").exists)
        app.element("settings-close").tap()
        let account = app.element("home-apps")
        XCTAssertTrue(account.waitForExistence(timeout: 10))
        account.tap()
        let header = app.element("account-menu.header")
        XCTAssertTrue(header.waitForExistence(timeout: 10))
        header.tap()
        let entry = app.element("my-profile-entry.achievements")
        XCTAssertTrue(entry.waitForExistence(timeout: 10))
        entry.tap()
        XCTAssertTrue(app.element("achievements-points").waitForExistence(timeout: 15))
        XCTAssertTrue(app.element("achievement.first-words").exists)

        // The category select narrows the cards: Productivity drops Getting
        // started's own.
        // Opening the page can unlock a badge: its banner takes the first
        // touch (it closes and goes no further), so the select opens on the
        // next one.
        let productivity = app.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH 'Productivity' AND elementType != %d", XCUIElement.ElementType.other.rawValue)).firstMatch
        for _ in 0..<3 where !productivity.exists {
            app.element("achievements-category").tap()
            if productivity.waitForExistence(timeout: 3) { break }
        }
        XCTAssertTrue(productivity.exists, app.debugDescription)
        productivity.tap()
        XCTAssertTrue(app.element("achievement.on-schedule").waitForExistence(timeout: 5))
        XCTAssertFalse(app.element("achievement.first-words").exists)

        // The page reported itself viewed (`achievements.viewed`); the
        // launch reported `app.opened`.
        XCTAssertTrue(eventually(10) {
            let items = self.api("GET", "/api/me/achievements").1["items"] as? [[String: Any]] ?? []
            return items.contains { ($0["current"] as? Int ?? 0) > 0 }
        })

        // "Show my points to colleagues" is the person's setting on the server.
        let toggle = app.element("achievements-public.toggle")
        for _ in 0..<12 where !toggle.isHittable { app.swipeUp() }
        toggle.tap()
        XCTAssertTrue(eventually { (self.api("GET", "/api/me/achievements").1["settings"] as? [String: Any])?["public"] as? Bool == !wasPublic })
        toggle.tap()
        XCTAssertTrue(eventually { (self.api("GET", "/api/me/achievements").1["settings"] as? [String: Any])?["public"] as? Bool == wasPublic })
    }

    // MARK: ST8, AU19 (organization server)

    @MainActor
    func testOrganizationPageShowsTheServerWithoutAFullAccessSwitch() throws {
        guard organization else { throw XCTSkip("start the fixture with PARITY_ORG=1 PARITY_ORG_PHONE=1") }
        let org = api("GET", "/api/org").1
        let admin = org["viewerRole"] as? String == "admin"
        let app = launch()
        openRow("settings-organization", app)
        XCTAssertTrue(app.element("org-name").waitForExistence(timeout: 15))
        XCTAssertEqual(app.element("org-name").label, (org["org"] as? [String: Any])?["name"] as? String)
        // #149: routines act in the owner's name, one read-only line
        XCTAssertTrue(app.element("org-delegation-state").waitForExistence(timeout: 10))

        // #531: Sharing in the organization is hidden (2026-10-15, as on the
        // desktop): the app shows the person signed in, never everyone's bots.
        let bots = api("GET", "/api/org/bots").1["bots"] as? [[String: Any]] ?? []
        if let first = bots.first?["id"] as? String {
            let row = app.element("org-bot.\(first)")
            XCTAssertFalse(row.exists, "Sharing in the organization stays hidden")
            XCTAssertFalse(app.staticTexts["Sharing in the organization"].exists)
        }

        // no organization Full access switch any more (server
        // org-full-access.ts, 2026-10-26): the bot owner's own confirmation
        // is the only gate, a saved allowFullAccess is ignored
        guard admin else { return }
        XCTAssertTrue(app.element("org-delegation-state").exists)
        for _ in 0..<4 { app.swipeUp() }
        XCTAssertFalse(app.element("org-full-access").exists, "no dead Full access switch")
        XCTAssertFalse(app.element("org-full-access.toggle").exists, "no dead Full access switch")
    }

    /// #149: a quick create on the Automations calendar no longer sends the
    /// person to a consent; the routine simply exists.
    @MainActor
    func testAQuickCreateAsksForNoConsent() throws {
        guard organization else { throw XCTSkip("start the fixture with PARITY_ORG=1 PARITY_ORG_PHONE=1") }
        let names = ["Délégation WP12 A"]
        defer { deleteRoutines(named: names) }

        let app = XCUIApplication()
        app.terminate()
        var arguments = [
            "-parityEndpoint", endpoint, "-parityToken", token, "-parityScreen", "01-home",
            "-AppleLanguages", "(en)", "-AppleLocale", "en_US",
            "-companion.onboarding.notificationsSeen", "YES",
        ]
        if let environment { arguments += ["-parityEnvironment", environment] }
        app.launchArguments = arguments
        app.launch()

        quickCreate(names[0], in: app)
        XCTAssertTrue(eventually(20) { self.routineExists(names[0]) })
        Thread.sleep(forTimeInterval: 4)
        XCTAssertFalse(app.element("routine-delegation-help").exists)
    }

    @MainActor
    private func quickCreate(_ name: String, in app: XCUIApplication) {
        if !app.segmentedControls["routines-section"].exists {
            // Routines opens from My profile, which the account menu's header opens (#6476)
            XCTAssertTrue(app.buttons["home-apps"].waitForExistence(timeout: 30))
            app.buttons["home-apps"].tap()
            let header = app.buttons["account-menu.header"]
            XCTAssertTrue(header.waitForExistence(timeout: 5))
            header.tap()
            let automations = app.buttons["my-profile-entry.routines"]
            XCTAssertTrue(automations.waitForExistence(timeout: 10))
            automations.tap()
            XCTAssertTrue(app.segmentedControls["routines-section"].waitForExistence(timeout: 15))
            app.element("automations-next").tap()
        }
        let hour = app.element(name.hasSuffix("A") ? "automations-hour.10" : "automations-hour.14")
        for _ in 0..<6 where !hour.isHittable { app.swipeUp() }
        XCTAssertTrue(hour.waitForExistence(timeout: 10))
        hour.tap()
        let title = app.element("automations-quick-title")
        XCTAssertTrue(title.waitForExistence(timeout: 10))
        title.tap()
        title.typeText(name)
        let prompt = app.element("automations-quick-prompt")
        prompt.tap()
        prompt.typeText("Texte de remplacement pour le test WP12.")
        app.element("automations-quick-save").tap()
    }

    private func routines() -> [[String: Any]] {
        api("GET", "/api/routines").1["routines"] as? [[String: Any]] ?? []
    }

    private func routineExists(_ name: String) -> Bool {
        routines().contains { $0["name"] as? String == name }
    }

    private func deleteRoutines(named names: [String]) {
        for routine in routines() where names.contains(routine["name"] as? String ?? "") {
            if let id = routine["id"] as? String { api("DELETE", "/api/routines/\(id)") }
        }
    }
}

private extension XCUIApplication {
    func element(_ identifier: String) -> XCUIElement {
        descendants(matching: .any).matching(identifier: identifier).firstMatch
    }
}
