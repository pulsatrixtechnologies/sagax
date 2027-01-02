import XCTest

/// Screen pass of the ordinary layout: a short thread rests at one place
/// (#10908), the end holds through a rotation (#10615), the model sheet of a
/// working bot still closes (#10680) and a bare field stays off the edge
/// (#10213). On the offline demo, by taps only, with a capture of each step.
final class OrdinaryThreadGateUITests: XCTestCase {
    private let skins = [("dark", "black"), ("light", "pulsatrix-light")]
    private var phone: Bool { UIDevice.current.userInterfaceIdiom == .phone }

    @MainActor
    func testShortThreadRestsAtOnePlace() throws {
        try XCTSkipUnless(phone, "The iPad column keeps its own alignment")
        continueAfterFailure = true
        for (name, skin) in skins {
            var rest: CGFloat?
            for run in 1...3 {
                let app = launch(skin, ["-outbound-preview", "-outbound-set", "completed"])
                openOfflineChat("preview-outbound-completed", in: app)
                let message = firstMessage(app)
                XCTAssertTrue(message.waitForExistence(timeout: 30))
                pause(1)
                let first = message.frame.minY
                let moment = "short \(name) \(run)"
                print("GATE \(moment) open=\(first) screen=\(app.frame.height)")
                shot("\(moment) 1 open")
                if let rest { XCTAssertEqual(first, rest, accuracy: 0.5, "\(moment): another place than before") }
                rest = rest ?? first
                pause(4)
                check(message, first, "\(moment) after 4 s")

                let plus = element("composer-plus", app)
                plus.tap()
                pause(1.5)
                shot("\(moment) 2 plus open")
                app.coordinate(withNormalizedOffset: CGVector(dx: 0.9, dy: 0.2)).tap()
                pause(1.5)
                check(message, first, "\(moment) after the + menu")

                let model = element("composer-model", app)
                XCTAssertTrue(model.exists, "\(moment): the model button")
                if model.exists {
                    model.tap()
                    let done = app.buttons["model-menu-done"]
                    XCTAssertTrue(done.waitForExistence(timeout: 10), "\(moment): the model sheet")
                    if done.exists { done.tap() }
                    XCTAssertTrue(done.waitForNonExistence(timeout: 10))
                    pause(1.5)
                    check(message, first, "\(moment) after the model sheet")
                }
                shot("\(moment) 3 end")

                // pull down past the top, then let go
                let from = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.4))
                from.press(forDuration: 0.05, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.65)))
                pause(2.5)
                check(message, first, "\(moment) after a pull")
                shot("\(moment) 4 after pull")
            }
        }
    }

    @MainActor
    func testTheEndHoldsThroughARotation() throws {
        continueAfterFailure = true
        for (name, skin) in skins {
            let app = launch(skin, ["-rich-transcript-preview", "40"])
            openOfflineChat("preview-scout", in: app)
            let last = app.descendants(matching: .any)["message-rich-preview-thread-scout-39"].firstMatch
            XCTAssertTrue(last.waitForExistence(timeout: 40), "the newest message")
            pause(3)
            atEnd(last, app, "rotation \(name) 0 portrait")
            for turn in 1...3 {
                XCUIDevice.shared.orientation = .landscapeLeft
                pause(5)
                XCTAssertGreaterThan(app.frame.width, app.frame.height, "the simulator turned")
                atEnd(last, app, "rotation \(name) \(turn) landscape")
                XCUIDevice.shared.orientation = .portrait
                pause(5)
                atEnd(last, app, "rotation \(name) \(turn) portrait")
            }
        }
    }

    @MainActor
    func testTheModelSheetOfAWorkingBotCloses() throws {
        try XCTSkipUnless(phone, "The sheet of the conversation is the iPhone's")
        continueAfterFailure = true
        for (name, skin) in skins {
            let app = launch(skin, ["-chat-presentation-preview", "-model-menu-preview", "-model-menu-open"])
            openOfflineChat("preview-pepper", in: app)
            let done = app.buttons["model-menu-done"]
            XCTAssertTrue(done.waitForExistence(timeout: 20), "the model sheet")
            pause(1.5)
            shot("model sheet \(name) 1 bot working")
            let auto = app.buttons["model-mode.auto"]
            print("GATE model sheet \(name) done=\(done.isEnabled) auto.exists=\(auto.exists) auto.enabled=\(auto.exists && auto.isEnabled)")
            XCTAssertTrue(done.isEnabled, "Done stays usable")
            if auto.exists { XCTAssertFalse(auto.isEnabled, "the choices stay locked") }
            done.tap()
            XCTAssertTrue(done.waitForNonExistence(timeout: 10), "Done closes the sheet")
            pause(1)
            shot("model sheet \(name) 2 closed")
        }
    }

    @MainActor
    func testABareFieldStaysOffTheEdge() throws {
        try XCTSkipUnless(phone, "The capsule is the iPhone's")
        continueAfterFailure = true
        let layout = #"{"version":1,"zones":{"composerBar":{"order":["plus","model","usage","voice"],"left":0}}}"#
        let data = try JSONEncoder().encode(["sagax.uiLayout.v1": layout])
        let stored = String(decoding: data, as: UTF8.self)
        for (name, skin) in skins {
            for (kind, extra) in [("plus first", [String]()), ("bare", ["-companion.sidebarPrefs.preview-current", stored])] {
                let app = launch(skin, extra)
                openOfflineChat("preview-scout", in: app)
                pause(2)
                let field = element("message-input", app), plus = element("composer-plus", app)
                print("GATE field \(name) \(kind) x=\(field.frame.minX) plus=\(plus.frame.minX)")
                if kind == "bare" {
                    XCTAssertGreaterThan(plus.frame.minX, field.frame.minX, "the + stands after the field")
                    XCTAssertGreaterThanOrEqual(field.frame.minX, 12 + 16 - 1, "the words stay off the rounded edge")
                }
                shot("field \(name) \(kind) 1 empty")
                field.tap()
                field.typeText("Words in the field")
                pause(1)
                shot("field \(name) \(kind) 2 typed")
            }
        }
    }

    // MARK: -

    @MainActor
    private func check(_ message: XCUIElement, _ rest: CGFloat, _ moment: String) {
        let now = message.frame.minY
        print("GATE \(moment) y=\(now)")
        if abs(now - rest) > 0.5 { shot("MOVED \(moment)") }
        XCTAssertEqual(now, rest, accuracy: 0.5, "\(moment): the thread moved")
    }

    @MainActor
    private func atEnd(_ last: XCUIElement, _ app: XCUIApplication, _ moment: String) {
        shot(moment)
        let input = element("message-input", app)
        guard last.exists, input.exists else { return XCTFail("\(moment): the newest message is not drawn") }
        print("GATE \(moment) last=\(last.frame) input=\(input.frame)")
        XCTAssertLessThanOrEqual(last.frame.maxY, input.frame.minY + 1, "\(moment): the end is under the message bar")
        XCTAssertGreaterThan(last.frame.maxY, input.frame.minY - 160, "\(moment): the end is far above the message bar")
    }

    @MainActor
    private func launch(_ skin: String, _ arguments: [String]) -> XCUIApplication {
        XCUIDevice.shared.orientation = .portrait
        let app = XCUIApplication()
        app.terminate()
        app.launchArguments = [
            "-store-preview", "-AppleLanguages", "(en)", "-AppleLocale", "en_US",
            "-companion.onboarding.welcomeSeen", "YES", "-companion.onboarding.notificationsSeen", "YES",
            "-paritySkin", skin,
        ] + arguments
        app.launch()
        return app
    }

    @MainActor
    private func firstMessage(_ app: XCUIApplication) -> XCUIElement {
        app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH 'message-' AND identifier != 'message-input'")).firstMatch
    }

    @MainActor
    private func element(_ identifier: String, _ app: XCUIApplication) -> XCUIElement {
        app.descendants(matching: .any).matching(identifier: identifier).firstMatch
    }

    @MainActor
    private func shot(_ name: String) {
        let attachment = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    @MainActor
    private func pause(_ seconds: TimeInterval) { RunLoop.current.run(until: Date().addingTimeInterval(seconds)) }
}
