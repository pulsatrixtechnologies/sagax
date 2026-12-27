import XCTest

final class DotEntryUITests: XCTestCase {
    @MainActor
    func testDotControlsFromChat() throws {
        continueAfterFailure = false
        for language in ["en", "fr"] {
            for theme in ["black", "daylight"] {
                let app = XCUIApplication()
                app.launchArguments = [
                    "-reset-pairings", "-demo", "-demo-clock", "1791000000", "-demo-skip-terms",
                    "-AppleLanguages", "(\(language))", "-AppleLocale", language == "fr" ? "fr_CA" : "en_US",
                    "-companion.prefs.theme.mode", "fixed", "-companion.prefs.theme.fixed", theme
                ]
                app.launch()
                let prefix = "dot-\(language)-\(theme)"
                func first(_ identifiers: [String]) -> XCUIElement {
                    app.descendants(matching: .any).matching(NSPredicate(format: "identifier IN %@", identifiers)).firstMatch
                }
                let pixel = first(["chat-row.demo-pixel", "desktop-row.demo-pixel", "desktop-pinned.demo-pixel"])
                if !pixel.waitForExistence(timeout: 10) {
                    ParityShots.save(prefix + "-home", app, ready: first(["roster-list", "desktop-sidebar-expand", "terms-accept"]))
                    let expand = app.buttons["desktop-sidebar-expand"].firstMatch
                    if expand.exists { expand.tap() }
                }
                XCTAssertTrue(pixel.waitForExistence(timeout: 25))
                // The tablet demo has its own first-run dialog over the sidebar.
                if UIDevice.current.userInterfaceIdiom == .pad {
                    let accept = app.buttons["terms-accept"].firstMatch
                    if accept.waitForExistence(timeout: 5) {
                        accept.tap()
                        let gone = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == false"), object: accept)
                        XCTAssertEqual(XCTWaiter.wait(for: [gone], timeout: 10), .completed)
                    }
                }
                pixel.tap()
                let name = first(["chat-name", "desktop-chat-pill"])
                if !name.waitForExistence(timeout: 4) { pixel.tap() }
                XCTAssertTrue(name.waitForExistence(timeout: 12))
                ParityShots.save(prefix + "-chat", app, ready: name)
                name.tap()
                let elements = app.descendants(matching: .any)
                let avatar = first(["profile-mascot", "desktop-panel-avatar"])
                XCTAssertTrue(avatar.waitForExistence(timeout: 10))
                ParityShots.save(prefix + "-panel", app, ready: avatar)
                avatar.press(forDuration: 1)
                let customize = app.buttons["bot-panel.customize"].firstMatch
                XCTAssertTrue(customize.waitForExistence(timeout: 5))
                customize.tap()
                let watch = elements["layout.dotWatch.dotCall"].firstMatch
                let widget = elements["layout.dotWidget.dotWrite"].firstMatch
                let list = app.collectionViews.containing(NSPredicate(format: "identifier BEGINSWITH 'layout.'")).firstMatch
                XCTAssertTrue(list.waitForExistence(timeout: 5))
                for _ in 0..<20 {
                    if watch.exists && watch.isHittable { break }
                    list.swipeUp()
                }
                XCTAssertTrue(watch.exists && watch.isHittable)
                XCTAssertTrue(widget.exists)
                ParityShots.save(prefix + "-customize", app, ready: watch)
                let dictate = elements["layout.dotWatch.dotDictate"].firstMatch
                XCTAssertGreaterThan(watch.frame.midY, dictate.frame.midY)
                watch.buttons.element(boundBy: 0).tap()
                XCTAssertLessThan(watch.frame.midY, dictate.frame.midY)
                let hide = watch.buttons.element(boundBy: 2)
                let previous = hide.label
                hide.tap()
                XCTAssertNotEqual(hide.label, previous)
                ParityShots.save(prefix + "-edited", app, ready: hide)
                app.terminate()
            }
        }
    }
}
