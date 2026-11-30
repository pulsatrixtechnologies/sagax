// #5487 / M-20261127-178 (phone lot of #5476 / PR #5484): every expert of a
// Heavy run is the conversation's bot, duplicated, drawn as the chat header
// draws it (`ChatAvatarView` / `BotMascotView` with the bot unchanged) in the
// row and in the Thoughts sheet. Never a colour per expert, an owl or a
// generic shape. Since #5695 the row divides the mascot instead of orbiting it
// (D-20261126-022), which is checked here too. The views live in the app target, so these checks read its
// sources, as BotProfileAppearanceRowTests and ModeMenuCascadeLayoutTests do.
import Foundation
import XCTest

final class HeavyExpertsMascotTests: XCTestCase {
    private func source(_ path: String) throws -> String {
        let ios = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        return try String(contentsOf: ios.appendingPathComponent(path), encoding: .utf8)
    }

    func testHeavyRowNeverGivesExpertsTheirOwnColourOrOwl() throws {
        let row = try source("App/Features/Chat/HeavyTeamRowView.swift")
        // the old AGENT_COLORS pile is gone (desktop removed it in #5484)
        XCTAssertFalse(row.contains("expertColors"), "no colour per expert")
        XCTAssertFalse(row.contains("AGENT_COLORS"), "no cite of the desktop's retired AGENT_COLORS")
        XCTAssertFalse(row.contains("OwlMascotView"), "experts are never an owl of their own")
        // every expert is the conversation as the header draws it
        XCTAssertTrue(row.contains("ExpertAvatarView") || row.contains("ChatAvatarView(chat:"), "experts use the conversation avatar")
        XCTAssertTrue(row.contains("struct ExpertAvatarView") || row.contains("ChatAvatarView(chat: chat"), "one expert avatar shared by the row and Thoughts")
    }

    func testHeavyThoughtsSheetDrawsTheConversationAvatarPerExpert() throws {
        let row = try source("App/Features/Chat/HeavyTeamRowView.swift")
        // Thoughts used to paint OwlMascotView(color: expertColors[index]) in each section header
        let thoughts = try XCTUnwrap(
            row.range(of: "struct HeavyThoughtsSheet"),
            "HeavyThoughtsSheet is gone"
        )
        let sheet = String(row[thoughts.lowerBound...])
        XCTAssertFalse(sheet.contains("OwlMascotView"), "Thoughts never draws an owl per expert")
        XCTAssertFalse(sheet.contains("expertColors"), "Thoughts never paints a colour per expert")
        // the sheet receives the conversation so each expert is that bot
        XCTAssertTrue(sheet.contains("let chat: Chat") || sheet.contains("var chat: Chat"), "Thoughts gets the conversation")
        XCTAssertTrue(
            sheet.contains("ExpertAvatarView") || sheet.contains("ChatAvatarView(chat:"),
            "each expert in Thoughts is the conversation avatar"
        )
        // the row opens the sheet with the same chat
        XCTAssertTrue(row.contains("HeavyThoughtsSheet(line: line, chat:"), "the row passes chat into Thoughts")
    }

    func testTheRowDividesInsteadOfOrbitingAndItsExpertsStayTheConversationAvatar() throws {
        let row = try source("App/Features/Chat/HeavyTeamRowView.swift")
        // #5695: the desktop's orbit is gone (D-20261126-022), the phone divides like it does
        XCTAssertFalse(row.contains("HeavyOrbitView"), "the phone draws the division, not the orbit")
        XCTAssertFalse(row.contains("heavy-orbit"), "the orbit's ids are gone with it")
        XCTAssertTrue(row.contains("HeavyDivisionView("), "the row draws the cell division")
        let division = try XCTUnwrap(row.range(of: "struct ExpertsDivisionView"), "ExpertsDivisionView is gone")
        let body = String(row[division.lowerBound...])
        // the pile used to be OwlMascotView(color: expertColors[index])
        XCTAssertFalse(body.contains("OwlMascotView"), "the experts are never owls of their own")
        XCTAssertFalse(body.contains("expertColors"), "the experts never take a colour of their own")
        XCTAssertTrue(body.contains("ExpertAvatarView"), "the pile is the conversation avatar once per expert")
    }

    func testTheDivisionDrawsTheBotItselfAndNeverAColourPerExpert() throws {
        let file = try source("App/Features/Chat/HeavyDivisionView.swift")
        XCTAssertTrue(file.contains("ShapeEngineStill.of"), "the cells are drawn from the bot's own body")
        XCTAssertFalse(file.contains("expertColors"), "no colour per expert in the cells (M-20261127-178)")
        XCTAssertFalse(file.contains("MascotShape.hex("), "a cell never picks a colour by expert")
        XCTAssertTrue(file.contains("D-20261126-037"), "a character or a photo divides as a round in its colour")
        XCTAssertTrue(file.contains("HeavyDivisionSim"), "the motion is the desktop's numbers")
    }

    func testHeavyGalleryUsesTheRealRowAndNoExpertColourPile() throws {
        let gallery = try source("App/Mascots/HeavyTeamGallery.swift")
        XCTAssertTrue(gallery.contains("HeavyTeamRowView(line:"), "gallery draws the real row")
        XCTAssertFalse(gallery.contains("expertColors"), "gallery invents no colour pile")
        XCTAssertFalse(gallery.contains("OwlMascotView"), "gallery invents no owl per expert")
        XCTAssertFalse(gallery.contains("AGENT_COLORS"), "gallery does not cite AGENT_COLORS")
    }

    func testTheGalleryTitlesSayTheDivisionNotTheOrbit() throws {
        let gallery = try source("App/Mascots/HeavyTeamGallery.swift")
        // the orbit's words: its critique lines between the experts and their merge into the bot (D-20261126-022)
        for word in ["merged into the bot", "Critique · lines", "orbit", "Orbit"] {
            XCTAssertFalse(gallery.contains(word), "the gallery still says the orbit's \(word)")
        }
        XCTAssertTrue(gallery.contains("the bot divides into its experts"), "the live row is titled by its division")
        // a character bot divides too (D-20261126-037): the captures show one
        XCTAssertTrue(gallery.contains(#"{"character":"shiba"}"#), "the gallery has a character bot")
        let gate = try source("App/Mascots/MascotGalleryView.swift")
        XCTAssertTrue(gate.contains(#""heavy-character""#), "`-mascotGallery heavy-character` opens it")
    }

    func testTheRowHasTheDesktopsPileRingPreviewBorderAndRefusals() throws {
        let row = try source("App/Features/Chat/HeavyTeamRowView.swift")
        // the desktop's AgentAvatars: `rounded-full bg-app ring-2 ring-app`, in the ground the division's cells are cut from
        XCTAssertTrue(row.contains(".background(Circle().fill(HeavyDivisionView.surface).padding(-heavyPileRing))"),
                      "each avatar of the pile is cut out of the one before it")
        XCTAssertTrue(row.contains("private let heavyPileRing = CGFloat(HeavyDivisionPaint.ring)"), "two points, the desktop's ring-2")
        // the avatars pile at the step the division's cells end at, so the swap from cells to avatars never moves them
        XCTAssertTrue(row.contains("HStack(spacing: CGFloat(divisionGeometry(Double(heavyAvatarSize)).stack) - heavyAvatarSize)"))
        XCTAssertFalse(row.contains("HStack(spacing: -6)"), "-6 of 18 is not the desktop's 6 of 22")
        // the desktop's `border-l border-hairline/60 pl-3` beside the live lines, `ml-1.5` before it
        XCTAssertTrue(row.contains("Rectangle().fill(Theme.hairline.opacity(0.6)).frame(width: 1)"), "the preview's left border")
        XCTAssertTrue(row.contains(#"accessibilityIdentifier("heavy-preview")"#))
        // M-20261123-040: a sentence per seat that refused, under the header (the desktop's data-heavy-refusals)
        XCTAssertTrue(row.contains("line.refusals"), "the row reads the refusals")
        XCTAssertTrue(row.contains(#"accessibilityIdentifier("heavy-refusals")"#))
        XCTAssertTrue(row.contains("refused: \\(cause)\\(code). \\(expert) went on with"), "the desktop's heavy.refusal.replaced")
        XCTAssertTrue(row.contains("No other model was free, so \\(expert) left the team."), "the desktop's heavy.refusal.left")
    }
}
