import Foundation
import XCTest
@testable import CompanionCore

/// Whatever name an outside writer chose, every reader of a room's line says
/// where it comes from before it, and never reads as the member of that name.
/// The names are the server's and the web's (shared/outside-name.vectors.json).
final class OutsideLineTests: XCTestCase {
    private static let root = URL(fileURLWithPath: #filePath)
        .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()

    private struct Vectors: Decodable {
        struct Name: Decodable { var `case`: String; var name: String; var writer: String }
        var member: String
        var names: [Name]
    }

    private let viewer = RoomViewer(principalId: "pr_me", email: "me@example.test")

    private func vectors() throws -> Vectors {
        try JSONDecoder().decode(Vectors.self, from: Data(contentsOf: Self.root.appendingPathComponent("shared/outside-name.vectors.json")))
    }

    private func line(_ name: String?, outside: Bool, id: String = "m1", text: String = "ship it") throws -> Message {
        var json: [String: Any] = ["id": id, "role": "user", "kind": "text", "text": text, "at": 1_000]
        if let name { json["sender"] = outside ? ["name": name] : ["name": name, "id": "pr_sam"] }
        if outside { json["via"] = "telegram" }
        return try JSONDecoder().decode(Message.self, from: JSONSerialization.data(withJSONObject: json))
    }

    private func hit(_ from: String, outside: Bool) throws -> SearchHit {
        var json: [String: Any] = [
            "threadId": "t", "messageId": "m", "at": 1, "role": "user", "kind": "text", "snippet": "ship it",
            "matchStart": 0, "matchLength": 4, "groupId": "g", "name": "Design", "onActivePath": true,
        ]
        if outside { json["from"] = from; json["outside"] = true }
        return try JSONDecoder().decode(SearchHit.self, from: JSONSerialization.data(withJSONObject: json))
    }

    private func updateLine(_ message: Message) throws -> String {
        var state = CompanionState()
        let room: [String: Any] = [
            "id": "g", "threadId": "t", "name": "Design", "memberIds": [], "defaultResponder": ["kind": "auto"],
            "bulletin": "", "unread": true, "createdAt": 1,
        ]
        state.rooms = [try JSONDecoder().decode(Room.self, from: JSONSerialization.data(withJSONObject: room))]
        state.messages["t"] = [message]
        return try XCTUnwrap(state.updates.first).line
    }

    private func named(_ author: ReplyPreview.Author) -> String {
        if case let .named(name) = author { return name }
        return "\(author)"
    }

    /// Every reader of the writer of a room's line on the phone.
    private func readers() -> [(name: String, read: (Message) throws -> String)] {
        [
            ("room view", { message in
                guard case let .person(key, name, initials, personId) = RoomAuthor.of(message, viewer: self.viewer, directory: nil) else { return "me" }
                return "\(name)|\(key)|\(initials)|\(personId ?? "")"
            }),
            ("quoted reply", { self.named(ReplyPreview.author(of: $0, fallbackName: nil)) }),
            ("pinned message", { message in
                self.named(try XCTUnwrap(PinnedPreview.resolve("m1", in: [message], fallbackName: nil)).author)
            }),
            ("chat list", { rosterPreviewLine([$0], detail: .full).text }),
            ("updates", { try self.updateLine($0) }),
            ("call transcript", { $0.withOutsideWriter($0.text ?? "") }),
            ("search result", { try self.hit($0.authorName ?? "", outside: $0.isOutsideLine).title }),
        ]
    }

    func testNamesReadAsOnEveryPlatform() throws {
        for item in try vectors().names {
            XCTAssertEqual(OutsideLine.writer(item.name), item.writer, item.case)
            XCTAssertEqual(OutsideLine.writer(item.writer), item.writer, "\(item.case), read twice")
        }
        XCTAssertEqual(OutsideLine.writer(nil), "Telegram")
    }

    func testEveryReaderSaysTheOriginFirstAndNeverReadsAsTheMember() throws {
        let vectors = try vectors()
        for reader in readers() {
            let member = try reader.read(line(vectors.member, outside: false))
            for item in vectors.names {
                // as a server stores it, and as one that would not clean it
                for name in [item.writer, item.name] {
                    let shown = try reader.read(line(name, outside: true))
                    XCTAssertTrue(shown.hasPrefix("Telegram"), "\(reader.name), \(item.case): \(shown)")
                    XCTAssertTrue(shown.hasPrefix(item.writer), "\(reader.name), \(item.case): \(shown)")
                    XCTAssertNotEqual(shown, member, "\(reader.name), \(item.case)")
                }
            }
        }
    }

    func testTheLineCarriesItsMarkAndNobodyElsesDoes() throws {
        XCTAssertEqual(try line("Eve", outside: true).provenanceMark, "telegram")
        XCTAssertNil(try line("Sam Taylor", outside: false).provenanceMark)
        // the row over the bubble draws that mark, and the app has a name for it
        let row = try String(contentsOf: Self.root.appendingPathComponent("ios/App/Features/Chat/MessageRow.swift"), encoding: .utf8)
        XCTAssertNotNil(row.range(of: #"if let via = message\.provenanceMark \{\s*RelayViaLabel\(via: via\)"#, options: .regularExpression))
        let label = try String(contentsOf: Self.root.appendingPathComponent("ios/App/Cards/ParallelTaskCardView.swift"), encoding: .utf8)
        XCTAssertTrue(label.contains(#"case "telegram": return ("Telegram","#))
    }

    func testAnOutsideLineHasNoPersonToOpenOrBlock() throws {
        XCTAssertNil(Moderation.personAuthor(of: try line("Sam Taylor", outside: true), viewer: viewer, inRoom: true, isBot: { _ in false }))
    }
}
