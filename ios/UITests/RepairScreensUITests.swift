import XCTest

final class RepairScreensUITests: XCTestCase {
    @MainActor
    private func play(_ screen: String, check: (XCUIApplication, String) -> Void) {
        continueAfterFailure = false
        let device = UIDevice.current.userInterfaceIdiom == .pad ? "ipad" : "iphone"
        for (skin, mode) in [("daylight", "light"), ("black", "dark")] {
            let app = XCUIApplication()
            app.launchArguments = [
                "-AppleLanguages", "(fr-CA)", "-AppleLocale", "fr_CA", "-paritySkin", skin,
                "-companion.onboarding.welcomeSeen", "YES",
                "-companion.onboarding.notificationsSeen", "YES",
            ] + (["call", "paste"].contains(screen) ? ["-demo", "-demo-skip-terms"] : ["-store-preview", "-repair-preview", screen])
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
        monitorMicrophone()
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
    func testPasteLinkAndUndo() {
        play("paste") { app, name in
            openOfflineChat("demo-scout", in: app)
            let field = app.descendants(matching: .any)["message-input"].firstMatch
            field.tap()
            let words = "voir la page"
            field.typeText(words)
            app.typeKey("a", modifierFlags: .command)
            let address = "https://example.org/guide"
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
}
