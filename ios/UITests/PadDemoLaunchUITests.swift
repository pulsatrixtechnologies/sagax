import XCTest

/// Run on a full-screen iPad with at least 768 points in portrait.
/// The sidebar can render even when layout never finishes in the chat.
final class PadDemoLaunchUITests: XCTestCase {
    @MainActor
    func testDefaultConversationAcrossTenLaunchesAndRotations() throws {
        try XCTSkipUnless(UIDevice.current.userInterfaceIdiom == .pad)
        continueAfterFailure = false
        let device = XCUIDevice.shared
        let original = device.orientation
        let app = XCUIApplication()
        app.launchArguments = ["-demo", "-demo-skip-terms"]
        defer {
            app.terminate()
            if original.isPortrait || original.isLandscape { device.orientation = original }
        }

        for attempt in 1...10 {
            device.orientation = .landscapeLeft
            app.launch()
            XCTAssertTrue(app.buttons["desktop-sidebar-account"].waitForExistence(timeout: 30),
                          "Launch \(attempt) did not reach the iPad shell")
            checkConversation(app, landscape: true, attempt: attempt)
            device.orientation = .portrait
            checkConversation(app, landscape: false, attempt: attempt)
            app.terminate()
        }
    }

    @MainActor
    private func checkConversation(_ app: XCUIApplication, landscape: Bool, attempt: Int) {
        let phase = "Launch \(attempt) " + (landscape ? "landscape" : "portrait")
        // A device orientation change can leave a window at its old size.
        let window = app.windows.firstMatch
        let shape = NSPredicate { object, _ in
            guard let frame = (object as? XCUIElement)?.frame else { return false }
            return landscape ? frame.width > frame.height : frame.height > frame.width
        }
        let resized = XCTNSPredicateExpectation(predicate: shape, object: window)
        XCTAssertEqual(XCTWaiter.wait(for: [resized], timeout: 10), .completed, phase)
        let reply = app.descendants(matching: .any)["message-atlas-4"].firstMatch
        XCTAssertTrue(reply.waitForExistence(timeout: 15), phase)
        XCTAssertTrue(window.frame.intersects(reply.frame) && !reply.frame.isEmpty, phase)
        let capture = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        capture.name = phase
        capture.lifetime = .keepAlways
        add(capture)
    }
}
