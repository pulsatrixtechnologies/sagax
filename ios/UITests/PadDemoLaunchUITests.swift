import XCTest
import UIKit

/// Run on a full-screen iPad with at least 768 points in portrait.
/// The sidebar can render even when layout never finishes in the chat.
final class PadDemoLaunchUITests: XCTestCase {
    @MainActor
    func testDefaultConversationAcrossTenLaunchesAndRotations() throws {
        #if !targetEnvironment(simulator)
        throw XCTSkip("The idle probe uses the simulator's shared temporary directory")
        #else
        try XCTSkipUnless(UIDevice.current.userInterfaceIdiom == .pad)
        continueAfterFailure = false
        let device = XCUIDevice.shared
        let original = device.orientation
        let app = XCUIApplication()
        let run = UUID().uuidString
        let report = URL(fileURLWithPath: "/tmp/sagax-idle-\(run)")
        // The reported hang opens Scout and its approval card. The public
        // demo opens Atlas and exercises a different set of rows.
        app.launchArguments = [
            "-store-preview", "-AppleLanguages", "(fr-CA)", "-AppleLocale", "fr_CA",
            "-companion.onboarding.welcomeSeen", "YES",
            "-companion.onboarding.notificationsSeen", "YES",
            "-main-idle-probe", run,
        ]
        defer {
            app.terminate()
            try? FileManager.default.removeItem(at: report)
            if original.isPortrait || original.isLandscape { device.orientation = original }
        }

        for attempt in 1...10 {
            device.orientation = .portrait
            app.launch()
            XCTAssertTrue(app.buttons["desktop-sidebar-account"].waitForExistence(timeout: 30),
                          "Launch \(attempt) did not reach the iPad shell")
            checkConversation(app, report: report, landscape: false, attempt: attempt)
            device.orientation = .landscapeLeft
            checkConversation(app, report: report, landscape: true, attempt: attempt)
            app.terminate()
        }
        #endif
    }

    @MainActor
    private func checkConversation(_ app: XCUIApplication, report: URL, landscape: Bool, attempt: Int) {
        let phase = "Launch \(attempt) " + (landscape ? "landscape" : "portrait")
        // A device orientation change can leave a window at its old size.
        let window = app.windows.firstMatch
        let shape = NSPredicate { object, _ in
            guard let frame = (object as? XCUIElement)?.frame else { return false }
            return landscape ? frame.width > frame.height : frame.height > frame.width
        }
        let resized = XCTNSPredicateExpectation(predicate: shape, object: window)
        XCTAssertEqual(XCTWaiter.wait(for: [resized], timeout: 10), .completed, phase)
        let reply = app.descendants(matching: .any)["message-scout-reply"].firstMatch
        XCTAssertTrue(reply.waitForExistence(timeout: 15), phase)
        XCTAssertTrue(window.frame.intersects(reply.frame) && !reply.frame.isEmpty, phase)
        // Only accept a complete observation window after this reply appeared.
        let visibleAt = ProcessInfo.processInfo.systemUptime
        let idle = NSPredicate { _, _ in
            guard let text = try? String(contentsOf: report, encoding: .utf8),
                  let start = Double(text) else { return false }
            return start >= visibleAt
        }
        let settled = XCTNSPredicateExpectation(predicate: idle, object: nil)
        XCTAssertEqual(XCTWaiter.wait(for: [settled], timeout: 10), .completed,
                       "\(phase) main run loop did not settle")
        // The bar belongs at the top of the conversation: it once floated in its middle.
        let more = app.descendants(matching: .any)["desktop-chat-more"].firstMatch
        XCTAssertTrue(more.waitForExistence(timeout: 5), phase)
        XCTAssertLessThan(more.frame.maxY, window.frame.minY + 140, phase)
        let capture = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        capture.name = phase
        capture.lifetime = .keepAlways
        add(capture)
    }
}
