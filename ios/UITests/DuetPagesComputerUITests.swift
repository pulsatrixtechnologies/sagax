import XCTest

/// Duet's Pages and Computer places, each opened from the bar of places as
/// in a shipped build, in French, dark and light. The made-up rows
/// (`-duetPlaceState`) show every state; the demo's own server proves the
/// lists read the app's real calls and that an item opens in its viewer.
final class DuetPagesComputerUITests: XCTestCase {
    override func setUp() { continueAfterFailure = false }

    @MainActor
    private func open(_ place: String, state: String? = nil, dark: Bool = true, extra: [String] = []) -> XCUIApplication {
        XCUIDevice.shared.orientation = .portrait
        let app = XCUIApplication()
        app.terminate()
        app.launchArguments = [
            "-demo", "-demo-skip-terms", "-demo-terms-accepted", "-noLaunchMascot",
            "-paritySkin", dark ? "duet-dark" : "duet-light",
            "-AppleLanguages", "(fr-CA)", "-AppleLocale", "fr_CA",
            "-companion.onboarding.welcomeSeen", "YES", "-companion.onboarding.notificationsSeen", "YES",
        ] + (state.map { ["-duetPlaceState", $0] } ?? []) + extra
        app.launch()
        // the place of the bar, under Duet's first screen
        let button = element("duet-place-\(place)", app)
        XCTAssertTrue(button.waitForExistence(timeout: 60), "the bar of places")
        button.tap()
        return app
    }

    private func element(_ id: String, _ app: XCUIApplication) -> XCUIElement {
        app.descendants(matching: .any).matching(identifier: id).firstMatch
    }

    @MainActor
    private func expect(_ id: String, _ app: XCUIApplication, _ wait: TimeInterval = 20) -> XCUIElement {
        let found = element(id, app)
        XCTAssertTrue(found.waitForExistence(timeout: wait), id)
        return found
    }

    @MainActor
    func testPagesInBothAppearances() {
        for dark in [true, false] {
            let look = dark ? "dark" : "light"
            let app = open("pages", state: "list", dark: dark)
            let title = expect("duet-place-title", app, 60)
            XCTAssertEqual(title.label, "Pages")
            let row = expect("duet-page.page:sample-launch", app)
            ParityShots.save("pages-list-\(look)", app, ready: row)
            XCTAssertEqual(element("duet-pages-all", app).label, "Tout voir (8)")
            app.swipeUp()
            ParityShots.save("pages-templates-\(look)", app, ready: title)
            element("duet-pages-all", app).tap()
            XCTAssertTrue(element("duet-page.page:sample-menu", app).waitForExistence(timeout: 5), "See all shows the rest")
        }
    }

    @MainActor
    func testPagesFiltersSearchAndGrid() {
        let app = open("pages", state: "list")
        _ = expect("duet-page.page:sample-launch", app, 60)
        expect("duet-pages-layout", app).tap()
        ParityShots.save("pages-grid-dark", app, ready: expect("duet-page.page:sample-launch", app))
        expect("duet-pages-layout", app).tap()
        expect("duet-pages-search", app).tap()
        let field = expect("duet-pages-query", app)
        field.tap()
        field.typeText("affiche")
        XCTAssertTrue(element("duet-page.file:sample-thread:poster", app).waitForExistence(timeout: 5))
        XCTAssertFalse(element("duet-page.page:sample-launch", app).exists, "the search leaves the others out")
        ParityShots.save("pages-search-dark", app, ready: field)
        expect("duet-pages-search", app).tap()
        expect("duet-pages-types", app).tap()
        app.buttons["Images"].firstMatch.tap()
        XCTAssertTrue(element("duet-page.file:sample-thread:poster", app).waitForExistence(timeout: 5))
        XCTAssertFalse(element("duet-page.page:sample-launch", app).exists, "the type leaves the others out")
    }

    @MainActor
    func testPagesStates() {
        for (state, id) in [("empty", "duet-pages-empty"), ("loading", "duet-pages-loading"), ("failed", "duet-pages-failed"), ("offline", "duet-pages-offline")] {
            let app = open("pages", state: state, dark: state != "empty")
            ParityShots.save("pages-\(state)", app, ready: expect(id, app, 60))
        }
    }

    /// The demo's server: the real lists, the real viewers.
    @MainActor
    func testPagesReadsTheConversationAndOpensItsViewers() {
        let app = open("pages")
        let page = expect("duet-page.page:demo-page-weekly", app, 60)
        let text = app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH 'duet-page.file:demo-thread-atlas'"))
        XCTAssertEqual(text.count, 2, "what was delivered; what the person sent stays out")
        Thread.sleep(forTimeInterval: 3)
        ParityShots.save("pages-demo-dark", app, ready: page)
        text.element(boundBy: 0).tap()
        let export = expect("duet-reader-export", app)
        XCTAssertTrue(expect("duet-reader-text", app).exists)
        ParityShots.save("pages-reader-dark", app, ready: export)
        expect("duet-reader-close", app).tap()
        XCTAssertTrue(page.waitForExistence(timeout: 10))
        page.tap()
        let web = expect("page-surface-web", app)
        Thread.sleep(forTimeInterval: 5)
        ParityShots.save("pages-page-dark", app, ready: web)
    }

    /// The card takes the words in place; the round button and the templates
    /// open the same request in a sheet.
    @MainActor
    func testAskingForAPage() {
        let app = open("pages", state: "list")
        let words = expect("duet-pages-words", app, 60)
        XCTAssertFalse(element("duet-pages-send", app).isEnabled, "nothing to send yet")
        words.tap()
        words.typeText("Un menu pour la fin de semaine, avec les prix et une photo par plat")
        XCTAssertTrue(element("duet-pages-send", app).isEnabled)
        XCTAssertFalse(element("duet-pages-add", app).exists, "the round button steps aside while the person writes")
        ParityShots.save("pages-writing-dark", app, ready: words)
        app.swipeUp()
        app.swipeUp()
        let add = expect("duet-pages-add", app)
        add.tap()
        ParityShots.save("pages-request-dark", app, ready: expect("duet-request-words", app))
        XCTAssertFalse(element("duet-request-send", app).isEnabled, "nothing to send yet")
        expect("duet-request-close", app).tap()
    }

    @MainActor
    func testComputerInBothAppearances() {
        for dark in [true, false] {
            let look = dark ? "dark" : "light"
            let app = open("computer", state: "list", dark: dark)
            let title = expect("duet-computer-title", app, 60)
            ParityShots.save("computer-list-\(look)", app, ready: expect("duet-ask.sample-scout", app))
            expect("duet-ask-later", app).tap()
            let away = expect("duet-computer-row.desktop:travel", app)
            Thread.sleep(forTimeInterval: 1)
            ParityShots.save("computer-rows-\(look)", app, ready: title)
            XCTAssertFalse(element("duet-ask.sample-scout", app).exists, "set aside")
            XCTAssertTrue(element("duet-turn.sample-scout", app).exists, "it waits under Your turn")
            away.tap()
            ParityShots.save("computer-rest-\(look)", app, ready: expect("duet-rest", app))
            expect("duet-rest-back", app).tap()
            XCTAssertTrue(away.waitForExistence(timeout: 10))
        }
    }

    @MainActor
    func testComputerStates() {
        for (state, id) in [("empty", "duet-computer-empty"), ("loading", "duet-computer-loading"), ("failed", "duet-computer-failed"), ("offline", "duet-computer-row.desktop:travel")] {
            let app = open("computer", state: state)
            ParityShots.save("computer-\(state)", app, ready: expect(id, app, 60))
        }
    }

    /// The demo's server: what runs now, and the remote screen behind a row.
    @MainActor
    func testComputerReadsWhatRunsAndOpensItsScreen() {
        let app = open("computer")
        let row = expect("duet-computer-row.cloud", app, 60)
        XCTAssertTrue(element("duet-ask.demo-scout", app).exists, "what stopped for an answer")
        ParityShots.save("computer-demo-dark", app, ready: row)
        row.tap()
        let back = expect("computer-back", app)
        Thread.sleep(forTimeInterval: 3)
        ParityShots.save("computer-screen-dark", app, ready: back)
        expect("computer-back", app).tap()
        XCTAssertTrue(row.waitForExistence(timeout: 10))
    }
}
