import XCTest
@testable import CompanionCore

final class PagePreviewTests: XCTestCase {
    func testSeparateOriginFrameKeepsTheExactPreviewPath() throws {
        let wrapper = try XCTUnwrap(URL(string: "https://app.example.com/pages/preview/page_id_1/2?bare=1"))
        func allows(_ raw: String) throws -> Bool {
            PagePreview.allowsFrame(try XCTUnwrap(URL(string: raw)), of: wrapper)
        }
        XCTAssertTrue(try allows("https://pages.example.net/pages/preview-frame/page_id_1/2?t=fixture"))
        XCTAssertFalse(try allows("https://pages.example.net/pages/preview-frame/page_id_1/3?t=fixture"))
        XCTAssertFalse(try allows("https://pages.example.net/pages/preview-frame/page_id_2/2?t=fixture"))
        XCTAssertFalse(try allows("https://pages.example.net/pages/view/page_id_1/2"))
        XCTAssertFalse(try allows("file:///pages/preview-frame/page_id_1/2"))
    }

    func testAFrameAlreadyOnAHostNeverNavigatesOffIt() throws {
        let wrapper = try XCTUnwrap(URL(string: "https://app.example.com/pages/preview/page_id_1/2?bare=1"))
        func allows(_ raw: String, from host: String?) throws -> Bool {
            PagePreview.allowsFrame(try XCTUnwrap(URL(string: raw)), of: wrapper, currentHost: host)
        }
        // the first load (no host yet) is the wrapper's CSP's business
        XCTAssertTrue(try allows("https://pages.example.net/pages/preview-frame/page_id_1/2", from: nil))
        // on a host, it stays there: same host and path is fine...
        XCTAssertTrue(try allows("https://pages.example.net/pages/preview-frame/page_id_1/2", from: "pages.example.net"))
        XCTAssertTrue(try allows("https://app.example.com/pages/preview-frame/page_id_1/2", from: "app.example.com"))
        // ...another host, even the same path, is refused (#8510)
        XCTAssertFalse(try allows("https://evil.example/pages/preview-frame/page_id_1/2", from: "pages.example.net"))
        XCTAssertFalse(try allows("https://app.example.com/pages/preview-frame/page_id_1/2", from: "pages.example.net"))
        // a host that only differs in case is the same host
        XCTAssertTrue(try allows("https://pages.example.net/pages/preview-frame/page_id_1/2", from: "PAGES.example.NET"))
    }

    func testOnlyTheServersOwnPreviewPathIsFramed() {
        XCTAssertEqual(PagePreview.src("/pages/preview/abcdefgh/2"), "/pages/preview/abcdefgh/2")
        XCTAssertEqual(PagePreview.src("/pages/preview/abcdefgh/2?annotate=1"), "/pages/preview/abcdefgh/2")
        for bad in [
            "https://evil.example/pages/preview/abcdefgh/2",
            "//evil.example/x",
            "javascript:alert(1)",
            "/pages/preview/../api/config",
            "/pages/frame/abcdefgh/2",
            "/pages/preview/short/2",
            "",
        ] {
            XCTAssertNil(PagePreview.src(bad), bad)
        }
    }

    func testNavigationStaysOnTheApiOrigin() throws {
        let base = try XCTUnwrap(URL(string: "https://bot.example:8799"))
        let preview = try XCTUnwrap(URL(string: "https://bot.example:8799/pages/preview/abcdefgh/2"))
        let frame = try XCTUnwrap(URL(string: "https://bot.example:8799/pages/preview-frame/abcdefgh/2"))
        XCTAssertTrue(PagePreview.allows(preview, apiBase: base))
        XCTAssertTrue(PagePreview.allows(frame, apiBase: base))
        let other = try XCTUnwrap(URL(string: "https://evil.example/pages/preview/abcdefgh/2"))
        let climb = try XCTUnwrap(URL(string: "https://bot.example:8799/pages/preview/abcdefgh/2/../../api/config"))
        let script = try XCTUnwrap(URL(string: "javascript:alert(1)"))
        XCTAssertFalse(PagePreview.allows(other, apiBase: base))
        XCTAssertFalse(PagePreview.allows(climb, apiBase: base))
        XCTAssertFalse(PagePreview.allows(script, apiBase: base))
    }
}
