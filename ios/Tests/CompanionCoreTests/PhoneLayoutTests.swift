// #4041: on the iPhone the bot profile page was wider than the screen
// (the desktop's Appearance rows at their desktop widths widened the
// whole column, cut on both sides), the home's rows scrolled sharp under
// the avatar and the +, and the apps menu was the system's glass menu
// with the list reading through it and "Connect apps" where the desktop
// says "Plugins". The views live in the app target, so these checks read
// its sources, as the other source checks of this package do.
import Foundation
import XCTest

final class PhoneLayoutTests: XCTestCase {
    private func source(_ path: String) throws -> String {
        let ios = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        return try String(contentsOf: ios.appendingPathComponent(path), encoding: .utf8)
    }

    /// The text of one declaration: from `start` to the next top-level `struct` or `extension`.
    private func declaration(_ text: String, from start: String) throws -> String {
        let begin = try XCTUnwrap(text.range(of: start), "\(start) is gone")
        let rest = text[begin.upperBound...]
        let end = ["\nstruct ", "\nextension ", "\nenum ", "\nprivate struct "]
            .compactMap { rest.range(of: $0)?.lowerBound }.min() ?? rest.endIndex
        return String(rest[..<end])
    }

    func testTheProfilePageIsExactlyAsWideAsTheScreen() throws {
        let page = try source("App/Profile/BotProfilePage.swift")
        // the column takes the viewport's width, so no row can widen it
        XCTAssertTrue(page.contains(".frame(width: viewport.size.width)"))
        // the bar condenses once the name passes under its lower edge, both
        // read on screen: the preference from inside the scroll never
        // reached the page, so the bar kept the banner's colour over the content
        XCTAssertTrue(page.contains("let now = nameEdge < barEdge"))
        XCTAssertFalse(page.contains("BotProfileNameEdgeKey"))
    }

    func testTheAppearanceTabsAndResetShareOneRow() throws {
        let pane = try source("App/Desktop/PersonaAppearancePane.swift")
        let tabs = try declaration(pane, from: "private var tabRow:")
        XCTAssertTrue(tabs.contains("HStack(spacing: 2)"))
        XCTAssertTrue(tabs.contains("Tab.allCases.filter"))
        XCTAssertTrue(tabs.contains("Spacer(minLength: 0)"))
        XCTAssertTrue(tabs.contains("opened.restoration(from: current)"))
        XCTAssertFalse(tabs.components(separatedBy: "private func tabName").first!.contains("ScrollView"))
    }

    func testTheHomeHeaderFadeCoversTheHeaderNotOnlyTheStatusBar() throws {
        let theme = try source("App/Theme.swift")
        let fade = try declaration(theme, from: "struct TopScrollEdgeFade: ViewModifier {")
        // the gradient starts at the safe area's top, under the header,
        // and a band of the background fills the status bar above it
        XCTAssertFalse(fade.contains(".ignoresSafeArea(edges: underStatusBar ? .top : [])"))
        XCTAssertTrue(fade.contains("Color.clear.frame(height: 0).background(background.ignoresSafeArea(edges: .top))"))
    }

    func testTheAppsMenuIsOpaqueAndSaysConnectApps() throws {
        let home = try source("App/HomeRoster.swift")
        let button = try declaration(home, from: "struct HomeAppsButton: View {")
        // not the system menu, whose glass let the list read through
        XCTAssertFalse(button.contains("Menu {"))
        let menu = try declaration(home, from: "struct HomeAppsMenu: View {")
        // #4103: the desktop's Plugins window is Connect Apps (#4153), and
        // the phone takes the same name
        XCTAssertTrue(menu.contains("String(localized: \"Connect apps\")"))
        XCTAssertFalse(menu.contains("String(localized: \"Plugins\")"))
        XCTAssertFalse(home.contains("Label(String(localized: \"Connect apps\")"))
        // a dimmed home under an opaque card: the one card both menus share
        XCTAssertTrue(menu.contains("HomeMenuCard("))
        let card = try declaration(home, from: "struct HomeMenuCard<Content: View>: View {")
        XCTAssertTrue(card.contains("Theme.dim"))
        XCTAssertTrue(card.contains(".background(HomeMenuStyle.surface, in:"))
    }

    // #4066: the "+" menu drew over a nearly transparent layer, so the list
    // read through it, and the apps menu carried its own copy of the card.
    func testThePlusMenuIsTheSameOpaqueCardOverTheDimmedHome() throws {
        let home = try source("App/HomeRoster.swift")
        let plus = try declaration(home, from: "struct HomePlusMenu: View {")
        XCTAssertTrue(plus.contains("HomeMenuCard("))
        XCTAssertFalse(plus.contains("Color.black.opacity(0.001)"))
        XCTAssertFalse(plus.contains(".themeGlass("))
        let apps = try declaration(home, from: "struct HomeAppsMenu: View {")
        // one card, one divider: neither menu draws its own
        for menu in [plus, apps] {
            XCTAssertFalse(menu.contains("Theme.dim"))
            XCTAssertFalse(menu.contains("RoundedRectangle(cornerRadius: 24"))
            XCTAssertFalse(menu.contains("Rectangle()\n"))
            XCTAssertTrue(menu.contains("HomeMenuDivider()"))
        }
    }

    // #4437: the working line never draws the bot's words: every text it
    // writes is its own bubble, in the transcript once written.
    func testTheWorkingLineNeverDrawsTheBotsWords() throws {
        let chat = try source("App/ChatView.swift")
        XCTAssertFalse(chat.contains("chat-working-note"))
        XCTAssertFalse(chat.contains("lineNote"))
    }

    // #4066: the answer being written was flat text on the background until
    // it landed in the grey bubble of the settled reply: it grows in that
    // same bubble now, with the same fill, padding and ink.
    func testTheStreamingAnswerGrowsInTheSettledReplysBubble() throws {
        let live = try source("App/Features/Chat/StreamingBubble.swift")
        let settled = try source("App/Features/Chat/TextBubble.swift")
        // one fill for both: the grey, tinted or clear by the two appearance toggles
        XCTAssertTrue(live.contains(".fill(BubbleColor.botReply(desktop: desktop))"))
        XCTAssertTrue(settled.contains("return BubbleColor.botReply(desktop: desktop)"))
        XCTAssertTrue(live.contains("Theme.Chat.bubblePaddingH"))
        XCTAssertTrue(live.contains("BubbleColor.theirsText"))
        XCTAssertFalse(live.contains("Theme.textPrimary)"))
    }
}
