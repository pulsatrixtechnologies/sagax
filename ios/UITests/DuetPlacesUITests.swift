import XCTest

/// The places under Duet's first screen (#9616) open what they name, and the
/// way back gives the first screen again: the computer, what waits on the
/// person, and the bot's pages.
///
/// The computer is a push on the home's navigation stack, asked for by a
/// conversation that stands in a hosting controller of its own
/// (`DuetDetached`): this is where it is held to work. On the demo (no
/// fixture server), by taps only.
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

        // Computer: pushed over the first screen, and back
        computer.tap()
        let back = element("computer-back", in: app)
        XCTAssertTrue(back.waitForExistence(timeout: 15), "the Computer place opens the bot's computer")
        XCTAssertTrue(element("computer-trackpad", in: app).exists, "the computer's own page")
        attach("the computer, from its place", app)
        back.tap()
        assertFirstScreen(in: app, gone: back, "back from the computer")

        // Tasks: what waits on the person, across their bots
        element("duet-place-tasks", in: app).tap()
        let updates = app.staticTexts["Updates"]
        XCTAssertTrue(updates.waitForExistence(timeout: 15), "the Tasks place opens what waits on the person")
        attach("tasks, from their place", app)
        updates.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
            .press(forDuration: 0.1, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.99)))
        assertFirstScreen(in: app, gone: updates, "the sheet of what waits pulled down")

        // Pages: the bot's library, over the first screen
        element("duet-place-pages", in: app).tap()
        let leave = element("profile-back", in: app)
        XCTAssertTrue(leave.waitForExistence(timeout: 15), "the Pages place opens the bot's pages")
        attach("pages, from their place", app)
        // back from the library to the bot's panel it belongs to, then out of the panel
        leave.tap()
        let close = element("panel-close", in: app)
        XCTAssertTrue(close.waitForExistence(timeout: 10), "the bot's panel, behind its library")
        close.tap()
        assertFirstScreen(in: app, gone: close, "back from the pages")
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
