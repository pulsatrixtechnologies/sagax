import XCTest

/// Customize in Duet (#9616) keeps one way back [D-20261225-004, #10681]:
/// every part hides, except the last way to Customize that is still on
/// screen. Its switch is off and one line says why. With every part hidden,
/// nothing in the app led to Customize nor to Settings any more.
///
/// The test asks every part to hide, saves, starts the app again, reads the
/// saved state back on the first screen, then takes the way that is left to
/// Customize and puts the layout back.
///
/// On the demo (no fixture server), by taps only. The demo keeps the person's
/// layout on the phone, under its own pairing.
final class DuetCustomizeUITests: XCTestCase {
    /// Every part Duet's Customize lists, by the name its row reads, in the
    /// order of the list.
    private let parts = [
        "Bots and groups", "Topics button", "Development button", "The bot", "Apps", "My account",
        "Plus button", "Model choice", "Usage pill", "Voice button",
        "Conversation", "Tasks", "Pages", "Computer",
        "Call microphone", "Hang up",
        "Topics", "Bots and groups list",
        "Dictation", "Working pill", "AI note", "Empty conversation card", "Call menu", "Search in the drawer",
        "Settings in the drawer",
    ]
    /// The last way the list holds: asked last, it is the one that stays.
    private let lastWay = "Settings in the drawer"
    /// Where the demo's pairing keeps the person's preferences on the phone.
    private let storedPreferences = "companion.sidebarPrefs.preview-current"
    /// What the first screen draws for the parts that lead somewhere.
    private let firstScreenParts = [
        "duet-menu", "chat-name", "home-apps", "home-account", "composer-plus", "composer-model",
        "duet-place-conversation", "duet-place-tasks", "duet-place-pages", "duet-place-computer",
    ]
    private var layoutRestored = true

    private var launchArguments: [String] {
        [
            "-store-preview",
            "-AppleLanguages", "(en)", "-AppleLocale", "en_US",
            "-companion.onboarding.welcomeSeen", "YES",
            "-companion.onboarding.notificationsSeen", "YES",
            // Scout holds the Primary Bot role in the demo: Duet opens on its conversation
            "-paritySkin", "duet-dark",
        ]
    }

    @MainActor
    func testTheLastWayBackToCustomizeCannotBeHidden() throws {
        continueAfterFailure = false
        XCUIDevice.shared.orientation = .portrait
        let app = XCUIApplication()
        app.terminate()
        // the layout is saved on the phone: this run starts from the default one,
        // whatever a run that stopped half way left there
        app.launchArguments = launchArguments + ["-\(storedPreferences)", "{}"]
        app.launch()

        let computer = element("duet-place-computer", in: app)
        XCTAssertTrue(computer.waitForExistence(timeout: 60), "the places, under Duet's first screen")
        XCTAssertTrue(element("composer-plus", in: app).exists, "the + of the message bar")

        // Customize, from a touch and hold on the bottom bar
        computer.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).press(forDuration: 1.2)
        let customize = app.buttons["Customize"]
        XCTAssertTrue(customize.waitForExistence(timeout: 10), "touch and hold on a place offers Customize")
        customize.tap()
        let save = app.buttons["Save"]
        XCTAssertTrue(save.waitForExistence(timeout: 15), "the Customize sheet")
        layoutRestored = false

        // every part is asked to hide, one by one
        for part in parts where part != lastWay {
            let hide = app.buttons["Hide \(part)"]
            bring(hide, in: app)
            XCTAssertTrue(hide.exists, "the row of \(part)")
            XCTAssertTrue(hide.isEnabled, "\(part) hides: another way to Customize is still on screen")
            hide.tap()
            expectation(for: NSPredicate(format: "exists == false"), evaluatedWith: hide)
            waitForExpectations(timeout: 10)
        }

        // the last way back to Customize stays: its switch is off, one line says why
        let kept = app.buttons["Hide \(lastWay)"]
        bring(kept, in: app)
        XCTAssertTrue(kept.exists, "the row of the last way back to Customize")
        XCTAssertFalse(kept.isEnabled, "the last way back to Customize: its switch is off")
        let reason = element("layout.lastWay", in: app)
        XCTAssertTrue(reason.exists, "one line says why the last way cannot be hidden")
        kept.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
        XCTAssertTrue(kept.exists, "a tap on the switch that is off hides nothing")
        XCTAssertFalse(app.buttons["Show \(lastWay)"].exists, "the last way is still shown")
        attach("customize, everything asked to hide", app)

        // saved
        save.tap()
        expectation(for: NSPredicate(format: "exists == false"), evaluatedWith: save)
        waitForExpectations(timeout: 15)
        assertEverythingElseHidden(in: app, "once saved")
        attach("first screen, everything hidden but one way", app)

        // read back by an app that starts again
        app.terminate()
        app.launchArguments = launchArguments
        app.launch()
        assertEverythingElseHidden(in: app, "after the app started again")
        attach("first screen, after the app started again", app)

        // the way that is left leads to Customize, where the same row is still held
        openCustomizeFromTheDrawer(in: app)
        let keptAgain = app.buttons["Hide \(lastWay)"]
        bring(keptAgain, in: app)
        XCTAssertTrue(keptAgain.exists, "Customize, reached by the way that was left")
        XCTAssertFalse(keptAgain.isEnabled, "read back: the last way is still the one that stays")
        XCTAssertTrue(element("layout.lastWay", in: app).exists, "read back: the line that says why")
        XCTAssertTrue(app.buttons["Show Plus button"].exists || app.buttons["Show Computer"].exists || app.buttons["Show Dictation"].exists,
                      "read back: the other parts are listed as hidden")
        attach("customize, read back after the app started again", app)

        // everything comes back
        resetLayout(in: app)
        XCTAssertTrue(element("duet-place-computer", in: app).waitForExistence(timeout: 20), "the places are back")
        XCTAssertTrue(element("composer-plus", in: app).exists, "the + is back")
        XCTAssertTrue(element("duet-menu", in: app).exists, "the menu is back")
    }

    override func tearDown() {
        // a run that failed half way leaves its layout on the phone: put the default one back
        if !layoutRestored {
            MainActor.assumeIsolated {
                let app = XCUIApplication()
                app.terminate()
                app.launchArguments = launchArguments
                app.launch()
                if element("message-input", in: app).waitForExistence(timeout: 60), !element("duet-place-computer", in: app).exists {
                    openCustomizeFromTheDrawer(in: app)
                    resetLayout(in: app)
                }
            }
        }
        super.tearDown()
    }

    private func element(_ identifier: String, in app: XCUIApplication) -> XCUIElement {
        app.descendants(matching: .any).matching(identifier: identifier).firstMatch
    }

    /// The first screen with every part hidden but the drawer's Settings. Not
    /// `isHittable`: XCUITest computes no hit point for what stands in the
    /// first screen's own hosting controller.
    @MainActor
    private func assertEverythingElseHidden(in app: XCUIApplication, _ moment: String) {
        XCTAssertTrue(element("message-input", in: app).waitForExistence(timeout: 60), "\(moment): the conversation and its message field")
        // the bars leave with a short fade
        RunLoop.current.run(until: Date().addingTimeInterval(1.5))
        for id in firstScreenParts {
            XCTAssertFalse(element(id, in: app).exists, "\(moment): \(id) is hidden")
        }
    }

    /// The drawer still opens with a pull from the left edge; its Settings
    /// lead to Appearance, which holds Customize.
    @MainActor
    private func openCustomizeFromTheDrawer(in app: XCUIApplication) {
        let settings = element("duet-drawer-settings", in: app)
        for _ in 0..<3 where !settings.exists {
            app.coordinate(withNormalizedOffset: CGVector(dx: 0.01, dy: 0.5))
                .press(forDuration: 0.1, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.85, dy: 0.5)))
            _ = settings.waitForExistence(timeout: 5)
        }
        XCTAssertTrue(settings.exists, "Settings, at the foot of the drawer pulled from the left edge")
        settings.tap()
        let appearance = element("settings-appearance", in: app)
        XCTAssertTrue(appearance.waitForExistence(timeout: 20), "Settings, on their first page")
        bring(appearance, in: app)
        appearance.tap()
        let row = element("settings.messageBarLayout", in: app)
        XCTAssertTrue(row.waitForExistence(timeout: 10), "Appearance holds the layout's row")
        bring(row, in: app)
        row.tap()
        XCTAssertTrue(app.buttons["Reset to defaults"].waitForExistence(timeout: 15) || app.buttons["Done"].waitForExistence(timeout: 5),
                      "Customize, from Settings")
    }

    /// Customize is open from Settings: the default layout comes back, then
    /// Settings close on the first screen.
    @MainActor
    private func resetLayout(in app: XCUIApplication) {
        let reset = app.buttons["Reset to defaults"]
        bring(reset, in: app)
        XCTAssertTrue(reset.exists, "Reset to defaults, at the foot of Customize")
        reset.tap()
        layoutRestored = true
        app.buttons["Done"].tap()
        let back = element("settings-back", in: app)
        if back.waitForExistence(timeout: 10) { back.tap() }
        let close = element("settings-close", in: app)
        XCTAssertTrue(close.waitForExistence(timeout: 10), "the X of Settings")
        close.tap()
        // the drawer Settings were opened from may still stand open
        let shut = element("duet-drawer-close", in: app)
        if shut.waitForExistence(timeout: 3) { shut.tap() }
    }

    /// Scrolls towards an element that cannot take a tap yet: short drags
    /// with no fling, down the list first, then back up. The list is long:
    /// Customize also holds the zones of the Tasks, Pages and Computer
    /// places, and Reset to defaults stands at its foot.
    @MainActor
    private func bring(_ target: XCUIElement, in app: XCUIApplication) {
        let low = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.72))
        let high = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.48))
        for _ in 0..<48 where !(target.exists && target.isHittable) {
            low.press(forDuration: 0.05, thenDragTo: high, withVelocity: .slow, thenHoldForDuration: 0.2)
        }
        for _ in 0..<72 where !(target.exists && target.isHittable) {
            high.press(forDuration: 0.05, thenDragTo: low, withVelocity: .slow, thenHoldForDuration: 0.2)
        }
    }

    @MainActor
    private func attach(_ name: String, _ app: XCUIApplication) {
        let shot = XCTAttachment(screenshot: app.screenshot())
        shot.name = name
        shot.lifetime = .keepAlways
        add(shot)
    }
}
