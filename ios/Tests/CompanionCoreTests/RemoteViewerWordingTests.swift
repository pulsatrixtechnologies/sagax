import XCTest

/// Every word the remote viewer draws is in the catalog, in each language.
final class RemoteViewerWordingTests: XCTestCase {
    private let root = URL(fileURLWithPath: #filePath)
        .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()

    private func matches(_ pattern: String, in file: String) throws -> [String] {
        let text = try String(contentsOf: root.appendingPathComponent(file), encoding: .utf8)
        let expression = try NSRegularExpression(pattern: pattern)
        return expression.matches(in: text, range: NSRange(text.startIndex..., in: text)).compactMap {
            Range($0.range(at: 1), in: text).map { String(text[$0]).replacingOccurrences(of: "\\\"", with: "\"") }
        }
    }

    func testTheRemoteViewersWordsAreTranslated() throws {
        let data = try Data(contentsOf: root.appendingPathComponent("App/Localizable.xcstrings"))
        let catalog = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
        let strings = try XCTUnwrap(catalog["strings"] as? [String: Any])
        let literal = #""((?:[^"\\]|\\")+)""#
        var words = try matches(#"(?:\bLabel|\bButton|\bPicker)\("# + literal, in: "App/ComputerView.swift")
        words += try matches(#"\("[a-z.]+", "[^"]+", "# + literal, in: "App/ComputerView.swift")
        words += try matches(#"String\(localized: "# + literal, in: "App/ComputerController.swift")
        words += try matches(#"String\(localized: "# + literal, in: "App/Desktop/BotPanelRemoteSessions.swift")
        words += ["Hand it back", "Remote sessions"]
        XCTAssertTrue(words.contains("Previous") && words.contains("Next"))
        for word in Set(words) {
            let entry = try XCTUnwrap(strings[word] as? [String: Any], "\(word) is not in the catalog")
            let languages = try XCTUnwrap(entry["localizations"] as? [String: Any])
            for language in ["fr", "pt-BR"] {
                let unit = (languages[language] as? [String: Any])?["stringUnit"] as? [String: Any]
                XCTAssertFalse((unit?["value"] as? String ?? "").isEmpty, "\(word) has no \(language)")
            }
        }
    }
}
