import XCTest

/// Duet's Pages and Computer places, each opened on its own
/// (`-duetPlace`), in French, dark and light. The made-up rows show every
/// state; the demo's own server proves the lists read the app's real calls
/// and that an item opens in its viewer.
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
            "-companion.duet.pagesGrid", "NO", "-duetPlace", place,
        ] + (state.map { ["-duetPlaceState", $0] } ?? []) + extra
        app.launch()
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
            let title = expect("duet-pages-title", app, 60)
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
        ParityShots.save("pages-page-dark", app, ready: expect("page-surface-web", app))
    }

    @MainActor
    func testAskingForAPageGoesToTheConversation() {
        let app = open("pages", state: "list")
        expect("duet-pages-create", app, 60).tap()
        let words = expect("duet-request-words", app)
        ParityShots.save("pages-request-dark", app, ready: words)
        expect("duet-request-close", app).tap()
        expect("duet-pages-add", app).tap()
        XCTAssertTrue(expect("duet-request-send", app).exists)
        XCTAssertFalse(element("duet-request-send", app).isEnabled, "nothing to send yet")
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
        let row = expect("duet-computer-row.server", app, 60)
        XCTAssertTrue(element("duet-ask.demo-scout", app).exists, "what stopped for an answer")
        ParityShots.save("computer-demo-dark", app, ready: row)
        row.tap()
        ParityShots.save("computer-screen-dark", app, ready: expect("computer-back", app))
        expect("computer-back", app).tap()
        XCTAssertTrue(row.waitForExistence(timeout: 10))
    }
}
