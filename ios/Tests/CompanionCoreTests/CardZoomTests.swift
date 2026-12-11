import XCTest

/// The SwiftUI views live in the app target. These checks cover the wiring
/// from the opener to the presentation and the shared Reduce Motion path.
final class CardZoomTests: XCTestCase {
    private func source(_ path: String) throws -> String {
        let ios = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        return try String(contentsOf: ios.appendingPathComponent(path), encoding: .utf8)
    }

    func testCardZoomRespectsReduceMotion() throws {
        let zoom = try source("App/CardZoom.swift")
        // The opacity transition needs a non-nil animation under Reduce Motion.
        XCTAssertTrue(zoom.contains("if reduce { return .linear(duration: closeDuration) }"))
        XCTAssertTrue(zoom.contains("static let openDuration = 0.20"))
        XCTAssertTrue(zoom.contains("static let closeDuration = 0.12"))
        XCTAssertTrue(zoom.contains(".scale(scale: 0.86)"))
        XCTAssertTrue(zoom.contains(".scale(scale: 0.92)"))
        XCTAssertTrue(zoom.contains("if reduce { return .opacity }"))
        XCTAssertTrue(zoom.contains("!reduceMotion, let sourceID"))
        // SwiftUI requires the same source ID and namespace on both sides.
        XCTAssertTrue(zoom.contains("#available(iOS 18, *)"))
        XCTAssertTrue(zoom.contains("matchedTransitionSource(id: sourceID, in: namespace)"))
        XCTAssertTrue(zoom.contains("navigationTransition(.zoom(sourceID: sourceID, in: namespace))"))
    }

    func testThePresentationsUseTheZoom() throws {
        let pages = try source("App/Features/Pages/ChatView+Pages.swift")
        XCTAssertTrue(pages.contains("CardZoom.animation(reduce: UIAccessibility.isReduceMotionEnabled, closing: false)"))
        XCTAssertTrue(pages.contains("CardZoom.animation(reduce: UIAccessibility.isReduceMotionEnabled, closing: true)"))
        XCTAssertTrue(pages.contains(".modifier(CardZoomAppear())"))

        // Match the transcript source by the tapped message, including when the record appears twice.
        let chat = try source("App/ChatView.swift")
        XCTAssertTrue(chat.contains("RecordCardSheet(start: item)"))
        XCTAssertTrue(chat.contains("CardZoomNavigation(sourceID: item.sourceMessageID, namespace: recordZoom)"))
        XCTAssertTrue(try source("App/Features/Chat/ChatLinks.swift").contains("sourceMessageID: message.id"))
        XCTAssertTrue(try source("App/Features/Chat/TextBubble.swift").contains("RecordLinks.prefix) ? message.id"))

        for path in ["App/Profile/ThreadFilesView.swift", "App/Desktop/GroupPanelLibrary.swift", "App/Desktop/BotPanelFiles.swift"] {
            let file = try source(path)
            XCTAssertTrue(file.contains("CardZoomSource(sourceID: entry.id, namespace: pageZoom)"), path)
            XCTAssertTrue(file.contains("CardZoomNavigation(sourceID: LibraryEntry.page(page).id, namespace: pageZoom)"), path)
        }
        let card = try source("App/Cards/PagePublishCardView.swift")
        XCTAssertTrue(card.contains("CardZoomSource(sourceID: ref.pageId, namespace: pageZoom)"))
        XCTAssertTrue(card.contains("CardZoomNavigation(sourceID: ref.pageId, namespace: pageZoom)"))

        let phone = try source("App/Profile/BotPanelPhone.swift")
        XCTAssertTrue(phone.contains("CardZoomSource(sourceID: \"edit\", namespace: profileZoom)"))
        XCTAssertTrue(phone.contains("CardZoomNavigation(sourceID: sourceID, namespace: profileZoom)"))
    }

    func testTheBotPagePopInStays() throws {
        let page = try source("App/Profile/BotProfilePage.swift")
        XCTAssertTrue(page.contains("OpenMotion.pageZoom"))
        // The desktop host replaces its root view, so it keeps the in-place pop.
        let desktop = try source("App/Desktop/DesktopBotProfileHost.swift")
        XCTAssertFalse(desktop.contains("CardZoomNavigation"))
    }
}
