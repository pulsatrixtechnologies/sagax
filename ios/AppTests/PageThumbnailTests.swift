import WebKit
import XCTest
@testable import Sagax

@MainActor
final class PageThumbnailTests: XCTestCase {
    func testCardRevealsTheDocumentBeforeAllResourcesFinish() {
        let view = WKWebView()
        view.alpha = 0
        var started = false
        let coordinator = PageWebView(source: .html("<p>Plan</p>", place: 0), apiBase: nil, interactive: false,
                                      onPreviewStart: { started = true }).makeCoordinator()
        let delegate: WKNavigationDelegate = coordinator
        delegate.webView?(view, didCommit: nil)
        XCTAssertTrue(started)
        XCTAssertEqual(view.alpha, 1)
    }

    func testFailureUsesTheFallbackButReplacingTheLoadDoesNot() {
        var failed = false
        let view = WKWebView()
        let coordinator = PageWebView(source: .html("", place: 0), apiBase: nil,
                                      onPreviewFailure: { failed = true }).makeCoordinator()
        coordinator.webView(view, didFailProvisionalNavigation: nil, withError: URLError(.cancelled))
        XCTAssertFalse(failed)
        coordinator.webView(view, didFailProvisionalNavigation: nil, withError: URLError(.timedOut))
        XCTAssertTrue(failed)
    }
}
