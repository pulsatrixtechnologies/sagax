// A page that refreshes itself in the conversation (M-20261210-003,
// D-20261209-036): its row (`artifactCard`) draws as the same page card as
// any page, on the page's last version as the page catalogue numbers it,
// never on its run counter `rev`.
import Foundation
import XCTest
@testable import CompanionCore

final class SelfRefreshingPageCardTests: XCTestCase {
    func testReopeningTheCardDiscardsCancelledLoadsAndClearsAnEarlierFailure() throws {
        let root = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
        let card = try String(contentsOf: root.appendingPathComponent("App/Cards/PagePublishCardView.swift"), encoding: .utf8)
        let version = try XCTUnwrap(card.components(separatedBy: "await client.pageVersionPreview").last)
        let commit = try XCTUnwrap(version.range(of: "previewPath ="))
        XCTAssertTrue(version[..<commit.lowerBound].contains("guard !Task.isCancelled"))
        XCTAssertTrue(version[commit.upperBound...].contains("previewUnavailable = previewPath.flatMap(PagePreview.src) == nil"))
    }

    private func page(_ versions: [Int]) throws -> PublishedPageSummary {
        let list = versions.map { #"{"n":\#($0),"title":"Board","state":"proposed"}"# }.joined(separator: ",")
        return try JSONDecoder().decode(PublishedPageSummary.self, from: Data(#"""
        {"id":"art_aaaaaaaaaaaa","title":"Board","status":"draft","access":"private","currentVersion":null,"versions":[\#(list)]}
        """#.utf8))
    }

    func testItsRowDecodesAndDrawsAsAPageCard() throws {
        let message = try JSONDecoder().decode(Message.self, from: Data(#"""
        {"id":"m","role":"bot","kind":"text","at":1,"text":"Page saved: Board",
         "artifactCard":{"artifactId":"art_aaaaaaaaaaaa","title":"Board","rev":347}}
        """#.utf8))
        let card = try XCTUnwrap(message.artifactCard)
        XCTAssertTrue(card.isDrawable)
        XCTAssertNil(message.pagePublish)
        let ref = card.pageRef
        XCTAssertEqual(ref.pageId, "art_aaaaaaaaaaaa")
        XCTAssertEqual(ref.title, "Board")
        XCTAssertTrue(ref.latest)
        XCTAssertTrue(ref.isDrawable)
    }

    func testItOpensOnTheRegistrysLastVersionNeverTheRunCounter() throws {
        let ref = ArtifactCardRef(artifactId: "art_aaaaaaaaaaaa", title: "Board", rev: 347).pageRef
        XCTAssertEqual(PagePublishCardRules.shownVersion(page: try page([1, 5, 9]), ref: ref), 9)
        // a page proposed by a bot keeps the version it proposed
        let proposed = PagePublishRef(pageId: "page_id_1", version: 5, title: "Board")
        XCTAssertEqual(PagePublishCardRules.shownVersion(page: try page([1, 5, 9]), ref: proposed), 5)
        // before the page is read, nothing else to go on
        XCTAssertEqual(PagePublishCardRules.shownVersion(page: nil, ref: proposed), 5)
        // a run counter past the native limit still draws a card
        XCTAssertTrue(ArtifactCardRef(artifactId: "art_aaaaaaaaaaaa", title: "Board", rev: 120_000).pageRef.isDrawable)
    }

    func testAFieldOfAnotherShapeKeepsTheMessageAsItsText() throws {
        for field in [#""oops""#, #"{"artifactId":"../etc","title":"x","rev":1}"#, #"{"artifactId":7}"#] {
            let message = try JSONDecoder().decode(Message.self, from: Data(#"{"id":"m","role":"bot","kind":"text","at":1,"text":"x","artifactCard":\#(field)}"#.utf8))
            XCTAssertEqual(message.text, "x")
            XCTAssertEqual(message.artifactCard?.isDrawable, false, field)
        }
    }
}
