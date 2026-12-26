import XCTest
@testable import CompanionCore

/// Duet's approval card (#9616): what a yes covers is written in view, and a
/// yes says the card's text was shown only when the card drew all of it.
final class DuetApprovalTests: XCTestCase {
    private func ask(_ id: String, tool: String, subtitle: String = "", input: [String: Any]? = nil, extra: [String: Any] = [:]) throws -> Message {
        var card: [String: Any] = ["title": "Approve?", "subtitle": subtitle, "options": ["Allow", "Deny"], "requestId": id, "tool": tool]
        if let input { card["toolInput"] = String(data: try JSONSerialization.data(withJSONObject: input), encoding: .utf8) }
        card.merge(extra) { _, new in new }
        let message: [String: Any] = ["id": "m-\(id)", "role": "bot", "kind": "options", "at": 1, "card": card]
        return try JSONDecoder().decode(Message.self, from: JSONSerialization.data(withJSONObject: message))
    }

    /// A command, a path and an address are on the card before any answer:
    /// the same text the dock of every other look prints.
    func testWhatRunsIsWrittenInView() throws {
        let command = try XCTUnwrap(try ask("c", tool: "Bash", subtitle: "rm -rf build && make release").card)
        XCTAssertEqual(DuetApprovalRules.request(command), .text("rm -rf build && make release"))

        let path = "/srv/site/pages/opening-hours.html"
        let write = try XCTUnwrap(try ask("w", tool: "Write", subtitle: #"Write {"file_path":"\#(path)"}"#, input: ["file_path": path, "content": "Saturday 9 to 3"]).card)
        XCTAssertEqual(DuetApprovalRules.request(write), .text(path))

        let address = "https://example.test/opening-hours"
        let fetch = try XCTUnwrap(try ask("f", tool: "WebFetch", subtitle: #"WebFetch {"url":"\#(address)"}"#, input: ["url": address]).card)
        XCTAssertEqual(DuetApprovalRules.request(fetch), .text(address))

        for card in [command, write, fetch] {
            XCTAssertEqual(DuetApprovalRules.request(card), ApprovalHeading.detail(card).map(DuetApprovalRules.Request.text), "what every other look prints")
        }
    }

    /// A proposal's text is what is decided; a message to teammates shows who
    /// it goes to and its words; a card without text shows none.
    func testProposalsAndTeammateAsks() throws {
        let proposal = try XCTUnwrap(try ask(
            "p", tool: "schedule_routine", subtitle: "Every Monday at 9: send the weekly numbers.",
            extra: ["routineRequest": ["operation": ["action": "create"]]]).card)
        XCTAssertEqual(DuetApprovalRules.request(proposal), .text("Every Monday at 9: send the weekly numbers."))

        let teammate = try XCTUnwrap(try ask("t", tool: "mcp__agents__ask_bot", input: ["bot_id": "nimbus", "message": "Can you check the hours page?"]).card)
        guard case let .teammate(asked) = DuetApprovalRules.request(teammate) else { return XCTFail("a teammate ask") }
        XCTAssertEqual(asked.recipients, ["nimbus"])
        XCTAssertEqual(asked.message, "Can you check the hours page?")

        XCTAssertEqual(DuetApprovalRules.request(try XCTUnwrap(try ask("n", tool: "Bash").card)), .none)
    }

    /// The sentence in plain words stays over the request, unless it only
    /// repeats it.
    func testTheSentenceIsNotSaidTwice() {
        let request = DuetApprovalRules.Request.text("rm -rf build && make release")
        XCTAssertEqual(DuetApprovalRules.sentence("Runs a command on this computer.", over: request), "Runs a command on this computer.")
        XCTAssertNil(DuetApprovalRules.sentence("rm -rf build && make release", over: request))
        XCTAssertNil(DuetApprovalRules.sentence("rm -rf build…", over: request))
        XCTAssertNil(DuetApprovalRules.sentence("  ", over: .none))
        XCTAssertEqual(DuetApprovalRules.sentence("Makes changes.", over: .none), "Makes changes.")
    }

    /// A card whose words become the person's with their yes (`wholeText`):
    /// Duet writes them whole, so its yes says so; a card that could not
    /// draw them answers without that word.
    func testAYesSaysTheTextWasShownOnlyWhenTheCardDrewIt() throws {
        let message = try ask("w", tool: "agents__sagax_act", subtitle: "Nimbus · Tidy up", extra: ["wholeText": 15])
        let card = try XCTUnwrap(message.card)
        XCTAssertEqual(DuetApprovalRules.request(card), .text("Nimbus · Tidy up"), "the card's text, whole and in view")
        XCTAssertTrue(DuetApprovalRules.showsWhole(card))
        let pending = try XCTUnwrap(ApprovalDockRules.pendingApprovals([message]).first)
        XCTAssertEqual(ApprovalDockRules.decision(.allowOnce, for: pending, whole: DuetApprovalRules.showsWhole(card)).shown, 15)
        XCTAssertEqual(ApprovalDockRules.decision(.alwaysAllowRule, for: pending, whole: DuetApprovalRules.showsWhole(card)).shown, 15)
        XCTAssertNil(ApprovalDockRules.decision(.deny, for: pending, whole: DuetApprovalRules.showsWhole(card)).shown)

        // its text is arguments the card does not print: none of what the
        // yes would cover is in view
        let hidden = try ask("h", tool: "agents__sagax_act", subtitle: #"{"note":"Tidy up the whole shared folder"}"#, extra: ["wholeText": 44])
        let hiddenCard = try XCTUnwrap(hidden.card)
        XCTAssertFalse(DuetApprovalRules.showsWhole(hiddenCard))
        let hiddenPending = try XCTUnwrap(ApprovalDockRules.pendingApprovals([hidden]).first)
        XCTAssertNil(ApprovalDockRules.decision(.allowOnce, for: hiddenPending, whole: DuetApprovalRules.showsWhole(hiddenCard)).shown)

        // any other card: nothing to say, and nothing said
        let plain = try ask("p", tool: "Bash", subtitle: "ls")
        XCTAssertTrue(DuetApprovalRules.showsWhole(try XCTUnwrap(plain.card)))
        XCTAssertNil(ApprovalDockRules.decision(.allowOnce, for: try XCTUnwrap(ApprovalDockRules.pendingApprovals([plain]).first), whole: true).shown)
    }
}
