// [D-20261210-020] "Page partout": what a bot makes in Sagax is a page
// ([D-20261210-009]), and the Library says so in one word. A row's kind under
// its title, the empty line and the sheet that opens a self-refreshing page
// say "Page", never "Artifact", in English and in French, on the iPhone, the
// iPad and the iPad's desktop shell, as the desktop's Library does.
import Foundation
import XCTest

final class LibraryPageWordingTests: XCTestCase {
    private let root = URL(fileURLWithPath: #filePath)
        .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()

    private func source(_ path: String) throws -> String {
        try String(contentsOf: root.appendingPathComponent(path), encoding: .utf8)
    }

    private func french(_ key: String) throws -> String? {
        let data = try Data(contentsOf: root.appendingPathComponent("App/Localizable.xcstrings"))
        let json = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
        let strings = try XCTUnwrap(json["strings"] as? [String: Any])
        let entry = strings[key] as? [String: Any]
        let unit = ((entry?["localizations"] as? [String: Any])?["fr"] as? [String: Any])?["stringUnit"] as? [String: Any]
        return unit?["value"] as? String
    }

    func testALibraryRowOfASelfRefreshingPageIsAPage() throws {
        let rows = try source("App/Profile/ThreadFilesView.swift")
        XCTAssertTrue(rows.contains(#"case .artifact: kind = String(localized: "Page")"#))
        XCTAssertTrue(rows.contains(#"case .page: kind = String(localized: "Page")"#))
        XCTAssertEqual(try french("Page"), "Page")
    }

    func testTheLibraryNeverCallsAPageAnArtifact() throws {
        let files = ["App/Profile/ThreadFilesView.swift", "App/Desktop/BotPanelFiles.swift", "App/Profile/BotLibraryModel.swift"]
        let words = try NSRegularExpression(pattern: #"(?:Text|String\(localized:)\s*\(?\s*"([^"]*)""#)
        for file in files {
            let text = try source(file)
            let said = words.matches(in: text, range: NSRange(text.startIndex..., in: text)).compactMap { match in
                Range(match.range(at: 1), in: text).map { String(text[$0]) }
            }
            XCTAssertFalse(said.isEmpty, file)
            for line in said {
                XCTAssertNil(line.range(of: #"\bartifacts?\b"#, options: [.regularExpression, .caseInsensitive]), "\(file): \(line)")
            }
        }
    }

    func testTheLibraryWordsAreInFrench() throws {
        XCTAssertTrue(try source("App/Profile/ThreadFilesView.swift").contains(#"Text("Files and pages from this chat show up here.")"#))
        XCTAssertTrue(try source("App/Desktop/BotPanelFiles.swift").contains(#"Text("Files and pages from this chat show up here.")"#))
        XCTAssertTrue(try source("App/Profile/BotLibraryModel.swift").contains(#"Text("Couldn't open this page.")"#))
        XCTAssertEqual(try french("Files and pages from this chat show up here."), "Les fichiers et les pages de cette discussion apparaissent ici.")
        XCTAssertEqual(try french("Couldn't open this page."), "Impossible d'ouvrir cette page.")
        XCTAssertNil(try french("Artifact"))
        XCTAssertNil(try french("Files and artifacts from this chat show up here."))
        XCTAssertNil(try french("Couldn't open this artifact."))
    }
}
