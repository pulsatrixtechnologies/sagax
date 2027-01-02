import XCTest

final class RepairScreensUITests: XCTestCase {
    @MainActor
    private func play(_ screen: String, earlier: Int? = nil, check: (XCUIApplication, String) -> Void) {
        continueAfterFailure = false
        let device = UIDevice.current.userInterfaceIdiom == .pad ? "ipad" : "iphone"
        for (skin, mode) in [("daylight", "light"), ("black", "dark")] {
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
            } else if screen == "call" || screen == "paste" {
                app.launchArguments += ["-reset-pairings", "-demo", "-demo-skip-terms"]
            } else {
                app.launchArguments += ["-store-preview", "-repair-preview", screen]
            }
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

    @MainActor
    private func waitForSelection(_ words: String, in app: XCUIApplication) {
        // Copy observes the actual selection without changing the draft or undo history.
        UIPasteboard.general.string = ""
        app.typeKey("c", modifierFlags: .command)
        let copied = XCTNSPredicateExpectation(predicate: NSPredicate(format: "string == %@", words),
                                               object: UIPasteboard.general)
        XCTAssertEqual(XCTWaiter.wait(for: [copied], timeout: 10), .completed)
    }

    @MainActor
    func testPasteLinkAndUndo() {
        play("paste") { app, name in
            openOfflineChat("demo-scout", in: app)
            let field = app.descendants(matching: .any)["message-input"].firstMatch
            field.tap()
            let words = "voir la page"
            field.typeText(words)
            let typed = XCTNSPredicateExpectation(predicate: NSPredicate(format: "value == %@", words), object: field)
            XCTAssertEqual(XCTWaiter.wait(for: [typed], timeout: 10), .completed)
            app.typeKey("a", modifierFlags: .command)
            let address = "https://example.org/guide"
            waitForSelection(words, in: app)
            UIPasteboard.general.string = address
            app.typeKey("v", modifierFlags: .command)
            let allow = XCUIApplication(bundleIdentifier: "com.apple.springboard").buttons.matching(
                NSPredicate(format: "label IN %@", ["Allow Paste", "Autoriser le collage"])
            ).firstMatch
            if allow.waitForExistence(timeout: 5) { allow.tap() }
            func expectDraft(_ text: String) {
                let match = XCTNSPredicateExpectation(predicate: NSPredicate(format: "value == %@", text), object: field)
                XCTAssertEqual(XCTWaiter.wait(for: [match], timeout: 20), .completed)
            }
            expectDraft("[\(words)](\(address))")
            capture(name + "-linked")
            app.typeKey("z", modifierFlags: .command)
            expectDraft(words)
            capture(name + "-undo")
            app.typeKey("a", modifierFlags: .command)
            field.typeText(XCUIKeyboardKey.delete.rawValue)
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
    func testOneDateAtTheLiveBoundary() {
        for count in 0...2 {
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
                        if load.exists && load.isHittable { break }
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
}
