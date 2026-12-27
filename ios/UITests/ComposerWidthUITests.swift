import XCTest

/// The phone composer spans the screen like the reference chat bar (owner,
/// 2026-10-18): 12 pt from each edge of the safe area, the "+" inside the
/// capsule, and the quick-reply row above it scrolling from
/// edge to edge, its first chip on the bar's leading edge and its last one
/// whole once scrolled to the end.
///
/// Runs against the bundled StorePreview fleet: no paired computer, and the
/// preview has no API client, so nothing here can be sent anywhere.
final class ComposerWidthUITests: XCTestCase {
    /// Mirrors the margin and the two button insets of the standard capsule.
    private let margin: CGFloat = 12
    private let plusInset: CGFloat = 6
    private let capsuleInset: CGFloat = 9.3
    private let tolerance: CGFloat = 1

    private var french: Bool { ProcessInfo.processInfo.environment["COMPOSER_LANG"] == "fr" }

    @MainActor
    func testPortraitBarAndChipsSpanTheScreen() {
        let app = openChat()
        checkBar(in: app, label: "portrait, keyboard closed")
        openKeyboard(in: app)
        checkBar(in: app, label: "portrait, keyboard open")
        checkChips(in: app, label: "portrait")
    }

    @MainActor
    func testPlusMenuKeepsItsEdgesInsideTheScreen() throws {
        try XCTSkipUnless(UIDevice.current.userInterfaceIdiom == .phone, "phone menu")
        for keyboard in [false, true] {
            let app = openChat(extra: ["-paritySkin", "system"], chips: false, row: "chat-row.preview-scout")
            continueAfterFailure = false
            if keyboard { openKeyboard(in: app) }
            let state = keyboard ? "keyboard open" : "keyboard closed"
            XCTAssertFalse(app.scrollViews["composer-chips"].exists)
            recordScreenshot("bar " + state)
            app.buttons["composer-plus"].tap()
            let first = app.buttons[french ? "Photothèque" : "Photo Library"].firstMatch
            XCTAssertTrue(first.waitForExistence(timeout: 5))
            let screen = app.windows.firstMatch.frame
            let status = app.statusBars.firstMatch
            let top = status.exists ? status.frame.maxY : screen.minY + 20
            XCTAssertGreaterThanOrEqual(first.frame.minY, top)
            recordScreenshot("menu top " + state)

            // Long system menus scroll on a small phone. Check the final
            // action once it is reachable, including its bottom padding.
            let last = app.buttons[french ? "Personnaliser" : "Customize"].firstMatch
            let scroll = app.coordinate(withNormalizedOffset: .zero)
                .withOffset(CGVector(dx: first.frame.midX, dy: first.frame.midY + 150))
            // A partially clipped row can already be hittable. Keep dragging
            // until the final action stops moving, including with longer labels.
            var reachedEnd = false
            for _ in 0..<6 {
                let before = last.exists && last.isHittable ? last.frame.maxY : nil
                scroll.press(forDuration: 0.05, thenDragTo: scroll.withOffset(CGVector(dx: 0, dy: -145)))
                if let before, last.exists, last.isHittable, abs(last.frame.maxY - before) <= tolerance {
                    reachedEnd = true
                    break
                }
            }
            XCTAssertTrue(reachedEnd, "The menu did not settle at the last action")
            XCTAssertTrue(last.isHittable)
            XCTAssertLessThan(last.frame.maxY, screen.maxY)
            recordScreenshot("menu bottom " + state)
            app.terminate()
        }
    }

    @MainActor
    func testLandscapeBarSpansTheSafeArea() throws {
        // A landscape iPad is 768 pt or wider: the desktop shell and its
        // pill, not this composer.
        try XCTSkipIf(UIDevice.current.userInterfaceIdiom == .pad, "the iPad turns into the desktop shell")
        let app = openChat()
        XCUIDevice.shared.orientation = .landscapeLeft
        defer { XCUIDevice.shared.orientation = .portrait }
        // the rotation settles before the frames are read
        let plus = app.buttons["composer-plus"]
        XCTAssertTrue(plus.waitForExistence(timeout: 5))
        Thread.sleep(forTimeInterval: 1)
        // A simulator booted without its window (simctl, as on the build
        // Mac) may refuse the turn: say so rather than pass in portrait.
        let window = app.windows.firstMatch.frame
        try XCTSkipUnless(window.width > window.height, "the simulator did not turn to landscape")
        checkBar(in: app, label: "landscape, keyboard closed")
        openKeyboard(in: app)
        checkBar(in: app, label: "landscape, keyboard open")
        checkChips(in: app, label: "landscape")
    }

    @MainActor
    func testAccessibilityPromptFitsThePhone() throws {
        try XCTSkipUnless(UIDevice.current.userInterfaceIdiom == .phone)
        for skin in ["system", "reference-light"] {
            let app = openChat(extra: [
                "-paritySkin", skin,
                "-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL",
            ], chips: false, row: "chat-row.preview-scout")
            let input = app.descendants(matching: .any).matching(identifier: "message-input").firstMatch
            XCTAssertTrue(input.waitForExistence(timeout: 10))
            XCTAssertEqual(input.placeholderValue, "Message")
            ParityShots.save("large-prompt-\(skin)", app, ready: input)
        }
    }

    @MainActor
    func testLargeTextKeepsTheBarWide() {
        let app = openChat(extra: ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityL"])
        checkBar(in: app, label: "large text, keyboard closed")
        openKeyboard(in: app)
        checkBar(in: app, label: "large text, keyboard open")
        checkChips(in: app, label: "large text")
    }

    /// The skin that follows the system: light on a light simulator, dark
    /// on a dark one (the default skin is always dark).
    @MainActor
    func testSystemSkinFollowsTheAppearance() {
        let app = openChat(extra: ["-paritySkin", "system"])
        checkBar(in: app, label: "system skin, keyboard closed")
        openKeyboard(in: app)
        checkBar(in: app, label: "system skin, keyboard open")
        checkChips(in: app, label: "system skin")
    }

    // MARK: - Checks

    /// The capsule starts `margin` in from the leading edge, the field ends
    /// `margin` in from the trailing one (symmetric in landscape, where the
    /// sensor housing's inset adds the same amount on both sides).
    @MainActor
    private func checkBar(in app: XCUIApplication, label: String) {
        let plus = app.buttons["composer-plus"]
        let voice = app.buttons.matching(NSPredicate(format: "identifier IN %@", ["composer-voice", "composer-send"])).firstMatch
        XCTAssertTrue(plus.waitForExistence(timeout: 5), label)
        XCTAssertTrue(voice.waitForExistence(timeout: 5), label)
        recordScreenshot("composer \(label)")
        let window = app.windows.firstMatch.frame
        let leading = plus.frame.minX - plusInset - window.minX
        let fieldEnd = voice.frame.maxX + capsuleInset
        let trailing = window.maxX - fieldEnd
        let phone = UIDevice.current.userInterfaceIdiom == .phone
        if phone {
            XCTAssertEqual(leading, trailing, accuracy: tolerance, "\(label): margins should match (\(leading) vs \(trailing))")
            if window.width < window.height {
                XCTAssertEqual(leading, margin, accuracy: tolerance, "\(label): leading margin")
                XCTAssertEqual(trailing, margin, accuracy: tolerance, "\(label): trailing margin")
            } else {
                XCTAssertGreaterThanOrEqual(leading, margin - tolerance, label)
            }
        } else {
            // iPad phone UI (under 768 pt, so narrower than the 760 pt
            // cap): the same 12 pt on both sides as on the iPhone
            XCTAssertEqual(leading, trailing, accuracy: tolerance, "\(label): centred")
            if window.width <= 760 {
                XCTAssertEqual(leading, margin, accuracy: tolerance, "\(label): leading margin")
            }
        }
    }

    /// The row scrolls edge to edge: its scroll view spans the bar's
    /// container, the first chip lines up with the capsule, and the last chip
    /// ends whole, `margin` from the edge, once scrolled to the end.
    @MainActor
    private func checkChips(in app: XCUIApplication, label: String) {
        let row = app.scrollViews["composer-chips"]
        XCTAssertTrue(row.waitForExistence(timeout: 5), "\(label): quick replies above the field")
        let chips = row.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'composer-chip.'"))
        XCTAssertGreaterThan(chips.count, 1, label)
        let plus = app.buttons["composer-plus"]
        let first = chips.element(boundBy: 0)
        XCTAssertEqual(first.frame.minX, plus.frame.minX - plusInset, accuracy: tolerance, "\(label): first chip on the bar's edge")
        let window = app.windows.firstMatch.frame
        if UIDevice.current.userInterfaceIdiom == .phone, window.width < window.height {
            XCTAssertEqual(row.frame.minX, window.minX, accuracy: tolerance, "\(label): row starts at the screen edge")
            XCTAssertEqual(row.frame.maxX, window.maxX, accuracy: tolerance, "\(label): row ends at the screen edge")
        }
        // When every chip fits, nothing scrolls and this only checks that
        // the last one ends whole inside the margin.
        row.swipeLeft()
        row.swipeLeft()
        Thread.sleep(forTimeInterval: 0.8)
        let last = chips.element(boundBy: chips.count - 1)
        recordScreenshot("chips \(label), scrolled to the end")
        XCTAssertLessThanOrEqual(last.frame.maxX, row.frame.maxX - margin + tolerance, "\(label): last chip whole")
        XCTAssertGreaterThanOrEqual(last.frame.minX, row.frame.minX, "\(label): last chip on screen")
    }

    // MARK: - Launch

    @MainActor
    private func openKeyboard(in app: XCUIApplication) {
        let input = app.descendants(matching: .any).matching(identifier: "message-input").firstMatch
        XCTAssertTrue(input.waitForExistence(timeout: 5))
        input.tap()
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 5), "the keyboard should open")
        Thread.sleep(forTimeInterval: 0.8)
    }

    @MainActor
    private func openChat(extra: [String] = [], chips: Bool = true, row: String = "chat-row.preview-general-channel") -> XCUIApplication {
        continueAfterFailure = true
        XCUIDevice.shared.orientation = .portrait
        let app = XCUIApplication()
        app.terminate()
        app.launchArguments = [
            "-store-preview",
            "-AppleLanguages", french ? "(fr)" : "(en)", "-AppleLocale", french ? "fr_CA" : "en_US",
            "-companion.onboarding.welcomeSeen", "YES",
            "-companion.onboarding.notificationsSeen", "YES",
        ] + (chips ? ["-companion.prefs.quickRepliesShown", "<true/>"] : []) + extra
        app.launch()
        // General: nobody working and no approval waiting, so the quick
        // replies show (a bot row can sit under the approval island)
        let conversation = app.buttons[row]
        let scout = app.buttons["chat-row.preview-scout"]
        if !scout.waitForExistence(timeout: 10) {
            // a prewarmed scene restored without the preview arguments
            app.terminate()
            app.launch()
            XCTAssertTrue(scout.waitForExistence(timeout: 10))
        }
        // With accessibility text the channel can be below the visible
        // rows of the lazy list, even when the preview loaded correctly.
        for _ in 0..<4 {
            if conversation.exists && conversation.isHittable { break }
            app.swipeUp()
        }
        XCTAssertTrue(conversation.waitForExistence(timeout: 10))
        // the first tap may only put away the "needs you" island
        conversation.tap()
        if !app.buttons["composer-plus"].waitForExistence(timeout: 3) { conversation.tap() }
        XCTAssertTrue(app.buttons["composer-plus"].waitForExistence(timeout: 10))
        return app
    }

    @MainActor
    private func recordScreenshot(_ name: String) {
        let attachment = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }
}
