// iPhone and iPad Settings > Pages lists the person's pages from the one
// catalogue (D-20261209-036), a page that refreshes itself included, as the
// Library does; a page of someone else's that the catalogue gives an admin
// stays out, as on desktop (My apps). A server without the catalogue: its
// page list, as before.
import Foundation
import XCTest
@testable import CompanionCore

final class SettingsPagesCatalogTests: XCTestCase {
    private static let catalog = #"""
    {"catalog":true,"pages":[
     {"id":"page_aaaaaaaa","title":"Weekly plan","status":"published","access":"link","botId":"bot-1","updatedAt":2000,"versions":[{"n":1,"title":"Weekly plan","state":"proposed"}]},
     {"id":"art_bbbbbbbbbbbb","title":"Open tickets","status":"draft","access":"private","botId":"bot-1","updatedAt":3000,
      "versions":[{"n":1,"title":"Open tickets","state":"proposed"},{"n":5,"title":"Open tickets","state":"proposed"}],
      "artifact":{"id":"art_bbbbbbbbbbbb","botId":"bot-1","ownerPrincipalId":"PR_Me","title":"Open tickets","rev":42,"favorite":false,"refresh":{"state":"ok","failures":0}}},
     {"id":"art_cccccccccccc","title":"Their board","status":"draft","access":"private","botId":"bot-1","updatedAt":4000,
      "versions":[{"n":3,"title":"Their board","state":"proposed"}],
      "artifact":{"id":"art_cccccccccccc","botId":"bot-1","ownerPrincipalId":"pr_other","title":"Their board","rev":9,"favorite":false,"refresh":{"state":"ok","failures":0}}},
     {"id":"art_dddddddddddd","title":"Solo board","status":"draft","access":"private","botId":"bot-2","updatedAt":5000,
      "versions":[{"n":1,"title":"Solo board","state":"proposed"}],
      "artifact":{"id":"art_dddddddddddd","botId":"bot-2","title":"Solo board","rev":1,"favorite":false,"refresh":{"state":"idle","failures":0}}}
    ]}
    """#

    private func decoded() throws -> [PublishedPageSummary] {
        struct Body: Decodable { var pages: [PublishedPageSummary] }
        return try JSONDecoder().decode(Body.self, from: Data(Self.catalog.utf8)).pages
    }

    func testAPageThatRefreshesItselfIsListedWithTheOthers() throws {
        let pages = try decoded()
        XCTAssertEqual(pages.first { $0.id == "art_bbbbbbbbbbbb" }?.refreshOwner, "PR_Me")
        XCTAssertNil(pages.first { $0.id == "page_aaaaaaaa" }?.refreshOwner)
        let mine = PublishedPagesRules.myPages(pages, me: "pr_me")
        XCTAssertEqual(mine.map(\.id), ["page_aaaaaaaa", "art_bbbbbbbbbbbb", "art_dddddddddddd"])
        // its last version is the one Open and Share use
        XCTAssertEqual(mine[1].versions.map(\.n).max(), 5)
        XCTAssertFalse(mine[1].isPublished)
    }

    func testSomeoneElsesPageStaysOutAndAOnePersonServerKeepsEveryPage() throws {
        let pages = try decoded()
        XCTAssertFalse(PublishedPagesRules.myPages(pages, me: "pr_me").contains { $0.id == "art_cccccccccccc" })
        XCTAssertEqual(PublishedPagesRules.myPages(pages, me: nil).count, 4)
        XCTAssertEqual(PublishedPagesRules.myPages(pages, me: "").count, 4)
    }
}
