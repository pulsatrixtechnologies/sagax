import WebKit
import XCTest
@testable import Sagax

@MainActor
final class PageThumbnailTests: XCTestCase {
    func testCardRevealsTheDocumentBeforeAllResourcesFinish() {
        let view = WKWebView()
        view.alpha = 0
        let coordinator = PageWebView(source: .html("<p>Plan</p>", place: 0), apiBase: nil, interactive: false).makeCoordinator()
        let delegate: WKNavigationDelegate = coordinator
        delegate.webView?(view, didCommit: nil)
        XCTAssertEqual(view.alpha, 1)
    }
}
