import XCTest
@testable import CompanionCore

/// Duet (#9616): who stands at the top, what is asked when nobody does, and
/// the look a person goes back to.
final class DuetLayoutTests: XCTestCase {
    private func bot(_ id: String, chief: Bool = false, hidden: Bool = false, owner: String? = nil, title: String = "", description: String = "") throws -> Bot {
        var json: [String: Any] = [
            "id": id, "threadId": "t-\(id)", "name": id.capitalized, "title": title, "description": description, "notifications": true,
            "color": "blue", "unread": false, "modelSelection": ["instanceId": "p", "model": "p"], "createdAt": 1, "messages": [],
            "chiefOfStaff": chief, "hidden": hidden,
        ]
        json["ownerUserId"] = owner
        return try JSONDecoder().decode(Bot.self, from: JSONSerialization.data(withJSONObject: json))
    }

    func testThePrimaryBotStandsAtTheTop() throws {
        let ada = try bot("ada", chief: true, owner: "me@acme.test"), other = try bot("nimbus")
        XCTAssertEqual(DuetRules.primary(in: [other, ada], loaded: true, viewerId: "me@acme.test", last: nil), .ready(ada))
        XCTAssertEqual(DuetRules.primary(in: [other, ada], loaded: true, viewerId: nil, last: nil), .ready(ada), "a Primary Bot is shown before the server says who is looking")
    }

    func testAnotherPersonsPrimaryBotIsNotMine() throws {
        let theirs = try bot("ada", chief: true, owner: "you@acme.test")
        XCTAssertEqual(DuetRules.primary(in: [theirs], loaded: true, viewerId: "me@acme.test", last: nil), .missing(nil))
    }

    func testNothingIsAskedBeforeTheFleetArrives() throws {
        let last = try bot("ada", chief: true)
        XCTAssertEqual(DuetRules.primary(in: [], loaded: false, viewerId: "me@acme.test", last: last), .waiting(last))
        XCTAssertEqual(DuetRules.primary(in: [try bot("nimbus")], loaded: true, viewerId: nil, last: nil), .waiting(nil))
    }

    func testAPrimaryBotThatWentAwayIsNamedWithTheReason() throws {
        let last = try bot("ada", chief: true), other = try bot("nimbus")
        let archived = try bot("ada", chief: true, hidden: true), handedOver = try bot("ada")
        XCTAssertEqual(DuetRules.primary(in: [other], loaded: true, viewerId: "local-owner", last: last), .missing(DuetDeparture(bot: last, reason: .deleted)))
        XCTAssertEqual(DuetRules.primary(in: [other, archived], loaded: true, viewerId: "local-owner", last: last), .missing(DuetDeparture(bot: archived, reason: .archived)))
        XCTAssertEqual(DuetRules.primary(in: [other, handedOver], loaded: true, viewerId: "local-owner", last: last), .missing(DuetDeparture(bot: handedOver, reason: .unassigned)))
    }

    /// A call on Duet's first screen ends when that screen stops being the
    /// bot's conversation, and only then.
    func testACallEndsWhenTheFirstScreenIsNoLongerItsConversation() throws {
        let ada = try bot("ada", chief: true), nimbus = try bot("nimbus", chief: true)
        XCTAssertFalse(DuetRules.leftFirstScreen(covered: false, worn: true, primary: .ready(ada), botId: "ada"), "a panel or the computer over it keeps the call")
        XCTAssertTrue(DuetRules.leftFirstScreen(covered: true, worn: true, primary: .ready(ada), botId: "ada"), "another conversation stands over it")
        XCTAssertTrue(DuetRules.leftFirstScreen(covered: false, worn: false, primary: .ready(ada), botId: "ada"), "Duet was left from Settings")
        XCTAssertTrue(DuetRules.leftFirstScreen(covered: false, worn: true, primary: .ready(nimbus), botId: "ada"), "the role went to another bot")
        XCTAssertTrue(DuetRules.leftFirstScreen(covered: false, worn: true, primary: .missing(DuetDeparture(bot: ada, reason: .archived)), botId: "ada"), "the bot is gone")
        XCTAssertFalse(DuetRules.leftFirstScreen(covered: false, worn: true, primary: .waiting(ada), botId: "ada"), "the fleet is read again: the same conversation comes back")
    }

    func testABotSaysWhatItDoesInItsOwnWords() throws {
        XCTAssertEqual(DuetRules.duty(try bot("ada", title: "Orders", description: " Follows the orders. ")), "Follows the orders.")
        XCTAssertEqual(DuetRules.duty(try bot("ada", title: "Orders")), "Orders")
    }

    func testDuetIsThePhonesOwn() {
        let duet = SkinFamily.of(.duet).variants[0]
        XCTAssertTrue(duet.followsSystem)
        let worn = ThemeSelection().choosing(duet, mode: .auto)
        XCTAssertTrue(worn.wearsDuet)
        XCTAssertEqual(worn.skin(deviceDark: true), .duetDark)
        XCTAssertEqual(worn.skin(deviceDark: false), .duetLight)
        // the iPad wears the computer's default for it, and stores the choice as it is
        XCTAssertEqual(worn.withoutDuet.skin(deviceDark: true), .sagaxDark)
        XCTAssertFalse(worn.withoutDuet.wearsDuet)
        XCTAssertEqual(ThemeSelection(mode: .computer, computerSkin: .duetLight).withoutDuet.skin(deviceDark: true), .sagaxLight)
        XCTAssertEqual(ComputerAppearance(preferences: ["omb-skin": "duet-light"]).skin, .duetLight)
    }

    func testLeavingDuetBringsTheLookBack() throws {
        let duet = SkinFamily.of(.duet).variants[0]
        let before = ThemeSelection(mode: .fixed, fixedSkin: .midnight, font: .serif, tint: .red, depth: .full, texture: .grid)
        let stored = try XCTUnwrap(ThemeSelection(encodedLook: XCTUnwrap(before.encodedLook)))
        XCTAssertEqual(before.choosing(duet, mode: .auto).wearing(stored), before)
        // the computer's look, picked over by Duet, is the computer's again
        let computer = ThemeSelection(mode: .computer, computerSkin: .atelier, computerTint: .blue)
        var picked = computer
        picked.computerSkin = .duetDark
        picked.computerTint = nil
        XCTAssertEqual(picked.wearing(try XCTUnwrap(ThemeSelection(encodedLook: XCTUnwrap(computer.encodedLook)))), computer)
    }

    /// The way out of a call is the way in, read from the clock: it starts in
    /// the middle of the screen, only goes up, and ends in the header.
    func testTheCallPageLeavesStepByStep() {
        for still in [false, true] {
            let whole = DuetRules.callReturnDuration(still: still)
            XCTAssertEqual(DuetRules.callReturn(elapsed: 0, still: still), 1)
            XCTAssertEqual(DuetRules.callReturn(elapsed: -1, still: still), 1)
            XCTAssertEqual(DuetRules.callReturn(elapsed: whole, still: still), 0)
            XCTAssertEqual(DuetRules.callReturn(elapsed: 5, still: still), 0)
            var last = 1.0
            for step in 1...60 {
                let now = DuetRules.callReturn(elapsed: whole * Double(step) / 60, still: still)
                XCTAssertLessThanOrEqual(now, last + 1e-9, "never back down, at step \(step)")
                XCTAssertGreaterThanOrEqual(now, 0)
                last = now
            }
            // no jump when the page is taken away
            XCTAssertLessThan(DuetRules.callReturn(elapsed: whole - 0.001, still: still), 0.02)
        }
        XCTAssertEqual(DuetRules.callReturn(elapsed: 0.15, still: false), 0.5, accuracy: 0.2, "half way in about a sixth of a second")
        XCTAssertLessThan(DuetRules.callReturnDuration(still: true), DuetRules.callReturnDuration(still: false))
    }
}
