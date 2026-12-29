import XCTest

/// The Tasks place of Duet and a task's own page, opened from the bar of
/// places as in a shipped build, on the demo and on made-up tasks
/// (`-duetTasks <state>`), by taps only.
final class DuetTasksUITests: XCTestCase {
    private let french = ["-AppleLanguages", "(fr-CA)", "-AppleLocale", "fr_CA"]
    private let english = ["-AppleLanguages", "(en)", "-AppleLocale", "en_US"]

    @MainActor
    private func launch(_ skin: String, _ language: [String], _ extra: [String] = []) -> XCUIApplication {
        XCUIDevice.shared.orientation = .portrait
        let app = XCUIApplication()
        app.launchArguments = [
            "-demo", "-demo-skip-terms", "-paritySkin", skin,
            "-companion.onboarding.welcomeSeen", "YES", "-companion.onboarding.notificationsSeen", "YES",
        ] + language + extra
        app.launch()
        // the place of the bar, under Duet's first screen
        let place = element("duet-place-tasks", in: app)
        XCTAssertTrue(place.waitForExistence(timeout: 60), "the bar of places")
        place.tap()
        XCTAssertTrue(element("duet-tasks-page", in: app).waitForExistence(timeout: 15), "the Tasks place")
        return app
    }

    private func element(_ id: String, in app: XCUIApplication) -> XCUIElement {
        app.descendants(matching: .any).matching(identifier: id).firstMatch
    }

    @MainActor
    private func tap(_ id: String, in app: XCUIApplication) {
        let target = element(id, in: app)
        XCTAssertTrue(target.waitForExistence(timeout: 15), id)
        target.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
    }

    @MainActor
    private func gone(_ id: String, in app: XCUIApplication) {
        let left = expectation(for: NSPredicate(format: "exists == false"), evaluatedWith: element(id, in: app))
        wait(for: [left], timeout: 15)
    }

    /// The list on live data, a request on its own page, and the way back.
    @MainActor
    func testTheListAndATasksPage() throws {
        try XCTSkipUnless(UIDevice.current.userInterfaceIdiom == .phone)
        continueAfterFailure = false
        for look in ["dark", "light"] {
            let app = launch("duet-\(look)", french)
            let waits = element("duet-task.thread:demo-thread-scout", in: app)
            XCTAssertTrue(waits.waitForExistence(timeout: 40), "what waits on the person")
            XCTAssertTrue(element("duet-task.todo:task_demo_weekly", in: app).waitForExistence(timeout: 10), "what a bot is on")
            XCTAssertLessThan(waits.frame.minY, element("duet-task.todo:task_demo_weekly", in: app).frame.minY, "what waits comes first")
            XCTAssertFalse(element("duet-task.todo:task_demo_review", in: app).exists, "an older one starts folded")
            ParityShots.save("list-\(look)", app, ready: waits)

            waits.tap()
            XCTAssertTrue(element("duet-task-page", in: app).waitForExistence(timeout: 10))
            ParityShots.save("task-request-\(look)", app, ready: element("duet-task-title", in: app))
            XCTAssertTrue(element("approval-allow-once", in: app).waitForExistence(timeout: 10), "the request is answered here")
            tap("duet-task-back", in: app)
            gone("duet-task-page", in: app)

            tap("duet-tasks-section.canWait", in: app)
            tap("duet-task.todo:task_demo_review", in: app)
            XCTAssertTrue(element("duet-task-need", in: app).waitForExistence(timeout: 10), "what the bot needs, in its words")
            ParityShots.save("task-waiting-\(look)", app, ready: element("duet-task-title", in: app))
            XCTAssertLessThan(element("duet-task-answer", in: app).frame.maxY, element("duet-task-reply", in: app).frame.minY,
                              "the way to answer stands over the field, never behind it")
            app.terminate()
        }
    }

    /// The reference's own state: nothing lately, older tasks folded away.
    @MainActor
    func testOlderTasksOpenFromTheCard() throws {
        try XCTSkipUnless(UIDevice.current.userInterfaceIdiom == .phone)
        continueAfterFailure = false
        for (look, language) in [("dark", french), ("light", french), ("dark-en", english)] {
            let app = launch("duet-\(look.prefix { $0 != "-" })", language, ["-duetTasks", "older"])
            let see = element("duet-tasks-see-them", in: app)
            XCTAssertTrue(see.waitForExistence(timeout: 40))
            ParityShots.save("older-\(look)", app, ready: see)
            see.tap()
            XCTAssertTrue(element("duet-task.todo:task_fixture_plan", in: app).waitForExistence(timeout: 10))
            gone("duet-tasks-see-them", in: app)
            ParityShots.save("older-open-\(look)", app, ready: element("duet-task.todo:task_fixture_plan", in: app))
            app.terminate()
        }
    }

    @MainActor
    func testEmptyLoadingOfflineAndFailed() throws {
        try XCTSkipUnless(UIDevice.current.userInterfaceIdiom == .phone)
        for look in ["dark", "light"] {
            for state in ["empty", "loading", "offline", "failed"] {
                let app = launch("duet-\(look)", french, ["-duetTasks", state])
                let shown = element("duet-tasks-\(state)", in: app)
                XCTAssertTrue(shown.waitForExistence(timeout: 40), state)
                ParityShots.save("\(state)-\(look)", app, ready: shown)
                app.terminate()
            }
        }
    }

    /// A task written in the bar is listed and starts at once; its page has
    /// the exchange, an answer goes from there, and the tick finishes it.
    @MainActor
    func testAddAnswerAndFinishATask() throws {
        try XCTSkipUnless(UIDevice.current.userInterfaceIdiom == .phone)
        continueAfterFailure = false
        let app = launch("duet-dark", french)
        let bar = element("duet-tasks-add", in: app)
        XCTAssertTrue(bar.waitForExistence(timeout: 40))
        bar.tap()
        bar.typeText("Relire la note de lancement")
        ParityShots.save("add-typing", app, ready: element("duet-tasks-add-send", in: app))
        tap("duet-tasks-add-send", in: app)
        let made = app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH 'duet-task.todo:' AND label BEGINSWITH 'Relire la note de lancement'")).firstMatch
        XCTAssertTrue(made.waitForExistence(timeout: 15), "the new task is in the list")
        ParityShots.save("added", app, ready: made)
        made.tap()
        let reply = element("duet-task-reply", in: app)
        XCTAssertTrue(reply.waitForExistence(timeout: 10))
        reply.tap()
        reply.typeText("Merci")
        tap("duet-task-reply-send", in: app)
        gone("duet-task-reply-send", in: app)
        ParityShots.save("task-replied", app, ready: element("duet-task-title", in: app))
        let said = app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS 'Merci' OR value CONTAINS 'Merci'")).firstMatch
        XCTAssertTrue(said.waitForExistence(timeout: 15), "the answer is in the thread")
        tap("duet-task-tick", in: app)
        gone("duet-task-page", in: app)
        XCTAssertTrue(element("duet-tasks-section.archived", in: app).waitForExistence(timeout: 10))
        XCTAssertFalse(made.exists, "finished, it leaves the open sections")
    }

    /// Search keeps what matches, and gives the list back.
    @MainActor
    func testSearch() throws {
        try XCTSkipUnless(UIDevice.current.userInterfaceIdiom == .phone)
        continueAfterFailure = false
        let app = launch("duet-dark", english, ["-duetTasks", "older"])
        XCTAssertTrue(element("duet-tasks-search", in: app).waitForExistence(timeout: 40))
        tap("duet-tasks-search", in: app)
        let field = element("duet-tasks-search-field", in: app)
        XCTAssertTrue(field.waitForExistence(timeout: 10))
        field.typeText("training")
        XCTAssertTrue(element("duet-task.todo:task_fixture_plan", in: app).waitForExistence(timeout: 10))
        XCTAssertFalse(element("duet-task.todo:task_fixture_room", in: app).exists)
        field.typeText("zzz")
        XCTAssertTrue(element("duet-tasks-none", in: app).waitForExistence(timeout: 10))
        tap("duet-tasks-show-all", in: app)
        XCTAssertTrue(element("duet-tasks-see-them", in: app).waitForExistence(timeout: 10))
    }
}
