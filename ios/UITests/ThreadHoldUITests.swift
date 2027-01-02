import XCTest

/// A conversation holds its place: it opens first after a launch with an
/// approval card in it (#10908), its end and the reader's place come back
/// after a rotation (#10615), and the app answers after each turn. On the
/// offline demo, by taps only.
final class ThreadHoldUITests: XCTestCase {
    @MainActor
    func testTheFirstConversationWithAnApprovalCardOpensAfterEachLaunch() throws {
        continueAfterFailure = true
        for run in 1...6 {
            let app = launch([])
            let began = Date()
            openOfflineChat("preview-scout", in: app)
            print("HOLD open \(run) \(Int(Date().timeIntervalSince(began))) s rows=\(rows(app).count)")
            XCTAssertFalse(rows(app).isEmpty, "launch \(run): no message is drawn")
            shot("open \(run)")
        }
    }

    /// Trial only: the gate's own first opening, once, on a simulator just made.
    @MainActor
    func testTheFirstConversationOpensOnce() throws {
        let app = launch([])
        let began = Date()
        openOfflineChat("preview-scout", in: app)
        let took = Int(Date().timeIntervalSince(began))
        print("HOLD cold open \(took) s rows=\(rows(app).count)")
        XCTAssertFalse(rows(app).isEmpty, "no message is drawn")
        shot("cold open")
    }

    @MainActor
    func testTheEndComesBackAfterTwoRotations() throws {
        continueAfterFailure = true
        for (kind, flag) in [("cards", "-rich-transcript-preview"), ("plain", "-long-transcript-preview")] {
            let app = launch([flag, "40"])
            openOfflineChat("preview-scout", in: app)
            pause(4)
            guard let end = rows(app).max(by: { $0.frame.maxY < $1.frame.maxY }) else { XCTFail("\(kind): no message is drawn"); continue }
            let rest = gap(end.id, app, "\(kind) 0 portrait")
            for turn in 1...2 {
                rotate(.landscapeLeft, app)
                let wide = gap(end.id, app, "\(kind) \(turn) landscape")
                XCTAssertGreaterThanOrEqual(wide ?? -1, 0, "\(kind) \(turn): the end is under the message bar")
                answersATap(app, "\(kind) \(turn) landscape")
                rotate(.portrait, app)
                let now = gap(end.id, app, "\(kind) \(turn) portrait")
                if let rest, let now { XCTAssertEqual(now, rest, accuracy: 2, "\(kind) \(turn): the end is not where it stood") }
                answersATap(app, "\(kind) \(turn) portrait")
            }
        }
    }

    @MainActor
    func testTheReaderKeepsTheirPlaceAfterTwoRotations() throws {
        continueAfterFailure = true
        for (kind, flag) in [("cards", "-rich-transcript-preview"), ("plain", "-long-transcript-preview")] {
            let app = launch([flag, "40"])
            openOfflineChat("preview-scout", in: app)
            pause(4)
            for _ in 0..<2 {
                app.coordinate(withNormalizedOffset: CGVector(dx: 0.6, dy: 0.35))
                    .press(forDuration: 0.05, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.6, dy: 0.75)))
                pause(2)
            }
            // the newest row whose foot stands over the message bar
            guard let bar = frame("message-input", app)?.minY,
                  let read = rows(app).filter({ $0.frame.maxY < bar - 30 }).max(by: { $0.frame.maxY < $1.frame.maxY })
            else { XCTFail("\(kind): no message is drawn"); continue }
            let rest = gap(read.id, app, "reading \(kind) 0 portrait")
            for turn in 1...2 {
                rotate(.landscapeLeft, app)
                _ = gap(read.id, app, "reading \(kind) \(turn) landscape")
                answersATap(app, "reading \(kind) \(turn) landscape")
                rotate(.portrait, app)
                let now = gap(read.id, app, "reading \(kind) \(turn) portrait")
                if let rest, let now { XCTAssertEqual(now, rest, accuracy: 2, "\(kind) \(turn): the reader lost their place") }
                answersATap(app, "reading \(kind) \(turn) portrait")
            }
        }
    }

    // MARK: -

    private struct Row { let id: String; let frame: CGRect }

    /// The messages drawn, read in one snapshot.
    @MainActor
    private func rows(_ app: XCUIApplication) -> [Row] {
        found(app) { $0.hasPrefix("message-") && $0 != "message-input" && !$0.hasSuffix("-scroll") }
    }

    @MainActor
    private func frame(_ id: String, _ app: XCUIApplication) -> CGRect? { found(app) { $0 == id }.first?.frame }

    @MainActor
    private func found(_ app: XCUIApplication, _ match: (String) -> Bool) -> [Row] {
        guard let root = try? app.snapshot() else { return [] }
        var out: [Row] = [], waiting: [any XCUIElementSnapshot] = [root]
        while let next = waiting.popLast() {
            if match(next.identifier) { out.append(Row(id: next.identifier, frame: next.frame)) }
            waiting += next.children
        }
        return out
    }

    /// From the foot of a row to the top of the message field.
    @MainActor
    private func gap(_ id: String, _ app: XCUIApplication, _ moment: String) -> CGFloat? {
        shot(moment)
        let seen = found(app) { $0 == id || $0 == "message-input" }
        guard let row = seen.first(where: { $0.id == id }), let bar = seen.first(where: { $0.id == "message-input" }) else {
            print("HOLD \(moment) not drawn \(id)")
            XCTFail("\(moment): the message is not drawn")
            return nil
        }
        print("HOLD \(moment) gap=\(bar.frame.minY - row.frame.maxY) row=\(row.frame) \(id)")
        return bar.frame.minY - row.frame.maxY
    }

    @MainActor
    private func rotate(_ to: UIDeviceOrientation, _ app: XCUIApplication) {
        XCUIDevice.shared.orientation = to
        pause(5)
        XCTAssertEqual(app.frame.width > app.frame.height, to.isLandscape, "the simulator turned")
    }

    /// The + menu opens, then a tap beside it puts it away.
    @MainActor
    private func answersATap(_ app: XCUIApplication, _ moment: String) {
        // the iPhone's message bar, then the iPad's
        let plus = app.descendants(matching: .any).matching(
            NSPredicate(format: "identifier IN %@", ["composer-plus", "desktop-composer-plus"])
        ).firstMatch
        guard plus.waitForExistence(timeout: 20) else { XCTFail("\(moment): no + button"); return }
        let before = app.buttons.count
        plus.tap()
        pause(1.5)
        let after = app.buttons.count
        print("HOLD \(moment) tap buttons \(before) -> \(after)")
        XCTAssertNotEqual(before, after, "\(moment): the + menu did not open")
        app.coordinate(withNormalizedOffset: CGVector(dx: 0.95, dy: 0.3)).tap()
        pause(1.5)
    }

    @MainActor
    private func launch(_ arguments: [String]) -> XCUIApplication {
        XCUIDevice.shared.orientation = .portrait
        let app = XCUIApplication()
        app.terminate()
        app.launchArguments = [
            "-store-preview", "-AppleLanguages", "(en)", "-AppleLocale", "en_US",
            "-companion.onboarding.welcomeSeen", "YES", "-companion.onboarding.notificationsSeen", "YES",
            "-paritySkin", "black",
        ] + arguments
        app.launch()
        return app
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
