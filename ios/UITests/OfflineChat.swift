import XCTest

extension XCTestCase {
    @MainActor
    func openOfflineChat(_ id: String, in app: XCUIApplication) {
        let row = app.descendants(matching: .any).matching(NSPredicate(
            format: "identifier IN %@", ["chat-row.", "desktop-row.", "desktop-pinned."].map { $0 + id }
        )).firstMatch
        if UIDevice.current.userInterfaceIdiom == .pad {
            let expand = app.buttons["desktop-sidebar-expand"].firstMatch
            let accept = app.buttons["terms-accept"].firstMatch
            if accept.waitForExistence(timeout: 12) {
                accept.tap()
                XCTAssertTrue(accept.waitForNonExistence(timeout: 20))
            }
            if !row.exists && expand.exists { expand.tap() }
        }
        // A restored scene may not have received the store preview arguments.
        if app.launchArguments.contains("-store-preview"), !row.waitForExistence(timeout: 30),
           UIDevice.current.userInterfaceIdiom == .phone, !app.buttons["chat-row.preview-scout"].exists {
            app.terminate()
            app.launch()
        }
        if !row.waitForExistence(timeout: 15) || !row.isHittable {
            for _ in 0..<4 {
                if row.exists && row.isHittable { break }
                app.swipeUp()
            }
        }
        XCTAssertTrue(row.waitForExistence(timeout: 30), id)
        row.tap()
        let input = app.descendants(matching: .any)["message-input"].firstMatch
        // The first tap can dismiss the approval island.
        if !input.waitForExistence(timeout: 15), row.exists, row.isHittable { row.tap() }
        XCTAssertTrue(input.waitForExistence(timeout: 30))
    }
}
