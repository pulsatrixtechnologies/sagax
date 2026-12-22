// #10146: sheets half in the skin, a header that turned white, a title over
// readable rows, a white flash at launch, system greys and San Francisco on
// a sand page. What fixes them stands once for the whole app
// (App/ThemedContainers.swift, ThemeRoot); these checks refuse what would go
// around it. The views live in the app target, so they read its sources, as
// PhoneLayoutTests does.
import Foundation
@testable import CompanionCore
import XCTest

final class ThemeCoverageTests: XCTestCase {
    private var ios: URL {
        URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
    }

    private func source(_ path: String) throws -> String {
        try String(contentsOf: ios.appendingPathComponent(path), encoding: .utf8)
    }

    /// Every line of the app that matches `pattern`, outside `allowed` files.
    private func lines(matching pattern: String, except allowed: Set<String>) throws -> [String] {
        let app = ios.appendingPathComponent("App")
        let regex = try NSRegularExpression(pattern: pattern)
        let files = try XCTUnwrap(FileManager.default.enumerator(at: app, includingPropertiesForKeys: nil))
        var found: [String] = []
        var read = 0
        for case let file as URL in files where file.pathExtension == "swift" && !allowed.contains(file.lastPathComponent) {
            read += 1
            for (index, line) in try String(contentsOf: file, encoding: .utf8).components(separatedBy: "\n").enumerated() {
                let code = line.trimmingCharacters(in: .whitespaces)
                guard !code.hasPrefix("//") else { continue }
                if regex.firstMatch(in: code, range: NSRange(code.startIndex..., in: code)) != nil {
                    found.append("\(file.lastPathComponent):\(index + 1) \(code)")
                }
            }
        }
        XCTAssertGreaterThan(read, 200, "the app's sources are read")
        return found
    }

    func testEveryListAndFormWearsTheSkin() throws {
        // ThemedList and ThemedForm paint the ground and the rows
        XCTAssertEqual(try lines(matching: #"(?<![\w.])(?<!enum )(SwiftUI\.)?(List|Form)\s*(\{|\()"#, except: ["SettingsComponents.swift"]), [])
    }

    func testNoSystemMaterialAsABackground() throws {
        // The computer's black stage, the Windows editions' glass, and three
        // blurs drawn under a fill of the skin.
        let known: Set<String> = [
            "ComputerImmersiveLayout.swift", "RetroWindowChrome.swift",
            "Glass.swift", "ChatChrome.swift", "ProfileComponents.swift",
        ]
        XCTAssertEqual(try lines(matching: #"\.(ultraThin|thin|regular|thick|ultraThick)Material|\(\.bar[,)]"#, except: known), [])
    }

    func testNoSystemFieldBorder() throws {
        XCTAssertEqual(try lines(matching: #"\.roundedBorder\b"#, except: []), [])
    }

    /// White on a light accent does not read: `.themedProminent` writes the
    /// skin's ink. The two cards that keep the system's fill it with the
    /// bot's own colour.
    func testAFilledButtonWritesTheSkinsInk() throws {
        XCTAssertEqual(try lines(matching: #"\.borderedProminent\b"#, except: ["ThemedContainers.swift", "VaultLoginCardView.swift", "CredentialRequestCardView.swift"]), [])
        for skin in SkinID.allCases where skin != .black && skin != .dim {
            let look = SkinLook(skin: skin).palette
            XCTAssertGreaterThanOrEqual(look.accentInk.contrast(on: look.accent), 4.5, skin.rawValue)
        }
    }

    func testSystemGroundsOnlyServeThePhonesOwnSkins() throws {
        // `Theme.parity` keeps them for Black and Dim
        let found = try lines(matching: #"\.(systemBackground|systemGroupedBackground|secondarySystemBackground|secondarySystemGroupedBackground)\b"#, except: ["MascotCharacterView.swift"])
        XCTAssertEqual(found.filter { !$0.contains("Theme.parity(") }, [])
    }

    func testEverySheetAndCoverIsDressed() throws {
        // themedSheet and themedFullScreenCover
        XCTAssertEqual(try lines(matching: #"\.(sheet|fullScreenCover)\((isPresented|item)?"#, except: ["ThemedContainers.swift"]), [])
        XCTAssertEqual(try source("App/ThemedContainers.swift").components(separatedBy: ".themedPresentation() }").count, 5)
        XCTAssertTrue(try source("App/ThemeStore.swift").contains(".themedDefaults()"))
    }

    func testAPageTitleNeverSitsOnReadableRows() throws {
        // solid ground behind the header, the fade only under it
        let theme = try source("App/Theme.swift")
        XCTAssertTrue(theme.contains(".init(color: background, location: 1 - tail / max(height, 1))"))
        XCTAssertTrue(try source("App/Profile/BotPanelPhoneRows.swift").contains("ThemedTopBand("))
        XCTAssertTrue(try source("App/Profile/BotPanelPhone.swift").contains("ThemedTopBand("))
        XCTAssertTrue(try source("App/Profile/RoutineDetailView.swift").contains("ThemedTopBand("))
    }

    /// The launch screen is drawn before any code: its two colours are the
    /// default pair's grounds, copied in the asset catalogue.
    func testTheLaunchScreenIsTheDefaultSkinsGround() throws {
        XCTAssertTrue(try source("project.yml").contains("UIColorName: LaunchBackground"))
        let data = try Data(contentsOf: ios.appendingPathComponent("App/Assets.xcassets/LaunchBackground.colorset/Contents.json"))
        let root = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
        let entries = try XCTUnwrap(root["colors"] as? [[String: Any]])
        XCTAssertEqual(entries.count, 2)
        for entry in entries {
            let dark = entry["appearances"] != nil
            let color = try XCTUnwrap(entry["color"] as? [String: Any])
            let parts = try XCTUnwrap(color["components"] as? [String: String])
            func byte(_ name: String) throws -> UInt32 { try XCTUnwrap(UInt32(try XCTUnwrap(parts[name]).dropFirst(2), radix: 16)) }
            let hex = try byte("red") << 16 | byte("green") << 8 | byte("blue")
            let look = SkinLook(skin: dark ? ThemeSelection.defaultDark : ThemeSelection.defaultLight)
            XCTAssertEqual(hex, look.palette.bg.hex, dark ? "dark" : "light")
        }
    }

    /// A near-black ink carries a stray blue: the off switch read as slate on
    /// sand. It takes the page's own warmth.
    func testTheOffSwitchIsWarmOnAWarmPage() {
        for skin in [SkinID.sagaxLight, .sagaxDark] {
            let off = SkinLook(skin: skin).palette.switchColors.off
            XCTAssertGreaterThan(off.red, off.blue, skin.rawValue)
        }
    }
}
