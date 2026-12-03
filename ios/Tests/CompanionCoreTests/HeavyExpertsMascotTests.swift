// #5487 / M-20261127-178 (phone lot of #5476 / PR #5484): every expert of a
// Heavy run is the conversation's bot, duplicated, drawn as the chat header
// draws it (`ChatAvatarView` / `BotMascotView` with the bot unchanged) in the
// row and in the Thoughts sheet. Never a colour per expert, an owl or a
// generic shape. Since #5695 the row divides the mascot instead of orbiting it
// (D-20261126-022), which is checked here too. The views live in the app target, so these checks read its
// sources, as BotProfileAppearanceRowTests and ModeMenuCascadeLayoutTests do.
import Foundation
import XCTest
@testable import CompanionCore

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

    func testThePileDrawsEveryDiscUnderEveryAvatarSoEachExpertIsWhole() throws {
        let row = try source("App/Features/Chat/HeavyTeamRowView.swift")
        let start = try XCTUnwrap(row.range(of: "private var expertPile: some View"), "the pile is gone")
        let end = try XCTUnwrap(row.range(of: "struct HeavyTeamRowView", range: start.upperBound..<row.endIndex))
        let pile = String(row[start.lowerBound..<end.lowerBound])
        // the desktop's AgentAvatars: `rounded-full bg-app ring-2 ring-app`, in the ground the division's cells are cut from
        let disc = "Circle().fill(HeavyDivisionView.surface).padding(-heavyPileRing)"
        XCTAssertTrue(row.contains("private let heavyPileRing = CGFloat(HeavyDivisionPaint.ring)"), "two points, the desktop's ring-2")
        // the desktop's avatar is positioned: the page paints every disc, then every avatar, so no disc covers the expert
        // before it. A disc drawn with its own avatar cut the one before it (26 px of 32 at 3x, review 2 of PR #5767).
        XCTAssertTrue(pile.contains("ZStack(alignment: .leading)"), "the discs and the avatars are two layers")
        let discs = try XCTUnwrap(pile.range(of: disc), "the discs' layer")
        let avatars = try XCTUnwrap(pile.range(of: "ExpertAvatarView(chat: chat, size: heavyAvatarSize"), "the avatars' layer")
        XCTAssertLessThan(discs.lowerBound, avatars.lowerBound, "every disc is drawn under every avatar")
        XCTAssertEqual(pile.components(separatedBy: disc).count - 1, 1, "one disc per expert, in the discs' layer only")
        let avatarLayer = String(pile[avatars.lowerBound...])
        XCTAssertFalse(avatarLayer.contains(".background("), "no avatar carries a disc that would cover the one before it")
        // both layers are laid out by the same row, so each disc is under its own avatar
        XCTAssertEqual(pile.components(separatedBy: "pileRow {").count - 1, 2, "the discs and the avatars share one row")
        // the avatars pile at the step the division's cells end at, so the swap from cells to avatars never moves them
        XCTAssertTrue(row.contains("HStack(spacing: CGFloat(divisionGeometry(Double(heavyAvatarSize)).stack) - heavyAvatarSize)"))
        XCTAssertFalse(row.contains("HStack(spacing: -6)"), "-6 of 22 is not the step the cells end at")
    }

    func testTheHeaderAndThePreviewSayTheDesktopsWordsInEnglishAndFrench() throws {
        let row = try source("App/Features/Chat/HeavyTeamRowView.swift")
        // the header by the round's kind (the desktop's heavyHeader), never "thinking" while a round runs
        XCTAssertTrue(row.contains("switch line.header(busy: busy)"))
        XCTAssertTrue(row.contains(#"String(localized: "Experts proposing · round \(round) of \(line.maxRounds) · \(elapsed)")"#))
        XCTAssertTrue(row.contains(#"String(localized: "Experts critiquing · round \(round) of \(line.maxRounds) · \(elapsed)")"#))
        // the preview once the team has an expert, a failed one's name dimmed, its words and "Thinking…" dimmed
        XCTAssertTrue(row.contains("if line.showsPreview(busy: busy)"))
        XCTAssertTrue(row.contains(#"expert.status == "failed" ? Theme.textTertiary"#), "a failed expert's name is dimmed")
        XCTAssertTrue(row.contains("expert.previewDimmed ? Theme.textTertiary : Theme.textPrimary"))
        XCTAssertTrue(row.contains("previewText(expert.preview)"))

        // the same words as the desktop's src/locales, byte for byte, in both languages
        let catalogData = try Data(contentsOf: URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("App/Localizable.xcstrings"))
        let catalog = try XCTUnwrap((JSONSerialization.jsonObject(with: catalogData) as? [String: Any])?["strings"] as? [String: Any])
        func phone(_ key: String, _ language: String) -> String? {
            let entry = catalog[key] as? [String: Any]
            let unit = ((entry?["localizations"] as? [String: Any])?[language] as? [String: Any])?["stringUnit"] as? [String: Any]
            return unit?["value"] as? String ?? (language == "en" && entry != nil ? key : nil)
        }
        func desktop(_ language: String) throws -> [String: String] {
            let data = Data(try source("../src/locales/\(language).json").utf8)
            return try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: String])
        }
        // the desktop's placeholders as the phone's catalog writes them
        let round = [("{round}", "%1$lld"), ("{max}", "%2$lld"), ("{elapsed}", "%3$@")]
        let elapsedOnly = [("{elapsed}", "%@")]
        let pairs: [(desktop: String, phone: String, placeholders: [(String, String)])] = [
            ("heavy.runningPropose", "Experts proposing · round %lld of %lld · %@", round),
            ("heavy.runningCritique", "Experts critiquing · round %lld of %lld · %@", round),
            ("heavy.runningRound", "Experts thinking · round %lld of %lld · %@", round),
            ("heavy.running", "Experts thinking · %@", elapsedOnly),
            ("heavy.thought", "Thought for %@", elapsedOnly),
            ("heavy.stopped", "Stopped after %@", elapsedOnly),
            ("heavy.planning", "Leader picking the team · %@", elapsedOnly),
            ("heavy.agent.failedPreview", "%@ · %@", [("{status}", "%@"), ("{said}", "%@")]),
            ("heavy.agent.working", "heavy.agent.working", []),
            ("heavy.agent.failed", "Did not finish", []),
            ("heavy.agent.timeout", "No answer in time", []),
            ("heavy.agent.nothing", "Nothing written", []),
            ("heavy.agent.stopped", "Stopped", []),
        ]
        // the elapsed time is the desktop's formatElapsed in every language: rounds down, "1m 35s", never "26 s"
        XCTAssertEqual(ParallelCardState.elapsed(ms: 25_600), "25s")
        XCTAssertEqual(ParallelCardState.elapsed(ms: 95_000), "1m 35s")
        XCTAssertNil(catalog["%llds"], "no second, rounded and spaced in French, beside the desktop's")
        let rowSource = try source("App/Features/Chat/HeavyTeamRowView.swift")
        XCTAssertFalse(rowSource.contains("thoughtSeconds"))
        XCTAssertTrue(rowSource.contains("ParallelCardState.elapsed(ms: line.thoughtMs("))
        XCTAssertTrue(rowSource.contains("ParallelCardState.elapsed(ms: step.at - line.startedAt)"))
        // The header uses 13-point type with a 20-point line height. The
        // 22-point pile gets 12 points of clearance before the text.
        XCTAssertTrue(rowSource.contains("private let heavyAvatarSize: CGFloat = 22"))
        XCTAssertTrue(rowSource.contains("HStack(alignment: .top, spacing: 8)"))
        XCTAssertTrue(rowSource.contains(".padding(.trailing, 4)"))
        XCTAssertTrue(rowSource.contains("private var headerSize = 13.0"))
        XCTAssertTrue(rowSource.contains("private var headerLineHeight = 20.0"))
        XCTAssertTrue(rowSource.contains(".font(.system(size: headerSize))"))
        XCTAssertEqual(rowSource.components(separatedBy: "width: 132, alignment: .leading").count - 1, 2)
        for language in ["en", "fr"] {
            let words = try desktop(language)
            for pair in pairs {
                var expected = try XCTUnwrap(words[pair.desktop], "\(language) \(pair.desktop)")
                for (from, to) in pair.placeholders { expected = expected.replacingOccurrences(of: from, with: to) }
                XCTAssertEqual(phone(pair.phone, language), expected, "\(language): \(pair.phone) is the desktop's \(pair.desktop)")
            }
        }
    }

    func testTheRowHasTheDesktopsPreviewBorderAndRefusals() throws {
        let row = try source("App/Features/Chat/HeavyTeamRowView.swift")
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
