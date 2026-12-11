// The native Library reads the one page catalogue (D-20261209-036,
// `GET /api/pages?catalog=1`): one row per page, a page that refreshes
// itself included, never a second "artifact" row for it. A server without
// the catalogue answers its page list alone: the Library then reads its two
// lists, as before.
import Foundation
import XCTest
@testable import CompanionCore

final class LibraryPageCatalogTests: XCTestCase {
    private static let catalog = #"""
    {"catalog":true,"pages":[
     {"id":"page_aaaaaaaa","title":"Weekly plan","status":"draft","access":"private","botId":"bot-1","updatedAt":2000,"versions":[{"n":1,"title":"Weekly plan","state":"proposed"}]},
     {"id":"art_bbbbbbbbbbbb","title":"Open tickets","status":"draft","access":"private","botId":"bot-1","updatedAt":3000,"pinned":true,
      "versions":[{"n":1,"title":"Open tickets","state":"proposed"},{"n":5,"title":"Open tickets","state":"proposed"}],
      "artifact":{"id":"art_bbbbbbbbbbbb","botId":"bot-1","title":"Open tickets","rev":42,"favorite":true,"refresh":{"state":"paused","failures":3}}},
     {"id":"page_cccccccc","title":"Other bot","status":"draft","access":"private","botId":"bot-2","updatedAt":4000,"versions":[]}
    ]}
    """#

    func testTheLibraryListsEveryPageOnceFromTheCatalogue() async throws {
        let harness = CatalogHarness()
        defer { harness.finish() }
        CatalogStub.responseBody = Data(Self.catalog.utf8)
        let answer = try await harness.client.pageCatalog()
        let pages = try XCTUnwrap(answer)
        let request = try XCTUnwrap(CatalogStub.captured)
        XCTAssertEqual(request.httpMethod, "GET")
        XCTAssertEqual(request.url?.path, "/api/pages")
        XCTAssertEqual(request.url?.query, "catalog=1")
        let mine = PageLibraryRules.pages(pages, botId: "bot-1")
        XCTAssertEqual(mine.map(\.id), ["art_bbbbbbbbbbbb", "page_aaaaaaaa"])
        // the page that refreshes itself is a page row: pinned, marked when its refresh stopped
        let groups = LibraryRules.groups(files: [], artifacts: [], pages: mine, now: 5000)
        XCTAssertEqual(groups.pinned.map(\.id), ["page:art_bbbbbbbbbbbb"])
        XCTAssertTrue(groups.pinned[0].needsAttention)
        XCTAssertEqual(groups.pinned[0].glyph, .page)
        let plain = try XCTUnwrap(mine.last)
        XCTAssertNil(plain.refreshState)
        XCTAssertFalse(LibraryEntry.page(plain).needsAttention)
        let all = groups.pinned + groups.today + groups.thisWeek + groups.older
        XCTAssertEqual(all.count, 2)
        XCTAssertFalse(all.contains { if case .artifact = $0 { return true } else { return false } })
    }

    func testAServerWithoutTheCatalogueSaysSo() async throws {
        let harness = CatalogHarness()
        defer { harness.finish() }
        CatalogStub.responseBody = Data(#"{"pages":[{"id":"page_aaaaaaaa","title":"Weekly plan","botId":"bot-1","versions":[]}]}"#.utf8)
        let answer = try await harness.client.pageCatalog()
        XCTAssertNil(answer)
    }
}

private final class CatalogHarness {
    let client: CompanionClient
    private let session: URLSession

    init() {
        CatalogStub.captured = nil
        CatalogStub.responseBody = Data("{}".utf8)
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [CatalogStub.self]
        session = URLSession(configuration: configuration)
        client = CompanionClient(connection: Connection(name: "Mac", host: "127.0.0.1", port: 8810), token: "paired-token", session: session)
    }

    func finish() { session.invalidateAndCancel() }
}

private final class CatalogStub: URLProtocol {
    static var responseBody = Data()
    static var captured: URLRequest?

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        Self.captured = request
        let response = HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: ["Content-Type": "application/json"])!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Self.responseBody)
        client?.urlProtocolDidFinishLoading(self)
    }

    override func stopLoading() {}
}
