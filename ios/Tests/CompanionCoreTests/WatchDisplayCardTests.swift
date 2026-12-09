import Foundation
import XCTest
@testable import CompanionCore

final class WatchDisplayCardTests: XCTestCase {
    func testFixtureDeliversHeroThroughTheFleetClient() async throws {
        let action = try XCTUnwrap(WatchDisplayCard.Action(label: "Talk", intent: .openChat))
        let hero = try XCTUnwrap(WatchDisplayCard(
            id: "confirmation", botId: "demo-pixel", template: .hero,
            title: "Review the draft", subtitle: "Reminder created", footnote: "Tomorrow morning",
            expiresAt: 20_000, action: action
        ))
        let server = DemoServer(watchCards: [hero])
        let fleet = try await server.makeClient().fleet(messages: WatchRoster.messagesPerBot)
        let pages = WatchDisplayPage.active(cards: fleet.watchCards, bots: fleet.bots, at: Date(timeIntervalSince1970: 10))
        XCTAssertEqual(pages.map(\.card), [hero])
        XCTAssertEqual(pages.first?.bot.id, hero.botId)
        XCTAssertEqual(pages.first?.bot.color, "purple")
        XCTAssertEqual(pages.first?.card.action?.intent, .openChat)
    }

    func testUnknownTemplateKeepsItsTitleAndOverlongOrBlankTitlesAreSkipped() throws {
        let valid = document(title: "Valid")
        var unknown = document(title: "Unknown")
        unknown["id"] = "other"
        unknown["template"] = "histogram"
        let fleet = try decodeFleet(cards: [
            unknown, document(title: String(repeating: "é", count: 121)),
            document(title: " \n "), valid
        ])
        XCTAssertEqual(fleet.watchCards.map(\.title), ["Unknown", "Valid"])
        XCTAssertEqual(fleet.watchCards.map(\.template), [.unknown("histogram"), .hero])
        let pages = WatchDisplayPage.active(
            cards: fleet.watchCards, bots: DemoServer().fleet.bots, at: Date(timeIntervalSince1970: 10)
        )
        XCTAssertEqual(pages.map(\.card.title), ["Unknown", "Valid"])

        let again = try JSONDecoder().decode(WatchDisplayCard.self, from: JSONEncoder().encode(fleet.watchCards[0]))
        XCTAssertEqual(again.template, .unknown("histogram"))
        XCTAssertEqual(again.title, "Unknown")
    }

    func testUnknownAndMalformedActionsLeaveTheCardReadable() throws {
        var unknown = document(title: "Unknown action")
        unknown["action"] = ["kind": "button", "intent": "unrecognized", "label": "Talk"]
        var longLabel = document(title: "Long label")
        longLabel["action"] = ["kind": "button", "intent": "openChat", "label": String(repeating: "a", count: 33)]
        var unknownKind = document(title: "Unknown control")
        unknownKind["action"] = ["kind": "slide", "intent": "openChat", "label": "Talk"]
        let fleet = try decodeFleet(cards: [unknown, longLabel, unknownKind])
        XCTAssertEqual(fleet.watchCards.count, 3)
        XCTAssertTrue(fleet.watchCards.allSatisfy { $0.action == nil })
    }

    func testExpiryRosterAndDuplicateIDsKeepOnlyVisiblePagesInOrder() throws {
        var ending = document(title: "Ending")
        ending["expiresAt"] = 10_000
        ending["id"] = "ending"
        var otherSender = document(title: "Other sender")
        otherSender["botId"] = "demo-atlas"
        var noSender = document(title: "Outside current roster")
        noSender["botId"] = "outside"
        let fleet = try decodeFleet(cards: [ending, document(title: "Current"),
                                           document(title: "Duplicate"), otherSender, noSender])
        var bots = DemoServer().fleet.bots
        XCTAssertEqual(WatchDisplayPage.active(cards: fleet.watchCards, bots: bots, at: Date(timeIntervalSince1970: 9))
            .map(\.card.title), ["Ending", "Current", "Other sender"])
        XCTAssertEqual(WatchDisplayPage.active(cards: fleet.watchCards, bots: bots, at: Date(timeIntervalSince1970: 10))
            .map(\.card.title), ["Current", "Other sender"])

        let other = try XCTUnwrap(bots.firstIndex { $0.id == "demo-atlas" })
        bots[other].hidden = true
        XCTAssertEqual(WatchDisplayPage.active(cards: fleet.watchCards, bots: bots, at: Date(timeIntervalSince1970: 11))
            .map(\.card.title), ["Current"])
    }

    func testMissingAndMalformedCollectionsKeepTheFleetReadable() throws {
        let old = try JSONDecoder().decode(Fleet.self, from: Data("{}".utf8))
        let malformed = try JSONDecoder().decode(Fleet.self, from: Data(#"{"watchCards":true}"#.utf8))
        XCTAssertTrue(old.watchCards.isEmpty)
        XCTAssertTrue(malformed.watchCards.isEmpty)
    }

    private func document(title: String) -> [String: Any] {
        ["id": "confirmation", "botId": "demo-pixel", "template": "hero", "title": title]
    }

    private func decodeFleet(cards: [[String: Any]]) throws -> Fleet {
        try JSONDecoder().decode(Fleet.self, from: JSONSerialization.data(withJSONObject: ["watchCards": cards]))
    }
}
