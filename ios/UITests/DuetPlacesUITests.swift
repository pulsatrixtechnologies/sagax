import XCTest

/// The places under Duet's first screen (#9616) open what they name, and the
/// way back gives the first screen again: the computers, the tasks and the
/// pages (#8708, #8709, #11311).
///
/// Tasks and Pages take the conversation's place between Duet's own header
/// and its bar of places; a field touched there takes the keyboard and the
/// place stays. The computers open over the first screen, with their own
/// close. All of it is asked for by a conversation that stands in a hosting
/// controller of its own (`DuetDetached`): this is where it is held to work.
/// On the demo (no fixture server), by taps only, as in a shipped build.
final class DuetPlacesUITests: XCTestCase {
    @MainActor
    func testHeaderStaysAboveTheThread() throws {
        try XCTSkipUnless(UIDevice.current.userInterfaceIdiom == .phone)
        XCUIDevice.shared.orientation = .portrait
        let app = XCUIApplication()
        for pushed in [false, true] {
            app.launchArguments = [
                "-store-preview", "-paritySkin", "duet-light",
                "-AppleLanguages", "(fr-CA)", "-AppleLocale", "fr_CA",
                "-companion.onboarding.welcomeSeen", "YES",
                "-companion.onboarding.notificationsSeen", "YES",
            ] + (pushed ? ["-open-first"] : [])
            app.launch()
            let control = element(pushed ? "chat-name" : "duet-menu", in: app)
            XCTAssertTrue(control.waitForExistence(timeout: 30))
            ParityShots.save(pushed ? "duet-pushed-header" : "duet-home-header", app, ready: control)
            XCTAssertLessThan(control.frame.midY - app.frame.minY, 120, "The header must stay in the top safe area and header band")
            app.terminate()
        }
    }

    @MainActor
    func testLargeTextMenuAndPlaceBounds() throws {
        XCUIDevice.shared.orientation = .portrait
        let app = XCUIApplication()
        app.launchArguments = [
            "-store-preview", "-AppleLanguages", "(en)", "-AppleLocale", "en_US",
            "-companion.onboarding.welcomeSeen", "YES", "-companion.onboarding.notificationsSeen", "YES",
            "-paritySkin", "duet-dark", "-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL",
        ]
        app.launch()
        let computer = element("duet-place-computer", in: app)
        XCTAssertTrue(computer.waitForExistence(timeout: 60))
        XCTAssertEqual(computer.frame.maxX, app.frame.maxX - 16, accuracy: 1)
        XCTAssertGreaterThanOrEqual(element("composer-mic", in: app).frame.width, 44)
        let plus = element("composer-plus", in: app)
        plus.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
        let more = element("plus-more", in: app)
        XCTAssertTrue(more.waitForExistence(timeout: 10))
        more.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
        let compact = element("plus-compact", in: app)
        XCTAssertTrue(compact.waitForExistence(timeout: 10))
        XCTAssertGreaterThan(compact.frame.height, element("plus-back", in: app).frame.height)
        attach("more at the largest size", app)
    }

    @MainActor
    func testThePlacesOpenTheComputerTasksAndPages() throws {
        continueAfterFailure = false
        XCUIDevice.shared.orientation = .portrait
        let app = XCUIApplication()
        app.terminate()
        app.launchArguments = [
            "-store-preview",
            "-AppleLanguages", "(en)", "-AppleLocale", "en_US",
            "-companion.onboarding.welcomeSeen", "YES",
            "-companion.onboarding.notificationsSeen", "YES",
            // Scout holds the Primary Bot role in the demo: Duet opens on its conversation
            "-paritySkin", "duet-dark",
        ]
        app.launch()

        let computer = element("duet-place-computer", in: app)
        XCTAssertTrue(computer.waitForExistence(timeout: 60), "the places, under Duet's first screen")

        // Computer: what runs on the person's computers, over the first screen, with its own close
        computer.tap()
        let close = element("duet-computer-close", in: app)
        XCTAssertTrue(close.waitForExistence(timeout: 15), "the Computer place opens the list of what runs")
        XCTAssertTrue(element("duet-computer-title", in: app).exists)
        XCTAssertTrue(element("duet-computer-new", in: app).exists, "a way to start something there")
        attach("the computers, from their place", app)
        close.tap()
        assertFirstScreen(in: app, gone: close, "back from the computers")

        // Tasks: its own place, between the same header and the same bar
        element("duet-place-tasks", in: app).tap()
        let tasks = element("duet-tasks-page", in: app)
        XCTAssertTrue(tasks.waitForExistence(timeout: 15), "the Tasks place opens the tasks")
        XCTAssertEqual(element("duet-place-title", in: app).label, "Tasks", "the place's name where the bot stands")
        XCTAssertTrue(element("duet-menu", in: app).exists, "Duet's own header stays")
        XCTAssertTrue(element("duet-place-pages", in: app).exists, "the bar of places stays")
        XCTAssertFalse(app.staticTexts["Updates"].exists, "Updates is no longer what this place opens")
        attach("tasks, from their place", app)
        // a field of the place takes the keyboard: the bar leaves, the place stays
        let add = element("duet-tasks-add", in: app)
        XCTAssertTrue(add.waitForExistence(timeout: 10))
        add.tap()
        add.typeText("Call the printer")
        XCTAssertTrue(tasks.exists, "typing in the place does not close it")
        XCTAssertEqual(add.value as? String, "Call the printer")
        attach("tasks, typing", app)
        // the search takes the keyboard, then gives it back
        element("duet-tasks-search", in: app).tap()
        XCTAssertTrue(element("duet-tasks-search-field", in: app).waitForExistence(timeout: 10))
        XCTAssertTrue(tasks.exists, "searching in the place does not close it")
        element("duet-tasks-search", in: app).tap()
        let conversation = element("duet-place-conversation", in: app)
        XCTAssertTrue(conversation.waitForExistence(timeout: 10), "the bar is back once the keyboard is gone")
        conversation.tap()
        assertFirstScreen(in: app, gone: tasks, "Conversation leads back from the tasks")

        // Pages: its own place too, and the card on top takes words in place
        element("duet-place-pages", in: app).tap()
        let pages = element("duet-pages", in: app)
        XCTAssertTrue(pages.waitForExistence(timeout: 15), "the Pages place opens the finished work")
        XCTAssertEqual(element("duet-place-title", in: app).label, "Pages")
        XCTAssertFalse(element("profile-back", in: app).exists, "the bot's library panel is no longer what this place opens")
        attach("pages, from their place", app)
        let words = element("duet-pages-words", in: app)
        XCTAssertTrue(words.waitForExistence(timeout: 10))
        words.tap()
        words.typeText("A menu for the weekend")
        XCTAssertTrue(pages.exists, "typing in the place does not close it")
        XCTAssertEqual(words.value as? String, "A menu for the weekend")
        attach("pages, typing", app)
        // a pull on the list puts the keyboard away, and the bar is back
        pages.swipeDown()
        XCTAssertTrue(conversation.waitForExistence(timeout: 10), "the bar is back once the keyboard is gone")
        conversation.tap()
        assertFirstScreen(in: app, gone: pages, "Conversation leads back from the pages")

        // Updates stays within reach, from the apps menu
        element("home-apps", in: app).tap()
        let updates = element("home-apps.updates", in: app)
        XCTAssertTrue(updates.waitForExistence(timeout: 10), "the apps menu still leads to Updates")
        updates.tap()
        let sheet = app.staticTexts["Updates"]
        XCTAssertTrue(sheet.waitForExistence(timeout: 15), "what waits on the person, across their bots")
        sheet.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
            .press(forDuration: 0.1, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.99)))
        assertFirstScreen(in: app, gone: sheet, "the sheet of what waits pulled down")
    }

    private func element(_ identifier: String, in app: XCUIApplication) -> XCUIElement {
        app.descendants(matching: .any).matching(identifier: identifier).firstMatch
    }

    /// The first screen is back: what covered it is gone, its header and its
    /// places are there. Not `isHittable`: XCUITest computes no hit point for
    /// what stands in the first screen's own hosting controller, though its
    /// taps land there.
    @MainActor
    private func assertFirstScreen(in app: XCUIApplication, gone: XCUIElement, _ moment: String) {
        expectation(for: NSPredicate(format: "exists == false"), evaluatedWith: gone)
        waitForExpectations(timeout: 15)
        XCTAssertTrue(element("duet-place-computer", in: app).waitForExistence(timeout: 10), "\(moment): the places are back")
        XCTAssertTrue(element("duet-menu", in: app).exists, "\(moment): Duet's header is back")
    }

    @MainActor
    private func attach(_ name: String, _ app: XCUIApplication) {
        let shot = XCTAttachment(screenshot: app.screenshot())
        shot.name = name
        shot.lifetime = .keepAlways
        add(shot)
    }
}
