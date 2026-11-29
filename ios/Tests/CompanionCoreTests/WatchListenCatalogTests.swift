// The review of #5670 caught the Listen mode drawing "Listen" and "Stop" in
// English while the person read the watch in French: those words came out of
// plain String constants, and SwiftUI only reads the string catalog for a
// key. Their neighbours ("À répondre", "Écoute") were translated, so the hub
// row and the stop button stood out. Same guard as
// AppearanceSettingsCatalogTests (#3642): every word of the mode is in the
// watch catalog in French like its neighbours, and the mode word is the one
// the phone already uses for the Listen mode, never a second translation of it.
import Foundation
import SwiftUI
import XCTest
@testable import CompanionCore

final class WatchListenCatalogTests: XCTestCase {
    private let root = URL(fileURLWithPath: #filePath)
        .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()

    /// The words the watch draws for the Listen mode.
    private func watchCatalog() throws -> [String: Any] {
        let data = try Data(contentsOf: root.appendingPathComponent("WatchApp/Localizable.xcstrings"))
        let json = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
        return try XCTUnwrap(json["strings"] as? [String: Any])
    }

    private func words(_ strings: [String: Any], _ key: String, _ language: String) -> String {
        let entry = strings[key] as? [String: Any]
        let unit = ((entry?["localizations"] as? [String: Any])?[language] as? [String: Any])?["stringUnit"] as? [String: Any]
        guard unit?["state"] as? String == "translated" else { return "" }
        return (unit?["value"] as? String) ?? ""
    }

    private func phoneCatalog(_ name: String) -> [String: String] {
        let file = root.deletingLastPathComponent().appendingPathComponent("src/locales/\(name).json")
        guard let data = try? Data(contentsOf: file),
              let table = (try? JSONSerialization.jsonObject(with: data)) as? [String: String] else { return [:] }
        return table
    }

    /// A plain String never reaches the catalog, only a key does. The
    /// annotation is the test: a String word here stops the build.
    func testTheListenWordsAreCatalogKeys() {
        let keys: [LocalizedStringKey] = [
            WatchListen.Copy.title,
            WatchListen.Copy.start,
            WatchListen.Copy.stop,
            WatchListen.Copy.listening,
        ]
        XCTAssertEqual(keys.count, 4)
    }

    func testEveryListenWordHasFrenchWords() throws {
        let strings = try watchCatalog()
        for key in ["Listen", "Stop", "Listening"] {
            XCTAssertFalse(words(strings, key, "fr").isEmpty, "the Listen mode stays in English in French: \(key)")
        }
    }

    /// The mode word is the one the phone already shows for the Listen mode,
    /// so the same mode never carries two French names.
    func testTheModeWordIsTheOnesThePhoneAlreadyUses() throws {
        let phone = phoneCatalog("fr")
        if phone.isEmpty { throw XCTSkip("src/locales/fr.json is not beside ios/") }
        XCTAssertFalse((phone["listening.titleShort"] ?? "").isEmpty, "the phone has no Listen mode word")
        XCTAssertEqual(words(try watchCatalog(), "Listen", "fr"), phone["listening.titleShort"],
                       "the watch renames the Listen mode the phone already named")
    }
}
