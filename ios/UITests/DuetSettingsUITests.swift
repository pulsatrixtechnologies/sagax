import XCTest

/// Duet (#9616) is picked and left in Settings > Appearance: Settings stay on
/// that page both ways, with the looks and the Primary Bot row in front of
/// the person. The home was once swapped for Duet's first screen (and back)
/// at the tap, under the open Settings: the navigation stack built its root
/// again, and Settings came back on their first page.
///
/// On the demo (no fixture server), by taps only: the launch route that opens
/// a Settings page (`-paritySettingsRoute`) opens it again on a Settings view
/// made anew, and would hide exactly that.
final class DuetSettingsUITests: XCTestCase {
    /// A look offered in light and in dark, whatever the phone wears (Black has no light one).
    private let other = "sagax"

    @MainActor
    func testAppearanceStaysOpenWhenDuetIsPickedAndLeft() throws {
        continueAfterFailure = false
        XCUIDevice.shared.orientation = .portrait
        let app = XCUIApplication()
        app.terminate()
        app.launchArguments = [
            "-store-preview",
            "-AppleLanguages", "(en)", "-AppleLocale", "en_US",
            "-companion.onboarding.welcomeSeen", "YES",
            "-companion.onboarding.notificationsSeen", "YES",
        ]
        app.launch()

        // the look is saved on the phone: a run that stopped half way may have left Duet worn
        let home = element("home-account", in: app), duetMenu = element("duet-menu", in: app)
        XCTAssertTrue(waitForEither(home, duetMenu, timeout: 60), "the home, or Duet's first screen")
        if duetMenu.exists {
            openAppearance(in: app, fromDuet: true)
            pick(other, in: app)
        } else {
            openAppearance(in: app, fromDuet: false)
        }

        // Duet picked, a Primary Bot already chosen (Scout, in the demo): worn at once, the page stays
        pick("duet", in: app)
        assertAppearanceOpen(in: app, wearing: "duet", "after Duet was picked")
        let primaryBot = element("duet.primary-bot", in: app)
        XCTAssertTrue(primaryBot.waitForExistence(timeout: 5), "the Primary Bot row, under the looks")
        reveal(primaryBot, in: app)
        attach("appearance, Duet picked", app)

        // the Primary Bot's page opens over Appearance and gives it back
        primaryBot.tap()
        let cancel = element("duet-primary-cancel", in: app)
        XCTAssertTrue(cancel.waitForExistence(timeout: 10), "the Primary Bot's page")
        attach("the Primary Bot's page", app)
        cancel.tap()
        assertAppearanceOpen(in: app, wearing: "duet", "after the Primary Bot's page closed")

        // another look while Duet is worn: Duet is left, the page stays
        pick(other, in: app)
        assertAppearanceOpen(in: app, wearing: other, "after Duet was left")
        attach("appearance, Duet left", app)

        // worn again, then left from the Settings Duet's own drawer opens
        pick("duet", in: app)
        assertAppearanceOpen(in: app, wearing: "duet", "after Duet was picked again")
        closeSettings(in: app)
        XCTAssertTrue(duetMenu.waitForExistence(timeout: 20), "Duet's first screen, once Settings close")
        openAppearance(in: app, fromDuet: true)
        pick(other, in: app)
        assertAppearanceOpen(in: app, wearing: other, "after Duet was left from its own Settings")
        closeSettings(in: app)
        XCTAssertTrue(home.waitForExistence(timeout: 20), "the home, once Settings close")
        XCTAssertFalse(duetMenu.exists, "Duet's first screen is gone with the look")
    }

    private func element(_ identifier: String, in app: XCUIApplication) -> XCUIElement {
        app.descendants(matching: .any).matching(identifier: identifier).firstMatch
    }

    private func family(_ id: String, in app: XCUIApplication) -> XCUIElement {
        app.buttons["skin.family.\(id)"]
    }

    @MainActor
    private func waitForEither(_ first: XCUIElement, _ second: XCUIElement, timeout: TimeInterval) -> Bool {
        let deadline = Date().addingTimeInterval(timeout)
        while Date() < deadline {
            if first.exists || second.exists { return true }
            RunLoop.current.run(until: Date().addingTimeInterval(0.5))
        }
        return false
    }

    /// Scrolls the page towards an element that cannot take a tap yet. A few
    /// tries each way, then the tap is left to find it: the hit point XCUITest
    /// computes is not always there for a card that is in plain view.
    @MainActor
    private func reveal(_ target: XCUIElement, in app: XCUIApplication) {
        for _ in 0..<4 where !(target.exists && target.isHittable) { app.swipeUp(velocity: .slow) }
        for _ in 0..<4 where !(target.exists && target.isHittable) { app.swipeDown(velocity: .slow) }
    }

    @MainActor
    private func openAppearance(in app: XCUIApplication, fromDuet: Bool) {
        if fromDuet {
            element("duet-menu", in: app).tap()
            let settings = element("duet-drawer-settings", in: app)
            XCTAssertTrue(settings.waitForExistence(timeout: 10), "Settings, at the foot of Duet's drawer")
            settings.tap()
        } else {
            element("home-account", in: app).tap()
            let inMenu = element("account-menu.settings", in: app)
            if inMenu.waitForExistence(timeout: 2) { inMenu.tap() }
        }
        let row = element("settings-appearance", in: app)
        XCTAssertTrue(row.waitForExistence(timeout: 20), "Settings, on their first page")
        reveal(row, in: app)
        row.tap()
        XCTAssertTrue(family("duet", in: app).waitForExistence(timeout: 10), "Appearance offers Duet on an iPhone")
    }

    @MainActor
    private func pick(_ id: String, in app: XCUIApplication) {
        let card = family(id, in: app)
        XCTAssertTrue(card.waitForExistence(timeout: 10), "the \(id) look")
        reveal(card, in: app)
        card.tap()
    }

    /// Appearance is still the page on screen, and the look just picked is worn.
    @MainActor
    private func assertAppearanceOpen(in app: XCUIApplication, wearing id: String, _ moment: String) {
        // the looks are drawn by the Appearance page alone: back on the first
        // page of Settings, no card is left to be found
        let card = family(id, in: app)
        XCTAssertTrue(card.waitForExistence(timeout: 10), "\(moment): Settings went back to their first page, the looks are gone")
        expectation(for: NSPredicate(format: "isSelected == true"), evaluatedWith: card)
        waitForExpectations(timeout: 10)
        XCTAssertTrue(element("settings-back", in: app).exists, "\(moment): a page of Settings is in front, with its way back")
    }

    @MainActor
    private func closeSettings(in app: XCUIApplication) {
        let back = element("settings-back", in: app)
        if back.waitForExistence(timeout: 5) { back.tap() }
        let close = element("settings-close", in: app)
        XCTAssertTrue(close.waitForExistence(timeout: 10), "the X of Settings")
        close.tap()
    }

    @MainActor
    private func attach(_ name: String, _ app: XCUIApplication) {
        let shot = XCTAttachment(screenshot: app.screenshot())
        shot.name = name
        shot.lifetime = .keepAlways
        add(shot)
    }
}
