import XCTest

final class RepairScreensUITests: XCTestCase {
    @MainActor
    private func play(_ screen: String, earlier: Int? = nil, check: (XCUIApplication, String) -> Void) {
        continueAfterFailure = false
        let device = UIDevice.current.userInterfaceIdiom == .pad ? "ipad" : "iphone"
        for (skin, mode) in [("daylight", "light"), ("black", "dark")] {
            // typing and pasting take minutes on a slow simulator, and no colour changes them
            if mode == "dark" && screen.hasPrefix("paste") { continue }
            let app = XCUIApplication()
            app.terminate()
            app.launchArguments = [
                "-AppleLanguages", "(fr-CA)", "-AppleLocale", "fr_CA", "-paritySkin", skin,
                "-companion.onboarding.welcomeSeen", "YES",
                "-companion.onboarding.notificationsSeen", "YES",
            ]
            if let earlier {
                app.launchArguments += ["-store-preview", "-threads-preview", "-threads-hidden",
                                        "-previewEarlierTopics", String(earlier)]
            } else if screen == "call" || screen.hasPrefix("paste") || screen.hasPrefix("bar-") {
                app.launchArguments += ["-reset-pairings", "-demo", "-demo-skip-terms"]
            } else {
                app.launchArguments += ["-store-preview", "-repair-preview", screen]
            }
            if screen.hasPrefix("bar-") { app.launchArguments += ["-demo-meter-layout", screen] }
            app.launch()
            defer { app.terminate() }
            check(app, "\(device)-fr-\(mode)-\(screen)")
        }
    }

    @MainActor
    private func capture(_ name: String) {
        let shot = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        shot.name = name
        shot.lifetime = .keepAlways
        add(shot)
    }

    @MainActor
    func testCallSurvivesMissingInput() {
        play("call") { app, name in
            openDemoCall(app)
            capture(name)
        }
    }

    @MainActor
    func testPendingDeletionNotice() {
        play("deletion") { app, name in
            let alert = app.alerts.firstMatch
            XCTAssertTrue(alert.staticTexts["Compte supprimé"].waitForExistence(timeout: 30))
            XCTAssertTrue(alert.staticTexts.matching(NSPredicate(
                format: "label CONTAINS %@", "se terminera automatiquement dans quelques minutes"
            )).firstMatch.exists)
            capture(name)
            alert.buttons["OK"].tap()
            XCTAssertTrue(alert.waitForNonExistence(timeout: 15))
        }
    }

    @MainActor
    func testSearchKeepsTypedMarks() {
        play("search") { app, name in
            XCTAssertTrue(app.staticTexts["2*3*4 et __init__"].waitForExistence(timeout: 30))
            capture(name)
        }
    }

    @MainActor
    func testDictationFillerChoice() {
        play("dictation") { app, name in
            XCTAssertTrue(app.staticTexts["Euh, bonjour le monde."].waitForExistence(timeout: 30))
            XCTAssertTrue(app.staticTexts["Bonjour le monde."].exists)
            capture(name)
        }
    }

    /// Puts the cursor in a word with a finger, then chooses Select and Paste in the menu, as a
    /// person does. The simulated hardware keyboard drops its shortcuts on a slow simulator and
    /// hides the one on screen. The clipboard is written, never read: reading what the app put
    /// there asks a permission, and holds this process until somebody answers.
    @MainActor
    private func paste(_ address: String, in app: XCUIApplication, over touch: () -> Void) {
        UIPasteboard.general.string = address
        func choice(_ labels: [String]) -> XCUIElement {
            app.descendants(matching: .any).matching(NSPredicate(format: "label IN %@", labels)).firstMatch
        }
        for _ in 0..<5 {
            touch()
            guard choice(["Sélectionner", "Select"]).waitForExistence(timeout: 10) else { continue }
            choice(["Sélectionner", "Select"]).tap()
            // with a word selected the menu offers Cut: only then does Paste replace it
            guard choice(["Couper", "Cut"]).waitForExistence(timeout: 15) else { continue }
            choice(["Coller", "Paste"]).tap()
            return
        }
        XCTFail("no word selected, or no Paste in its menu")
    }

    @MainActor
    func testPasteLinkAndUndo() {
        pasteAndUndo(existing: false)
    }

    @MainActor
    func testPasteOverExistingLinkAndUndo() {
        pasteAndUndo(existing: true)
    }

    @MainActor
    private func pasteAndUndo(existing: Bool) {
        play(existing ? "paste-existing" : "paste") { app, name in
            openOfflineChat("demo-scout", in: app)
            let field = app.descendants(matching: .any)["message-input"].firstMatch
            // a slow simulator still shows the conversation before this one
            let arrived = XCTNSPredicateExpectation(predicate: NSPredicate(format: "label CONTAINS %@", "Scout"), object: field)
            XCTAssertEqual(XCTWaiter.wait(for: [arrived], timeout: 60), .completed, "the conversation did not open")
            field.tap()
            let words = existing ? "docs" : "page"
            let original = existing ? "[docs](https://a.example)" : "voir la page"
            field.typeText(original)
            let typed = XCTNSPredicateExpectation(predicate: NSPredicate(format: "value == %@", original), object: field)
            XCTAssertEqual(XCTWaiter.wait(for: [typed], timeout: 60), .completed)
            let address = "https://example.org/guide"
            paste(address, in: app) {
                // the label right after its bracket, or the word at the end
                field.coordinate(withNormalizedOffset: CGVector(dx: 0, dy: 0.5))
                    .withOffset(CGVector(dx: existing ? 20 : 78, dy: 0)).tap()
            }
            let allow = XCUIApplication(bundleIdentifier: "com.apple.springboard").buttons.matching(
                NSPredicate(format: "label IN %@", ["Allow Paste", "Autoriser le collage"])
            ).firstMatch
            if allow.waitForExistence(timeout: 5) { allow.tap() }
            func expectDraft(_ text: String) {
                let match = XCTNSPredicateExpectation(predicate: NSPredicate(format: "value == %@", text), object: field)
                XCTAssertEqual(XCTWaiter.wait(for: [match], timeout: 60), .completed)
            }
            expectDraft((existing ? "" : "voir la ") + "[\(words)](\(address))")
            capture(name + "-linked")
            // the key above the iPad's keyboard, which is Cut while something is selected; on
            // iPhone, the two taps of three fingers
            let undo = app.buttons.matching(NSPredicate(
                format: "identifier == 'assistantUndo' AND (label ==[c] 'Annuler' OR label ==[c] 'Undo')")).firstMatch
            if UIDevice.current.userInterfaceIdiom == .pad {
                XCTAssertTrue(undo.waitForExistence(timeout: 30), "no Undo above the keyboard after the paste")
            }
            let linked = (existing ? "" : "voir la ") + "[\(words)](\(address))"
            for _ in 0..<4 where field.value as? String != original {
                if undo.exists { undo.tap() } else { field.tap(withNumberOfTaps: 2, numberOfTouches: 3) }
                _ = XCTWaiter.wait(for: [XCTNSPredicateExpectation(
                    predicate: NSPredicate(format: "value == %@", original), object: field)], timeout: 15)
                // a touch can be lost, but one Undo takes the whole paste back
                XCTAssertTrue([linked, original].contains(field.value as? String ?? ""), "one Undo left something in between")
            }
            expectDraft(original)
            capture(name + "-undo")
            field.tap(withNumberOfTaps: 3, numberOfTouches: 1)
            field.typeText(XCUIKeyboardKey.delete.rawValue)
        }
    }

    @MainActor
    func testConversationMetersOnEachSideAndHidden() {
        for state in ["bar-plan", "bar-context", "bar-hidden"] {
            play(state) { app, name in
                openOfflineChat("demo-scout", in: app)
                let elements = app.descendants(matching: .any)
                let field = elements["message-input"].firstMatch
                let plan = elements["desktop-composer.usage"].firstMatch
                let context = elements["composer-context"].firstMatch
                if state == "bar-hidden" {
                    // First wait for both sides of the real bar to finish appearing.
                    XCTAssertTrue(field.isHittable)
                    XCTAssertFalse(plan.waitForExistence(timeout: 2))
                    XCTAssertFalse(context.exists)
                } else {
                    XCTAssertTrue(plan.waitForExistence(timeout: 10))
                    XCTAssertTrue(context.waitForExistence(timeout: 10))
                    let left = state == "bar-plan" ? plan : context
                    let right = state == "bar-plan" ? context : plan
                    XCTAssertLessThanOrEqual(left.frame.maxX, field.frame.minX)
                    XCTAssertGreaterThanOrEqual(right.frame.minX, field.frame.maxX)
                }
                capture(name)
            }
        }
    }

    @MainActor
    func testMetersOnBothSides() {
        play("meters") { app, name in
            let elements = app.descendants(matching: .any)
            let field = elements["meter-field"].firstMatch
            let plan = elements["meter-usage"].firstMatch
            let context = elements["meter-context"].firstMatch
            XCTAssertTrue(field.waitForExistence(timeout: 30))
            @MainActor func sides(_ left: XCUIElement, _ right: XCUIElement, _ state: String) {
                XCTAssertTrue(left.waitForExistence(timeout: 10))
                XCTAssertTrue(right.waitForExistence(timeout: 10))
                XCTAssertLessThan(left.frame.maxX, field.frame.minX)
                XCTAssertGreaterThan(right.frame.minX, field.frame.maxX)
                capture(name + "-" + state)
            }
            sides(plan, context, "initial")
            app.buttons["meter-swap"].tap()
            sides(context, plan, "swapped")
            app.buttons["meter-toggle"].tap()
            XCTAssertTrue(plan.waitForNonExistence(timeout: 10))
            XCTAssertTrue(context.waitForNonExistence(timeout: 10))
            capture(name + "-hidden")
            app.buttons["meter-toggle"].tap()
            sides(context, plan, "restored")
        }
    }

    @MainActor
    func testOneDateWithNoEarlierTopic() { oneDateAtTheLiveBoundary(0) }

    @MainActor
    func testOneDateWithOneEarlierTopic() { oneDateAtTheLiveBoundary(1) }

    @MainActor
    func testOneDateWithTwoEarlierTopics() { oneDateAtTheLiveBoundary(2) }

    /// One test for each count: six openings in one ran past a slow simulator's allowance.
    @MainActor
    private func oneDateAtTheLiveBoundary(_ count: Int) {
        play("topics", earlier: count) { app, name in
            openOfflineChat("preview-pepper", in: app)
            defer { XCUIDevice.shared.orientation = .portrait }
            XCUIDevice.shared.orientation = .landscapeLeft
            let wide = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
                let frame = app.windows.firstMatch.frame
                return frame.width > frame.height
            }, object: nil)
            XCTAssertEqual(XCTWaiter.wait(for: [wide], timeout: 20), .completed)
            let all = app.descendants(matching: .any)
            let load = app.buttons["chat.earlierTopic.load"].firstMatch
            if count == 2 {
                for _ in 0..<5 {
                    // asking whether a row outside the window can be touched is an error;
                    // inside it, the row must come out from under the header
                    if load.exists && app.windows.firstMatch.frame.contains(load.frame) && load.isHittable { break }
                    app.swipeDown()
                }
                XCTAssertTrue(load.waitForExistence(timeout: 20))
                load.tap()
                XCTAssertTrue(load.waitForNonExistence(timeout: 20))
            }
            let expected = count == 0 ? "chat.liveDate.0" : "chat.topicDivider"
            let line = all[expected].firstMatch
            // Come back down from the older messages after loading the second topic.
            if count < 2 && !line.waitForExistence(timeout: 10) { app.swipeDown() }
            for _ in 0..<5 {
                if line.exists && line.frame.intersects(app.windows.firstMatch.frame) { break }
                app.swipeUp()
            }
            XCTAssertTrue(line.waitForExistence(timeout: 20))
            XCTAssertTrue(line.frame.intersects(app.windows.firstMatch.frame))
            XCTAssertEqual(all.matching(NSPredicate(format: "identifier IN %@",
                                                   ["chat.topicDivider", "chat.liveDate.0"])).count, 1)
            capture(name + "-\(count)")
        }
    }
}
