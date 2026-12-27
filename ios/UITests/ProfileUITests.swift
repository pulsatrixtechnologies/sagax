import XCTest

/// The bot panel (03 to 10: Details, Library, More, the avatar editor and
/// the top bar menu) and its routine screens (05, 06) against the parity
/// fixture server: every action is a real request, and each test reads
/// the result back from the server's API.
///
/// Start the fixture first and pass its session to the test runner:
///
///   node ios/parity/fixture-server.mjs &
///   TEST_RUNNER_PARITY_ENDPOINT=... TEST_RUNNER_PARITY_TOKEN=... \
///   TEST_RUNNER_PARITY_ENVIRONMENT=... xcodebuild test \
///     -only-testing:SagaxUITests/ProfileUITests ...
///
/// Without those variables the tests skip.
final class ProfileUITests: XCTestCase {
    private var endpoint = ""
    private var token = ""
    private var environment: String?

    override func setUpWithError() throws {
        continueAfterFailure = false
        let env = ProcessInfo.processInfo.environment
        guard let endpoint = env["PARITY_ENDPOINT"], let token = env["PARITY_TOKEN"] else {
            throw XCTSkip("no parity fixture: set TEST_RUNNER_PARITY_ENDPOINT and TEST_RUNNER_PARITY_TOKEN")
        }
        self.endpoint = endpoint
        self.token = token
        environment = env["PARITY_ENVIRONMENT"].flatMap { $0.isEmpty ? nil : $0 }
        // the phone's bot panel (profile-name, panel-edit, mascot) and its profile page; the iPad shows
        // the desktop panel and the persona window, covered by testIPad* and the Desktop* suites
        try XCTSkipIf(UIDevice.current.userInterfaceIdiom == .pad && !name.contains("testIPad"),
                      "the phone's bot panel; the iPad's desktop panel is covered by testIPad* and Desktop* suites")
    }

    // MARK: Launch

    @MainActor
    private func launch(screen: String, chatName: String? = nil, language: String = "en", skin: String? = nil) -> XCUIApplication {
        let app = XCUIApplication()
        app.terminate()
        var arguments = [
            "-parityEndpoint", endpoint, "-parityToken", token, "-parityScreen", screen,
            "-AppleLanguages", "(\(language))", "-AppleLocale", language == "fr" ? "fr_CA" : "en_US",
            "-companion.onboarding.welcomeSeen", "YES",
            "-companion.onboarding.notificationsSeen", "YES",
        ]
        if let chatName { arguments += ["-parityChat", chatName] }
        if let environment { arguments += ["-parityEnvironment", environment] }
        // PARITY_SKIN=system follows the simulator's light or dark appearance
        if let skin = skin ?? ProcessInfo.processInfo.environment["PARITY_SKIN"], !skin.isEmpty { arguments += ["-paritySkin", skin] }
        app.launchArguments = arguments
        app.launch()
        return app
    }

    /// Ara's bot panel, opened from her chat by the parity launcher.
    @MainActor
    private func launchProfile() -> XCUIApplication {
        let app = launch(screen: "03-profile-info")
        // the first launch of a run installs and starts cold, and can come up
        // without its arguments (Welcome, unpaired): launch it once more
        let name = element("profile-name", in: app)
        if !name.waitForExistence(timeout: 60), element("welcome-settings", in: app).exists {
            app.terminate()
            app.launch()
        }
        XCTAssertTrue(name.waitForExistence(timeout: 60))
        return app
    }

    @MainActor
    private func openAvatarEditor(in app: XCUIApplication) {
        let mascot = element("profile-mascot", in: app)
        XCTAssertTrue(mascot.waitForExistence(timeout: 10))
        mascot.tap()
        XCTAssertTrue(element("persona-appearance.reset", in: app).waitForExistence(timeout: 15))
    }

    @MainActor
    private func launchAvatarEditor() -> XCUIApplication {
        let app = launchProfile()
        openAvatarEditor(in: app)
        return app
    }

    /// The more control opens the bot's menu (#2157, #4101).
    private func openBotMenu(in app: XCUIApplication) {
        let more = element("panel-more", in: app)
        XCTAssertTrue(more.waitForExistence(timeout: 10))
        more.tap()
    }

    private func element(_ id: String, in app: XCUIApplication) -> XCUIElement {
        app.descendants(matching: .any)[id].firstMatch
    }

    /// The Routines row opens the bot's routines page (#2157, #4101).
    private func openRoutines(in app: XCUIApplication) {
        let row = element("panel-row.routines", in: app)
        XCTAssertTrue(row.waitForExistence(timeout: 15), "the panel offers its Routines row")
        row.tap()
        XCTAssertTrue(element("profile-add-routine", in: app).waitForExistence(timeout: 15))
    }

    private func scrollTo(_ element: XCUIElement, in app: XCUIApplication) {
        let scroll = app.scrollViews["profile-scroll"].firstMatch
        for _ in 0..<6 where !element.isHittable {
            scroll.swipeUp()
        }
    }

    // MARK: API

    @discardableResult
    private func api(_ method: String, _ path: String, _ body: [String: Any]? = nil) throws -> Any? {
        var request = URLRequest(url: try XCTUnwrap(URL(string: endpoint + path)))
        request.httpMethod = method
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        if let body {
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = try JSONSerialization.data(withJSONObject: body)
        }
        let done = expectation(description: "\(method) \(path)")
        var result: (Data?, URLResponse?) = (nil, nil)
        URLSession.shared.dataTask(with: request) { data, response, _ in
            result = (data, response)
            done.fulfill()
        }.resume()
        wait(for: [done], timeout: 20)
        let status = (result.1 as? HTTPURLResponse)?.statusCode ?? 0
        XCTAssertTrue((200...299).contains(status), "\(method) \(path) -> \(status)")
        guard let data = result.0, !data.isEmpty else { return nil }
        return try JSONSerialization.jsonObject(with: data)
    }

    private func bots() throws -> [[String: Any]] {
        (try api("GET", "/api/bots") as? [String: Any])?["bots"] as? [[String: Any]] ?? []
    }

    private func bot(named name: String) throws -> [String: Any]? {
        try bots().first { $0["name"] as? String == name }
    }

    private func routines() throws -> [[String: Any]] {
        (try api("GET", "/api/routines") as? [String: Any])?["routines"] as? [[String: Any]] ?? []
    }

    /// Poll the server until `check` holds.
    private func eventually(_ what: String, timeout: TimeInterval = 10, _ check: () throws -> Bool) throws {
        let deadline = Date().addingTimeInterval(timeout)
        while Date() < deadline {
            if try check() { return }
            RunLoop.current.run(until: Date().addingTimeInterval(0.4))
        }
        XCTFail("never true: \(what)")
    }

    // MARK: Character

    @MainActor
    func testAppearanceAppliesAndResetsToTheOpeningLook() throws {
        let bot = try XCTUnwrap(try bot(named: "Ara"))
        let id = try XCTUnwrap(bot["id"] as? String)
        let initial: [String: Any] = ["color": "purple", "mascotLook": ["character": "shape", "shape": "cloud"],
                                      "mascotSkin": "none", "avatarCrop": "mascot"]
        _ = try api("PATCH", "/api/bots/\(id)", initial)
        defer { _ = try? api("PATCH", "/api/bots/\(id)", initial) }
        let app = launchAvatarEditor()
        let reset = element("persona-appearance.reset", in: app)
        for tab in ["bot", "characters", "generate", "upload"] {
            let control = element("persona-appearance.tab.\(tab)", in: app)
            XCTAssertTrue(control.exists)
            XCTAssertEqual(control.frame.midY, reset.frame.midY, accuracy: 2)
        }
        element("persona-appearance.color.teal", in: app).tap()
        try eventually("the color is saved immediately") { try self.bot(named: "Ara")?["color"] as? String == "teal" }
        element("persona-appearance.material.glass", in: app).tap()
        try eventually("the material is saved immediately") {
            (try self.bot(named: "Ara")?["mascotLook"] as? [String: Any])?["material"] as? String == "glass"
        }
        element("persona-appearance.mood.happy", in: app).tap()
        try eventually("the mood is saved immediately") {
            (try self.bot(named: "Ara")?["mascotLook"] as? [String: Any])?["mood"] as? String == "happy"
        }
        reset.tap()
        try eventually("Reset restores the opening look") {
            let now = try self.bot(named: "Ara")
            let look = now?["mascotLook"] as? [String: Any]
            return now?["color"] as? String == "purple" && look?["shape"] as? String == "cloud"
                && look?["material"] as? String != "glass" && look?["mood"] as? String != "happy"
        }
    }

    @MainActor
    func testAShapePlaysItsMovesAndWearsAQuickColor() throws {
        let ara = try XCTUnwrap(try bot(named: "Ara"))
        let id = try XCTUnwrap(ara["id"] as? String)
        defer { _ = try? api("PATCH", "/api/bots/\(id)", ["color": "purple", "mascotLook": ["character": "owl"], "mascotSkin": "none"]) }
        try api("PATCH", "/api/bots/\(id)", ["mascotLook": ["character": "shape", "shape": "cloud"]])
        let app = launchProfile()

        let mascot = element("profile-mascot", in: app)
        mascot.press(forDuration: 1.2)
        // a context menu keeps its items' names, not their identifiers
        let menu = app.collectionViews.firstMatch
        let orbit = menu.buttons["Orbit"]
        XCTAssertTrue(orbit.waitForExistence(timeout: 10), "the Moves menu lists the Shapes moves")
        for move in ["Thinking", "Wink", "Wide eyes", "Alert", "Notification", "Exclamation", "Sleep", "Egg", "Hexagon", "Play", "Swirl", "Burst", "Comet"] {
            XCTAssertTrue(menu.buttons[move].exists, move)
        }
        orbit.tap()
        // the menu folds away before the mascot takes a tap again
        let gone = Date().addingTimeInterval(5)
        while menu.exists, Date() < gone { RunLoop.current.run(until: Date().addingTimeInterval(0.2)) }
        openAvatarEditor(in: app)
        let amber = element("persona-appearance.color.amber", in: app)
        XCTAssertTrue(amber.waitForExistence(timeout: 5))
        amber.tap()
        try eventually("the quick color saves immediately") { try bot(named: "Ara")?["color"] as? String == "amber" }
    }

    // MARK: Picture

    /// Generate runs the real route against the fixture's image provider
    /// stub: the bot gets a stored picture, and Frame and Remove appear.
    @MainActor
    func testGenerateGivesTheBotAStoredPicture() throws {
        let ara = try XCTUnwrap(try bot(named: "Ara"))
        let id = try XCTUnwrap(ara["id"] as? String)
        defer { _ = try? api("PATCH", "/api/bots/\(id)", ["avatarUrl": NSNull(), "avatarCrop": "mascot"]) }
        try api("PATCH", "/api/bots/\(id)", ["avatarUrl": NSNull(), "avatarCrop": "mascot"])
        let app = launchAvatarEditor()

        element("persona-appearance.tab.generate", in: app).tap()
        let generate = element("character-photo-generate", in: app)
        XCTAssertTrue(generate.waitForExistence(timeout: 10))
        XCTAssertFalse(element("character-photo-frame", in: app).exists, "no picture yet, nothing to frame")
        let field = element("avatar-generate-prompt", in: app)
        XCTAssertTrue(field.waitForExistence(timeout: 5))
        field.tap()
        field.typeText("Une chouette calme")
        generate.tap()

        try eventually("Ara has a generated picture on the server", timeout: 30) {
            (try bot(named: "Ara")?["avatarUrl"] as? String)?.hasPrefix("/api/attachments/") == true
        }
        XCTAssertEqual(try bot(named: "Ara")?["avatarCrop"] as? String, "circle")
        element("persona-appearance.tab.upload", in: app).tap()
        XCTAssertTrue(element("character-photo-frame", in: app).waitForExistence(timeout: 10))
        XCTAssertTrue(element("character-photo-remove", in: app).exists)

        // Remove goes back to the mascot.
        element("character-photo-remove", in: app).tap()
        try eventually("Ara's picture is removed") {
            let now = try bot(named: "Ara")
            return now?["avatarUrl"] as? String == nil && now?["avatarCrop"] as? String == "mascot"
        }
    }

    /// Frame: a pinch and a drag in the framing sheet are saved, and the
    /// server returns the new zoom and focus.
    @MainActor
    func testFramingSavesZoomAndFocus() throws {
        let ara = try XCTUnwrap(try bot(named: "Ara"))
        let id = try XCTUnwrap(ara["id"] as? String)
        defer { _ = try? api("PATCH", "/api/bots/\(id)", ["avatarUrl": NSNull(), "avatarCrop": "mascot"]) }
        // A picture to frame, through the same route the Generate button uses.
        try api("POST", "/api/bots/\(id)/avatar/generate", ["prompt": "Une chouette calme"])
        try api("PATCH", "/api/bots/\(id)", ["avatarZoom": 1, "avatarFocusX": 0.5, "avatarFocusY": 0.5])
        let app = launchAvatarEditor()
        element("persona-appearance.tab.upload", in: app).tap()

        let frame = element("character-photo-frame", in: app)
        XCTAssertTrue(frame.waitForExistence(timeout: 10))
        frame.tap()
        let picture = element("framing-picture", in: app)
        XCTAssertTrue(picture.waitForExistence(timeout: 10))
        XCTAssertTrue(picture.isHittable)
        picture.pinch(withScale: 2.2, velocity: 1)
        let start = picture.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
        start.press(forDuration: 0.1, thenDragTo: picture.coordinate(withNormalizedOffset: CGVector(dx: 0.8, dy: 0.75)))
        element("framing-save", in: app).tap()

        try eventually("the framing is saved on the server") {
            let now = try bot(named: "Ara")
            let zoom = now?["avatarZoom"] as? Double ?? 1
            let x = now?["avatarFocusX"] as? Double ?? 0.5
            let y = now?["avatarFocusY"] as? Double ?? 0.5
            return zoom > 1.2 && x < 0.5 && y < 0.5
        }
        XCTAssertTrue(frame.waitForExistence(timeout: 10))
        let square = app.segmentedControls["avatar-shape"].buttons["Square"]
        XCTAssertTrue(square.waitForExistence(timeout: 5))
        square.tap()
        try eventually("the new crop is saved immediately") {
            try bot(named: "Ara")?["avatarCrop"] as? String == "square"
        }

        element("persona-appearance.reset", in: app).tap()
        try eventually("Reset restores the opening crop and framing") {
            let now = try bot(named: "Ara")
            return now?["avatarCrop"] as? String == "circle" && now?["avatarZoom"] as? Double == 1
                && now?["avatarFocusX"] as? Double == 0.5 && now?["avatarFocusY"] as? Double == 0.5
        }
    }

    /// Upload: the Photo row offers the system picker (PhotosPicker). The
    /// picker itself runs out of process; what it hands back is covered by
    /// `ProfileClientTests.testUploadAvatarPostsTheBytesAndReturnsTheStoredPath`.
    @MainActor
    func testUploadOpensThePhotoPicker() throws {
        let app = launchAvatarEditor()
        element("persona-appearance.tab.upload", in: app).tap()
        let upload = element("character-photo-upload", in: app)
        XCTAssertTrue(upload.waitForExistence(timeout: 10))
        XCTAssertTrue(upload.isHittable)
        upload.tap()
        // The picker is a remote view: its navigation bar or its "Photos" tab shows.
        let shown = app.navigationBars.matching(NSPredicate(format: "identifier CONTAINS[c] 'photo' OR identifier CONTAINS[c] 'Photos'")).firstMatch
        let cancel = app.buttons["Cancel"]
        XCTAssertTrue(shown.waitForExistence(timeout: 10) || cancel.waitForExistence(timeout: 5), "the photo picker opens")
        if cancel.exists { cancel.tap() }
    }

    // MARK: Instructions

    @MainActor
    func testInstructionsShowTheSoulAndAnEditSaves() throws {
        let ara = try XCTUnwrap(try bot(named: "Ara"))
        let id = try XCTUnwrap(ara["id"] as? String)
        // The fixture saves Ara's instructions (SOUL_ARA) when it creates her.
        let before = try XCTUnwrap((try api("GET", "/api/bots/\(id)/soul") as? [String: Any])?["soul"] as? String)
        XCTAssertTrue(before.contains("Tu coordonnes l'équipe"), "the fixture seeds Ara's soul: \(before)")
        defer { _ = try? api("PATCH", "/api/bots/\(id)", ["soul": before]) }
        let app = launchProfile()

        // the gear's bot profile > General > Personality (#2157, #3017)
        element("panel-edit", in: app).tap()
        let general = element("bot-profile-tab.general", in: app)
        XCTAssertTrue(general.waitForExistence(timeout: 15))
        general.tap()
        let soul = element("bot-profile-settings.soul", in: app)
        guard soul.waitForExistence(timeout: 10) else { throw XCTSkip("this pairing has no Soul section: start the fixture with PARITY_OWNER=1") }
        soul.tap()
        let body = app.staticTexts["text-card-body"]
        XCTAssertTrue(body.waitForExistence(timeout: 10))
        XCTAssertTrue(body.label.contains("Tu coordonnes"), body.label)

        element("instructions-edit", in: app).tap()
        let editor = app.textViews["instructions-editor"]
        XCTAssertTrue(editor.waitForExistence(timeout: 5))
        editor.tap()
        editor.typeText(" UIEDIT42")
        element("instructions-save", in: app).tap()
        XCTAssertTrue(app.staticTexts["text-card-body"].waitForExistence(timeout: 10))
        try eventually("the soul carries the edit") {
            ((try api("GET", "/api/bots/\(id)/soul") as? [String: Any])?["soul"] as? String)?.contains("UIEDIT42") == true
        }
    }

    // MARK: Bot profile cards (#3403)

    /// The bot profile's header follows the desktop (#4602): the name and the
    /// label on ONE line (same row), the label after the name, and no
    /// description line.
    @MainActor
    func testProfileHeaderShowsNameAndLabelOnOneLineWithoutDescription() throws {
        let app = launchProfile()
        openBotProfile(in: app)
        let name = element("bot-profile-name", in: app)
        let label = element("bot-profile-title", in: app)
        XCTAssertTrue(name.waitForExistence(timeout: 10), "the name")
        XCTAssertTrue(label.exists, "the label")
        XCTAssertLessThan(abs(name.frame.midY - label.frame.midY), 12, "name and label share one line")
        XCTAssertGreaterThan(label.frame.minX, name.frame.minX, "the label follows the name")
        XCTAssertFalse(element("bot-profile.hero.description", in: app).exists, "no description line in the header")
    }

    /// The gear's bot profile, on General.
    @MainActor
    private func openBotProfile(in app: XCUIApplication) {
        element("panel-edit", in: app).tap()
        let general = element("bot-profile-tab.general", in: app)
        XCTAssertTrue(general.waitForExistence(timeout: 15))
        general.tap()
    }

    private func scrollProfile(to target: XCUIElement, in app: XCUIApplication) {
        let page = element("bot-profile-page", in: app)
        for _ in 0..<8 where !(target.exists && target.isHittable) {
            page.swipeUp()
        }
    }

    /// The phone follows the desktop's General (#3398, #3399): Channels and
    /// Access in place, no app still to connect in the accounts card,
    /// and "+ Add" offers two choices that each say what they do.
    @MainActor
    func testBotAccountsCardListsWhatTheBotHasAndAddDescribesEachChoice() throws {
        let app = launchProfile()
        openBotProfile(in: app)
        XCTAssertTrue(element("bot-profile-group.channels", in: app).waitForExistence(timeout: 10), "Channels is drawn in place")
        XCTAssertFalse(element("bot-profile-channels.toggle", in: app).exists, "no row unfolds the channels")
        XCTAssertFalse(element("bot-profile-channel.sharing", in: app).exists, "sharing left the channels for More")
        let accounts = element("bot-profile-group.accounts", in: app)
        guard accounts.waitForExistence(timeout: 10) else { throw XCTSkip("this pairing has no Access section: start the fixture with PARITY_OWNER=1") }
        XCTAssertFalse(element("bot-profile-accounts.toggle", in: app).exists, "no row unfolds the accounts")
        let engine = element("bot-profile-accounts.engine", in: app)
        XCTAssertTrue(engine.waitForExistence(timeout: 20), "the engine row comes first")
        XCTAssertFalse(accounts.staticTexts["To connect"].exists, "an app still to connect stays in the apps page")

        let add = element("bot-profile-accounts.add", in: app)
        scrollProfile(to: add, in: app)
        XCTAssertTrue(add.waitForExistence(timeout: 10))
        add.tap()
        // each choice carries a grey line under its title (the menu reads it into the item's label)
        let apps = app.buttons["bot-profile-accounts.add.apps"]
        XCTAssertTrue(apps.waitForExistence(timeout: 5), "Add offers Apps")
        let shot = XCTAttachment(screenshot: app.screenshot())
        shot.name = "accounts-add-menu"
        shot.lifetime = .keepAlways
        self.add(shot)
        XCTAssertTrue(apps.label.contains("Connect an app as this bot"), "Apps says what it does: \(apps.label)")
        let servers = app.buttons["bot-profile-accounts.add.mcp"]
        XCTAssertTrue(servers.exists, "Add offers MCP servers")
        XCTAssertTrue(servers.label.contains("Add a server by its address"), "MCP servers says what it does: \(servers.label)")
    }

    /// Knowledge shows To review and Skills in place, and the tab is Analytics.
    @MainActor
    func testKnowledgeShowsToReviewAndSkillsAndTheTabIsAnalytics() throws {
        let app = launchProfile()
        openBotProfile(in: app)
        let analytics = element("bot-profile-tab.stats", in: app)
        if analytics.waitForExistence(timeout: 5) {
            XCTAssertEqual(analytics.label, "Analytics")
            analytics.tap()
            XCTAssertTrue(element("bot-analytics", in: app).waitForExistence(timeout: 10), "the block of the reference opens the tab")
            XCTAssertTrue(app.staticTexts["Top users"].waitForExistence(timeout: 10))
        }
        element("bot-profile-tab.knowledge", in: app).tap()
        guard element("bot-profile-group.review", in: app).waitForExistence(timeout: 15) else {
            throw XCTSkip("this pairing has no Skills section: start the fixture with PARITY_OWNER=1")
        }
        XCTAssertTrue(element("bot-profile-group.skills", in: app).waitForExistence(timeout: 10), "the Skills card sits in the tab")
        XCTAssertFalse(element("bot-profile-knowledge.skills", in: app).exists, "Skills is no longer a row that opens a page")
        XCTAssertTrue(element("bot-profile-knowledge.routines", in: app).exists, "Routines stays a row")
    }

    // MARK: Routines

    @MainActor
    func testRoutineDetailShowsTheScheduleAndTheActiveToggleSaves() throws {
        let app = launchProfile()
        openRoutines(in: app)
        let row = element("profile-routine.Scan skills populaires mensuel", in: app)
        scrollTo(row, in: app)
        // a cron a sentence cannot say reads "Custom schedule", never the raw expression (#1667)
        XCTAssertTrue(row.label.contains("Custom schedule"), row.label)
        XCTAssertFalse(row.label.contains("CRON_TZ"), row.label)
        let paused = element("profile-routine.Planif CW approbation temps lundi", in: app)
        XCTAssertTrue(paused.label.contains("Every Monday at 7:00 AM · Paused"), paused.label)
        row.tap()

        XCTAssertTrue(app.staticTexts["routine-title"].waitForExistence(timeout: 10))
        // the run history is its own page (#2098): its row opens it, Back returns
        let history = element("routine-run-history", in: app)
        XCTAssertTrue(history.exists)
        history.tap()
        XCTAssertTrue(element("routine-no-runs", in: app).waitForExistence(timeout: 10))
        app.buttons.matching(identifier: "profile-back").allElementsBoundByIndex.last { $0.isHittable }?.tap()
        XCTAssertTrue(element("routine-active", in: app).waitForExistence(timeout: 10))
        let active = element("routine-active", in: app)
        XCTAssertTrue(active.exists)
        func enabled() throws -> Bool? {
            try routines().first { $0["name"] as? String == "Scan skills populaires mensuel" }?["enabled"] as? Bool
        }
        XCTAssertEqual(try enabled(), true)
        active.tap()
        try eventually("the routine is paused on the server") { try enabled() == false }
        active.tap()
        try eventually("the routine is active again") { try enabled() == true }

        // the instruction reads on the detail itself (Lot 5), and Edit opens
        // the editor with the whole configuration
        let instruction = element("routine-instruction", in: app)
        XCTAssertTrue(instruction.label.contains("Texte de remplacement")
            || (instruction.value as? String ?? "").contains("Texte de remplacement"), instruction.label)
        element("routine-edit", in: app).tap()
        XCTAssertTrue(element("routine-editor-name", in: app).waitForExistence(timeout: 10), app.debugDescription)
        let text = app.textViews["routine-editor-prompt"]
        for _ in 0..<4 where !text.exists { app.swipeUp() }
        XCTAssertTrue(text.waitForExistence(timeout: 5), app.debugDescription)
        XCTAssertTrue((text.value as? String ?? "").contains("Texte de remplacement"))
    }

    @MainActor
    func testAddRoutineCreatesOneForThisBot() throws {
        let ara = try XCTUnwrap(try bot(named: "Ara"))
        let id = try XCTUnwrap(ara["id"] as? String)
        let name = "UI routine \(Int(Date().timeIntervalSince1970) % 100_000)"
        let app = launchProfile()
        openRoutines(in: app)
        let add = element("profile-add-routine", in: app)
        scrollTo(add, in: app)
        add.tap()

        let nameField = app.textFields["Routine name"]
        XCTAssertTrue(nameField.waitForExistence(timeout: 10))
        nameField.tap()
        nameField.typeText(name)
        let prompt = app.textViews["routine-editor-prompt"]
        XCTAssertTrue(prompt.waitForExistence(timeout: 10))
        prompt.tap()
        prompt.typeText("Placeholder routine made by the UI test.")
        // a new routine's button says "Schedule routine", as on the desktop
        element("routine-editor-save", in: app).tap()

        try eventually("the routine exists on the server for Ara") {
            try routines().contains { $0["name"] as? String == name && $0["botId"] as? String == id }
        }
        XCTAssertTrue(element("profile-routine.\(name)", in: app).waitForExistence(timeout: 10))
        if let created = try routines().first(where: { $0["name"] as? String == name }), let rid = created["id"] as? String {
            try api("DELETE", "/api/routines/\(rid)")
        }
    }

    // MARK: Library

    /// The Links chip (owner 2026-10-18): every link once, without the code
    /// mark a message wrapped it in (no `%60`), a computer-only address
    /// greyed "On the computer" that copies instead of failing to open, and
    /// a web link that opens in the in-app browser. SAGAX_SHOTS keeps the
    /// screens (the first one also runs on builds before the fix).
    @MainActor
    func testLinksOpenInTheAppAndComputerLinksCopy() throws {
        try XCTSkipIf(UIDevice.current.userInterfaceIdiom == .pad, "the iPad's panel: testIPadLibraryShowsTheLinks")
        let app = launchProfile()
        element("panel-row.library", in: app).tap()
        let chip = element("thread-files-chip.links", in: app)
        XCTAssertTrue(chip.waitForExistence(timeout: 15))
        chip.tap()
        XCTAssertTrue(element("profile-link.1", in: app).waitForExistence(timeout: 10))
        element("profile-show-more", in: app).tap()
        XCTAssertTrue(element("profile-link.5", in: app).waitForExistence(timeout: 10))
        scrollTo(element("profile-link.6", in: app), in: app)
        ParityShots.save("links-list", app, ready: app.descendants(matching: .any)["profile-link.5"].firstMatch)

        let rows = app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH 'profile-link.'"))
        let labels = rows.allElementsBoundByIndex.map(\.label)
        XCTAssertFalse(labels.contains { $0.contains("%60") || $0.contains("`") }, "\(labels)")
        XCTAssertEqual(labels.filter { $0.contains("127.0.0.1:8787") }.count, 1, "\(labels)")

        // a computer-only address copies
        let local = rows.matching(NSPredicate(format: "label CONTAINS '127.0.0.1:8787'")).firstMatch
        XCTAssertTrue(local.label.contains("On the computer"), local.label)
        local.tap()
        XCTAssertTrue(element("profile-links-status", in: app).waitForExistence(timeout: 5))

        // the long press: open in Safari, copy, share, go to the message
        let web = rows.matching(NSPredicate(format: "label CONTAINS 'docs.example.com'")).firstMatch
        scrollTo(web, in: app)
        web.press(forDuration: 1.2)
        XCTAssertTrue(app.buttons["link-menu.safari"].waitForExistence(timeout: 5) || app.buttons["Open in Safari"].waitForExistence(timeout: 2))
        XCTAssertTrue(app.buttons["Copy link"].exists || app.buttons["link-menu.copy"].exists)
        XCTAssertTrue(app.buttons["Go to message"].exists || app.buttons["link-menu.message"].exists)
        ParityShots.save("links-menu", app, ready: app.buttons["link-menu.safari"].exists ? app.buttons["link-menu.safari"] : app.buttons["Open in Safari"].firstMatch)
        // choosing an item closes the menu
        app.buttons["Copy link"].firstMatch.tap()
        let closed = expectation(for: NSPredicate(format: "exists == false"), evaluatedWith: app.buttons["Open in Safari"].firstMatch)
        wait(for: [closed], timeout: 5)

        // a tap opens the in-app browser (SFSafariViewController)
        XCTAssertTrue(web.waitForExistence(timeout: 5))
        web.tap()
        // SFSafariViewController draws out of process: what shows is that it
        // covers the list (and its screenshot)
        let covered = expectation(for: NSPredicate(format: "isHittable == false"), evaluatedWith: web)
        wait(for: [covered], timeout: 10)
        ParityShots.save("links-browser", app, ready: app.webViews.firstMatch)
    }

    /// Go to message on a link of another of Ara's conversations switches
    /// her chat to it in place: the panel closes onto that conversation and
    /// Back goes home, with no second chat screen over the first one.
    /// Needs the links lab (`PARITY_LINKS=1`, ios/parity/links-lab.mjs).
    @MainActor
    func testGoToMessageSwitchesTheChatToTheLinksConversation() throws {
        try XCTSkipUnless(ProcessInfo.processInfo.environment["PARITY_LINKS"] == "1", "the fixture runs without PARITY_LINKS=1")
        try XCTSkipIf(UIDevice.current.userInterfaceIdiom == .pad, "the phone's chat stack")
        // Ara's chat, her panel opened by hand: the 03 screen's launcher
        // would open the panel again on every thread the chat shows
        let app = launch(screen: "02-chat")
        let name = app.buttons["chat-name"]
        XCTAssertTrue(name.waitForExistence(timeout: 30))
        name.tap()
        XCTAssertTrue(element("profile-name", in: app).waitForExistence(timeout: 10))
        element("panel-row.library", in: app).tap()
        let chip = element("thread-files-chip.links", in: app)
        XCTAssertTrue(chip.waitForExistence(timeout: 15))
        chip.tap()
        let link = app.descendants(matching: .any)
            .matching(NSPredicate(format: "identifier BEGINSWITH 'profile-link.' AND label CONTAINS 'links-lab.example.com'")).firstMatch
        XCTAssertTrue(link.waitForExistence(timeout: 10), "the other conversation's link")
        link.press(forDuration: 1.2)
        let go = app.buttons["Go to message"].firstMatch
        XCTAssertTrue(go.waitForExistence(timeout: 5))
        go.tap()

        let reply = app.descendants(matching: .any)
            .matching(NSPredicate(format: "label CONTAINS %@", "Le lien de l'autre conversation est prêt.")).firstMatch
        XCTAssertTrue(reply.waitForExistence(timeout: 15), "the chat shows the link's conversation")
        ParityShots.save("links-go-to-message", app, ready: reply)
        let back = app.buttons["Back"].firstMatch
        XCTAssertTrue(back.waitForExistence(timeout: 5))
        back.tap()
        XCTAssertTrue(app.buttons["home-plus"].waitForExistence(timeout: 10), "one chat screen: Back is home")
    }

    /// The iPad's bot panel Library is the desktop's list alone
    /// (LibraryTab.tsx): no Files / Links chips, no Plugins row.
    @MainActor
    func testIPadLibraryIsTheListAlone() throws {
        try XCTSkipUnless(UIDevice.current.userInterfaceIdiom == .pad, "iPad only")
        let app = launch(screen: "02-chat")
        let toggle = element("desktop-chat-pill", in: app)
        XCTAssertTrue(toggle.waitForExistence(timeout: 30))
        let library = element("desktop-panel-tab.library", in: app)
        if !library.waitForExistence(timeout: 3) { toggle.tap() }
        XCTAssertTrue(library.waitForExistence(timeout: 10))
        library.tap()
        let row = app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", "report.md")).firstMatch
        XCTAssertTrue(row.waitForExistence(timeout: 30), "the files are listed")
        XCTAssertFalse(element("desktop-files-chip.links", in: app).exists, "no Links chip")
        XCTAssertFalse(element("desktop-files-chip.files", in: app).exists, "no Files chip")
        XCTAssertFalse(element("desktop-panel-library.open-plugins", in: app).exists, "no Plugins row")
    }

    /// Library: the conversation's files (pictures and documents together),
    /// and the bot's links behind their own chip, each paging as before.
    @MainActor
    func testLibraryChipsShowFilesByKindAndTheLinks() throws {
        let app = launchProfile()
        element("panel-row.library", in: app).tap()
        XCTAssertTrue(element("thread-files", in: app).waitForExistence(timeout: 10))

        let links = element("thread-files-chip.links", in: app)
        XCTAssertTrue(links.waitForExistence(timeout: 15))
        links.tap()
        XCTAssertTrue(element("profile-link.1", in: app).waitForExistence(timeout: 10))
        XCTAssertFalse(element("profile-link.2", in: app).exists)
        XCTAssertTrue(element("profile-link.0", in: app).label.contains("docs.example.com"))
        element("profile-show-more", in: app).tap()
        XCTAssertTrue(element("profile-link.2", in: app).waitForExistence(timeout: 10))

        // Files holds the pictures and the documents together (#1112: the Images chip was folded in)
        let files = element("thread-files-chip.all", in: app)
        XCTAssertTrue(files.waitForExistence(timeout: 10))
        files.tap()
        XCTAssertTrue(element("thread-file.report.md", in: app).waitForExistence(timeout: 10))
        XCTAssertFalse(element("profile-link.0", in: app).exists, "Files hides the links")
        // a file opens in Quick Look
        element("thread-file.EXEC_BRIEF.md", in: app).tap()
        XCTAssertTrue(app.navigationBars.matching(NSPredicate(format: "identifier CONTAINS 'QL' OR identifier == 'EXEC_BRIEF.md'")).firstMatch.waitForExistence(timeout: 10)
            || app.staticTexts["EXEC_BRIEF"].waitForExistence(timeout: 2)
            || app.otherElements["QLPreviewControllerView"].waitForExistence(timeout: 2))
    }

    // MARK: Share and delete

    @MainActor
    func testShareExportsThePackageIntoTheShareSheet() throws {
        let app = launchProfile()
        openBotMenu(in: app)
        let share = element("profile-menu.share-template", in: app)
        XCTAssertTrue(share.waitForExistence(timeout: 10))
        share.tap()
        // Share as Template: the bot's name, ready for a public link
        let name = app.textFields["share-template.name"].firstMatch
        XCTAssertTrue(name.waitForExistence(timeout: 20))
        XCTAssertEqual(name.value as? String, "Ara")
        XCTAssertTrue(element("share-template.create", in: app).exists)
    }

    @MainActor
    func testDeleteBotFromTheMenuRemovesItAndGoesHome() throws {
        let name = "Delete UI \(Int(Date().timeIntervalSince1970) % 100_000)"
        try api("POST", "/api/bots", ["name": name, "title": "Temporary"])
        // Open the fixture by name even when its roster section is folded
        // or the new row is outside the lazy list's visible range.
        let app = launch(screen: "02-chat", chatName: name)
        let capsule = element("chat-name", in: app)
        XCTAssertTrue(capsule.waitForExistence(timeout: 60))
        capsule.tap()
        XCTAssertTrue(element("profile-name", in: app).waitForExistence(timeout: 10))

        openBotMenu(in: app)
        let delete = element("profile-menu.delete-bot", in: app)
        XCTAssertTrue(delete.waitForExistence(timeout: 10))
        delete.tap()
        let confirm = app.buttons["Delete"].firstMatch
        XCTAssertTrue(confirm.waitForExistence(timeout: 5))
        confirm.tap()

        try eventually("the bot is gone from the server") { try bot(named: name) == nil }
        XCTAssertTrue(app.buttons["home-plus"].waitForExistence(timeout: 10))
        let row = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'chat-row.' AND label CONTAINS %@", name)).firstMatch
        XCTAssertFalse(row.exists)
    }

    @MainActor
    func testProfileMenuInBothLanguagesAndAppearances() {
        for language in ["en", "fr"] {
            for skin in ["sagax-light", "black"] {
                let app = launch(screen: "03-profile-info", language: language, skin: skin)
                XCTAssertTrue(element("profile-name", in: app).waitForExistence(timeout: 60))
                openBotMenu(in: app)
                let delete = element("profile-menu.delete-bot", in: app)
                XCTAssertTrue(delete.waitForExistence(timeout: 10))
                XCTAssertTrue(delete.isHittable)
                XCTAssertTrue(delete.label.hasPrefix(language == "fr" ? "Supprimer le bot" : "Delete bot"))
                let shot = XCTAttachment(screenshot: app.screenshot())
                shot.name = "profile-menu-\(language)-\(skin)"
                shot.lifetime = .keepAlways
                add(shot)
                app.terminate()
            }
        }
    }
}
