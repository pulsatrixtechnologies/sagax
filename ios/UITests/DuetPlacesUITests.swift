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
        app.buttons["home-apps"].firstMatch.tap()
        let updates = app.menuRow("home-apps.updates")
        XCTAssertTrue(updates.waitForExistence(timeout: 10), "the apps menu still leads to Updates")
        updates.tap()
        let sheet = app.staticTexts["Updates"]
        XCTAssertTrue(sheet.waitForExistence(timeout: 15), "what waits on the person, across their bots")
        sheet.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
            .press(forDuration: 0.1, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.99)))
        assertFirstScreen(in: app, gone: sheet, "the sheet of what waits pulled down")
    }

    /// Every field of the places takes the keyboard and its place stays, in
    /// both appearances, on the demo's own server: the bar that adds a task,
    /// the search, the reply bar of a task's page, the card and the sheet
    /// that ask for a page, the search of the finished work, and the reader
    /// of a delivered text, whose words are kept between two openings.
    @MainActor
    func testEveryFieldOfThePlacesKeepsItsPlaceUnderTheKeyboard() throws {
        try XCTSkipUnless(UIDevice.current.userInterfaceIdiom == .phone)
        continueAfterFailure = false
        XCUIDevice.shared.orientation = .portrait
        for look in ["dark", "light"] {
            let app = XCUIApplication()
            app.terminate()
            app.launchArguments = [
                "-demo", "-demo-skip-terms", "-demo-terms-accepted", "-noLaunchMascot", "-paritySkin", "duet-\(look)",
                "-AppleLanguages", "(fr-CA)", "-AppleLocale", "fr_CA",
                "-companion.onboarding.welcomeSeen", "YES", "-companion.onboarding.notificationsSeen", "YES",
            ]
            app.launch()
            let tasksPlace = element("duet-place-tasks", in: app)
            XCTAssertTrue(tasksPlace.waitForExistence(timeout: 60), "the bar of places")
            ParityShots.save("places-conversation-\(look)", app, ready: tasksPlace)

            // Tasks: the bar that adds a task, then the search
            tasksPlace.tap()
            let tasks = element("duet-tasks-page", in: app)
            XCTAssertTrue(tasks.waitForExistence(timeout: 15))
            let row = element("duet-task.todo:task_demo_weekly", in: app)
            XCTAssertTrue(row.waitForExistence(timeout: 30), "the demo's tasks")
            ParityShots.save("places-tasks-\(look)", app, ready: row)
            let add = element("duet-tasks-add", in: app)
            XCTAssertTrue(add.waitForExistence(timeout: 15))
            add.tap()
            add.typeText("Appeler l'imprimeur")
            XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 10), "the software keyboard is up")
            XCTAssertTrue(tasks.exists, "the bar that adds a task: the place stays")
            XCTAssertFalse(element("duet-place-pages", in: app).exists, "the bar of places leaves for the keyboard")
            ParityShots.save("field-tasks-add-\(look)", app, ready: add)
            element("duet-tasks-search", in: app).tap()
            let find = element("duet-tasks-search-field", in: app)
            XCTAssertTrue(find.waitForExistence(timeout: 10))
            find.typeText("plan")
            XCTAssertTrue(tasks.exists, "the search: the place stays")
            ParityShots.save("field-tasks-search-\(look)", app, ready: find)
            element("duet-tasks-search", in: app).tap()

            // a task's own page: its reply bar
            XCTAssertTrue(row.waitForExistence(timeout: 15))
            row.tap()
            let reply = element("duet-task-reply", in: app)
            XCTAssertTrue(reply.waitForExistence(timeout: 15))
            reply.tap()
            reply.typeText("Merci")
            XCTAssertTrue(element("duet-task-page", in: app).exists, "the reply bar: the task's page stays")
            ParityShots.save("field-task-reply-\(look)", app, ready: reply)
            element("duet-task-back", in: app).tap()

            // Pages: the card on top, then the search
            let pagesPlace = element("duet-place-pages", in: app)
            XCTAssertTrue(pagesPlace.waitForExistence(timeout: 15), "the bar is back once the keyboard is gone")
            pagesPlace.tap()
            let pages = element("duet-pages", in: app)
            XCTAssertTrue(pages.waitForExistence(timeout: 15))
            let file = app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH 'duet-page.file:demo-thread-atlas'")).firstMatch
            XCTAssertTrue(file.waitForExistence(timeout: 30), "what the demo's bot delivered")
            ParityShots.save("places-pages-\(look)", app, ready: file)
            let words = element("duet-pages-words", in: app)
            XCTAssertTrue(words.waitForExistence(timeout: 10))
            words.tap()
            words.typeText("Un menu pour la fin de semaine")
            XCTAssertTrue(pages.exists, "the card on top: the place stays")
            ParityShots.save("field-pages-create-\(look)", app, ready: words)
            element("duet-pages-search", in: app).tap()
            let query = element("duet-pages-query", in: app)
            XCTAssertTrue(query.waitForExistence(timeout: 10))
            query.typeText("plan")
            XCTAssertTrue(pages.exists, "the search: the place stays")
            ParityShots.save("field-pages-search-\(look)", app, ready: query)
            element("duet-pages-search", in: app).tap()

            // the reader of a delivered text: typing stays, and what was typed is kept
            XCTAssertTrue(file.waitForExistence(timeout: 15))
            file.tap()
            let reader = element("duet-reader", in: app)
            let editor = element("duet-reader-text", in: app)
            XCTAssertTrue(editor.waitForExistence(timeout: 30))
            editor.tap()
            editor.typeText("Relu. ")
            XCTAssertTrue(reader.exists, "the reader: typing does not close it")
            XCTAssertTrue(element("duet-reader-discard", in: app).waitForExistence(timeout: 10), "a change offers the way back to the delivered text")
            ParityShots.save("field-reader-\(look)", app, ready: editor)
            element("duet-reader-close", in: app).tap()
            XCTAssertTrue(file.waitForExistence(timeout: 15))
            file.tap()
            XCTAssertTrue(editor.waitForExistence(timeout: 30))
            XCTAssertTrue((editor.value as? String)?.contains("Relu.") == true, "closed by its button: the words are there at the next opening")
            // a pull down, where the system closes the reader that way, keeps them too
            // from the file's name, under the status bar (the very top edge is the system's)
            reader.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.105))
                .press(forDuration: 0.1, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.95)))
            let pulled = !editor.waitForExistence(timeout: 4)
            print("DUET_READER_PULL_DOWN_CLOSED look=\(look) closed=\(pulled)")
            if pulled {
                XCTAssertTrue(file.waitForExistence(timeout: 15))
                file.tap()
                XCTAssertTrue(editor.waitForExistence(timeout: 30))
                XCTAssertTrue((editor.value as? String)?.contains("Relu.") == true, "closed by a pull down: the words are there at the next opening")
            }
            element("duet-reader-discard", in: app).tap()
            XCTAssertFalse((editor.value as? String)?.contains("Relu.") == true, "Discard changes gives the delivered text back")
            element("duet-reader-close", in: app).tap()

            // the sheet that asks for a page
            let create = element("duet-pages-add", in: app)
            XCTAssertTrue(create.waitForExistence(timeout: 15))
            create.tap()
            let ask = element("duet-request-words", in: app)
            XCTAssertTrue(ask.waitForExistence(timeout: 15))
            ask.typeText("Le pointage des équipes")
            XCTAssertTrue(pages.exists, "the sheet over the place: the place stays under it")
            ParityShots.save("field-pages-request-\(look)", app, ready: ask)
            element("duet-request-close", in: app).tap()

            // the computers, from a place, and back to it
            let computer = element("duet-place-computer", in: app)
            XCTAssertTrue(computer.waitForExistence(timeout: 15))
            computer.tap()
            let close = element("duet-computer-close", in: app)
            XCTAssertTrue(close.waitForExistence(timeout: 15))
            ParityShots.save("places-computer-\(look)", app, ready: element("duet-computer-title", in: app))
            close.tap()
            XCTAssertTrue(pages.waitForExistence(timeout: 15), "closed, the computers give the place back")

            let conversation = element("duet-place-conversation", in: app)
            XCTAssertTrue(conversation.waitForExistence(timeout: 15))
            conversation.tap()
            assertFirstScreen(in: app, gone: pages, "Conversation leads back from the pages")
            app.terminate()
        }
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
