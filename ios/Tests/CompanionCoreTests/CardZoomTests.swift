import XCTest

/// Native card-to-window zoom (D-20261210-041). The views live in the app
/// target, so this reads their sources. Reduce Motion skips the zoom. The
/// bot page's 98 % pop-in is a separate opening and stays.
final class CardZoomTests: XCTestCase {
    private func source(_ path: String) throws -> String {
        let ios = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        return try String(contentsOf: ios.appendingPathComponent(path), encoding: .utf8)
    }

    func testCardZoomRespectsReduceMotion() throws {
        let zoom = try source("App/CardZoom.swift")
        XCTAssertTrue(zoom.contains("guard !reduce else { return nil }"))
        XCTAssertTrue(zoom.contains("static let openDuration = 0.20"))
        XCTAssertTrue(zoom.contains("static let closeDuration = 0.12"))
        XCTAssertTrue(zoom.contains(".scale(scale: 0.86)"))
        XCTAssertTrue(zoom.contains(".scale(scale: 0.92)"))
        XCTAssertTrue(zoom.contains("if reduce { return .opacity }"))
        XCTAssertTrue(zoom.contains("accessibilityReduceMotion"))
        XCTAssertTrue(zoom.contains("if #available(iOS 18, *)"))
        XCTAssertTrue(zoom.contains("navigationTransition(.zoom)"))
        XCTAssertTrue(zoom.contains("if reduceMotion"))
    }

    func testThePresentationsUseTheZoom() throws {
        let pages = try source("App/Features/Pages/ChatView+Pages.swift")
        XCTAssertTrue(pages.contains("CardZoom.animation(reduce: UIAccessibility.isReduceMotionEnabled, closing: false)"))
        XCTAssertTrue(pages.contains("CardZoom.animation(reduce: UIAccessibility.isReduceMotionEnabled, closing: true)"))
        XCTAssertTrue(pages.contains(".modifier(CardZoomAppear())"))

        let chat = try source("App/ChatView.swift")
        XCTAssertTrue(chat.contains("RecordCardSheet(start: item)"))
        XCTAssertTrue(chat.contains(".modifier(CardZoomAppear())"))
        XCTAssertTrue(chat.contains(".modifier(CardZoomNavigation())"))

        for path in ["App/Profile/ThreadFilesView.swift", "App/Desktop/GroupPanelLibrary.swift", "App/Desktop/BotPanelFiles.swift", "App/Cards/PagePublishCardView.swift"] {
            let file = try source(path)
            XCTAssertTrue(file.contains(".modifier(CardZoomAppear())"), path)
            XCTAssertTrue(file.contains(".modifier(CardZoomNavigation())"), path)
        }

        let phone = try source("App/Profile/BotPanelPhone.swift")
        XCTAssertTrue(phone.contains(".modifier(CardZoomAppear())"))
        XCTAssertTrue(phone.contains(".modifier(CardZoomNavigation())"))
        let desktop = try source("App/Desktop/DesktopBotProfileHost.swift")
        XCTAssertTrue(desktop.contains(".modifier(CardZoomAppear())"))
        XCTAssertTrue(desktop.contains(".modifier(CardZoomNavigation())"))
    }

    func testTheBotPagePopInStays() throws {
        let page = try source("App/Profile/BotProfilePage.swift")
        XCTAssertTrue(page.contains("OpenMotion.pageZoom"))
    }
}
