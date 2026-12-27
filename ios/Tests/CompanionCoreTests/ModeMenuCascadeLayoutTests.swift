// #5338 / #5610: on iPhone and iPad the composer's mode menu keeps its root
// on screen; Custom and Effort open as the system's nested menus, never as a
// page that replaces the menu with a back row (docs/model-modes.md).
import Foundation
import XCTest
import CompanionCore

final class ModeMenuCascadeLayoutTests: XCTestCase {
    private func source(_ path: String) throws -> String {
        let ios = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        return try String(contentsOf: ios.appendingPathComponent(path), encoding: .utf8)
    }

    private func member(_ text: String, from start: String) throws -> String {
        let begin = try XCTUnwrap(text.range(of: start), "\(start) is gone")
        let rest = text[begin.upperBound...]
        let end = ["\n    private var ", "\n    private func ", "\n    @ViewBuilder\n    private var ", "\n    // MARK: "]
            .compactMap { rest.range(of: $0)?.lowerBound }.min() ?? rest.endIndex
        return String(rest[..<end])
    }

    /// #5610: iPhone modes page matches DesktopModelMenu (Custom + Effort).
    func testPhoneModeMenuUsesNestedMenusNotReplacedPages() throws {
        let sheet = try source("App/Features/Chat/ModelMenuSheet.swift")
        let modes = try member(sheet, from: "private var modes: some View {")
        XCTAssertTrue(modes.contains("ComposerCascadeReasoning"), "Effort opens as a nested menu")
        XCTAssertTrue(modes.contains("ComposerCascadeAllModels"), "Custom opens as a nested menu")
        XCTAssertTrue(modes.contains("Text(\"model.mode.custom.name\")"), "Custom row, not All models, and it reads the desktop's own key")
        XCTAssertTrue(modes.contains("Text(\"Effort\")") || modes.contains("\"Effort\""), "Effort, one name")
        XCTAssertFalse(modes.contains("Text(\"All models\")"), "no All models row on the modes root")
        XCTAssertFalse(modes.contains("Text(\"Reasoning\")"), "no Reasoning label on the modes root")
        XCTAssertFalse(modes.contains("Text(\"Build\")") || modes.contains("\"Build\""), "Build is no mode")
        XCTAssertTrue(modes.contains("onManage"), "Manage models under Custom")
        XCTAssertFalse(modes.contains("panel = .reasoning"), "Effort must not replace the menu")
        XCTAssertFalse(modes.contains("panel = .providers"), "Custom must not replace the menu")
        XCTAssertFalse(modes.contains("pageButton"), "the cascade rows are menus, not page buttons")
        // Custom before Effort (DesktopModelMenu / ModeMenu.tsx order)
        let customAt = try XCTUnwrap(modes.range(of: "ComposerCascadeAllModels")?.lowerBound)
        let effortAt = try XCTUnwrap(modes.range(of: "ComposerCascadeReasoning")?.lowerBound)
        XCTAssertLessThan(customAt, effortAt, "Custom then Effort")
        // the composer path no longer swaps the whole list for a back panel
        let menu = try member(sheet, from: "private var menu: some View {")
        XCTAssertFalse(menu.contains("ComposerMenuPanel"), "no replaced-page panel in the composer menu")
        XCTAssertFalse(menu.contains("panel != .root"), "the root modes stay on screen")
    }

    func testIPadModeMenuUsesNestedMenusNotReplacedPages() throws {
        let desktop = try source("App/Desktop/DesktopModelMenu.swift")
        let body = try member(desktop, from: "var body: some View {")
        XCTAssertTrue(body.contains("modesPage") || desktop.contains("ComposerCascadeAllModels"))
        XCTAssertFalse(body.contains("panel == .root"), "no panel switch that hides the modes")
        XCTAssertFalse(body.contains("ComposerMenuPanel"), "no replaced-page panel on iPad")
        let modes = try member(desktop, from: "private var modesPage: some View {")
        XCTAssertTrue(modes.contains("ComposerCascadeReasoning"), "Effort opens as a nested menu")
        XCTAssertTrue(modes.contains("ComposerCascadeAllModels"), "Custom opens as a nested menu")
        XCTAssertTrue(modes.contains("Text(\"model.mode.custom.name\")"), "iPad Custom row reads the desktop's own key too")
        XCTAssertTrue(modes.contains("Text(\"Effort\")") || modes.contains("\"Effort\""), "Effort, one name")
        XCTAssertFalse(modes.contains("Text(\"All models\")"), "no All models row on the root")
        XCTAssertFalse(modes.contains("Text(\"Providers\")"), "no Providers footer")
        XCTAssertFalse(modes.contains("panel = .reasoning"))
        XCTAssertFalse(modes.contains("panel = .providers"))
        XCTAssertTrue(desktop.contains("static let width: CGFloat = 280"), "MODE_MENU_WIDTH")
    }

    func testCascadeShellLivesBesideTheSharedChrome() throws {
        let chrome = try source("App/Features/Chat/ModelMenuChrome.swift")
        XCTAssertTrue(chrome.contains("struct ComposerCascadeAllModels"), "one shell for Custom on phone and iPad")
        XCTAssertTrue(chrome.contains("struct ComposerCascadeReasoning"), "one shell for Effort on phone and iPad")
        XCTAssertTrue(chrome.contains("Menu {"), "the system's nested menus")
        XCTAssertTrue(chrome.contains("onManage"), "Manage models under Custom")
        // a provider with one account skips the account level
        XCTAssertTrue(chrome.contains("ComposerModes.open"), "single-account providers open on their models")
    }

    /// #6163: the menu opens beside the control that opened it. A chip in the
    /// chat column is not drawn at the top leading edge, over the sidebar.
    func testModeMenuOpensBesideTheControlNotOverTheSidebar() throws {
        let menu = CGSize(width: 280, height: 360)
        let bounds = CGSize(width: 1024, height: 768)
        let chip = CGRect(x: 420, y: 700, width: 88, height: 28)
        let origin = ModelMenuPlacement.origin(anchor: chip, menu: menu, bounds: bounds, sidebar: 280)
        XCTAssertGreaterThan(origin.x, 280, "past the sidebar")
        XCTAssertEqual(origin.x, 420, accuracy: 1)
        XCTAssertLessThan(origin.y + menu.height, chip.minY, "above the chip")
        XCTAssertGreaterThan(origin.y, 8)
        let row = CGRect(x: 760, y: 180, width: 160, height: 28)
        let beside = ModelMenuPlacement.origin(anchor: row, menu: menu, bounds: bounds, sidebar: 280)
        XCTAssertEqual(beside.x, 736, accuracy: 1, "kept inside the window, still beside the row")
        XCTAssertGreaterThan(beside.x, 280)
        XCTAssertGreaterThan(beside.y, row.maxY - 1, "a row in the top half opens the menu under it")
        let capture = ModelMenuPlacement.origin(anchor: .zero, menu: menu, bounds: bounds, sidebar: 280)
        XCTAssertGreaterThanOrEqual(capture.x, 280)
        XCTAssertNotEqual(capture, CGPoint(x: 24, y: 96))
        let shell = try source("App/Desktop/DesktopShell.swift")
        XCTAssertTrue(shell.contains("ModelMenuPlacement.origin("), "the shell uses the placement")
        XCTAssertFalse(shell.contains(".padding(.top, 96)"), "no longer pinned over the sidebar")
        XCTAssertTrue(shell.contains("openModelMenu(fromChat: true, anchor: .zero)"), "a capture with no tap is the chat menu")
        XCTAssertTrue(shell.contains("let manage: (() -> Void)? = model.modelPickerFromChat ?"), "Manage models only from the chat")
        let desktopMenu = try source("App/Desktop/DesktopModelMenu.swift")
        XCTAssertTrue(desktopMenu.contains("var openProviders: (() -> Void)? = nil"))
        XCTAssertTrue(desktopMenu.contains("onManage: openProviders.map"))
        XCTAssertFalse(desktopMenu.contains("openProviders()"))
        XCTAssertTrue(try source("App/Desktop/BotPanelSettings.swift").contains("openModelMenu(fromChat: false"))
        XCTAssertTrue(try source("App/Desktop/PersonaPagesModelTools.swift").contains("openModelMenu(fromChat: false"))
        let sheet = try source("App/Features/Chat/ModelMenuSheet.swift")
        XCTAssertTrue(sheet.contains("if manages, ParityLaunch.current != nil, UserDefaults.standard.bool(forKey: \"parityModelsPage\") { showingModels = true }"))
    }

    /// #5529: the iPad composer chip opens DesktopModelMenu (280 px), not the
    /// phone ModelMenuSheet and not the retired 880 pt DesktopModelPicker.
    func testIPadComposerChipOpensDesktopModeMenu() throws {
        let composer = try source("App/Desktop/DesktopComposer.swift")
        let chip = try member(composer, from: "private var modelChip: some View {")
        // The chip passes its own frame (#6163). `openModel()` was the same
        // opener before the frame existed; the call still reaches the shell menu.
        XCTAssertTrue(chip.contains("openModel(modelChipFrame)"), "chip opens the shell's mode menu beside itself")
        let chat = try source("App/Desktop/DesktopChat.swift")
        XCTAssertTrue(chat.contains("openModelMenu(fromChat: true, anchor:"), "the chip's opener is the shell menu")
        XCTAssertFalse(chip.contains("ModelMenuSheet"), "phone sheet stays off the iPad chip")
        XCTAssertFalse(chip.contains("modelMenuOpen"), "no local sheet state")
        let shell = try source("App/Desktop/DesktopShell.swift")
        XCTAssertTrue(shell.contains("DesktopModelMenu("), "shell hosts the 280 px menu")
        XCTAssertFalse(shell.contains("DesktopModelPicker("), "old dialog is gone from the shell")
    }

    /// #5610 captures: `-model-menu-open` shows the mode sheet (Custom, Effort)
    /// with no tap. `-open-first` retries until the roster push sticks (#5608).
    func testModelMenuPreviewOpensWithoutATap() throws {
        let chat = try source("App/ChatView.swift")
        XCTAssertTrue(chat.contains("-model-menu-open"), "launch argument")
        XCTAssertTrue(chat.contains("showingModelMenu = true"), "the sheet opens")
        XCTAssertTrue(chat.contains("ModelMenuSheet("), "the phone mode sheet")
        let list = try source("App/ChatListView.swift")
        XCTAssertTrue(previewAsksToOpenChat(["-model-menu-open"]))
        XCTAssertTrue(list.contains("previewAsksToOpenChat(arguments)"))
        XCTAssertTrue(list.contains("100_000_000"), "open-first retries while the roster is empty")
        let shell = try source("App/Desktop/DesktopShell.swift")
        XCTAssertTrue(shell.contains("-model-menu-open"), "iPad uses the same argument")
        XCTAssertTrue(shell.contains("modelPickerOpen = true"), "the 280 pt menu opens")
        let catalog = try source("App/Localizable.xcstrings")
        // The mode row carries the desktop's own words, French included
        // (ios/parity/desktop-wording.json, checked by src/components/ios-desktop-wording.test.ts).
        let modeKey = try XCTUnwrap(catalog.range(of: "\"model.mode.custom.name\": {"))
        XCTAssertTrue(String(catalog[modeKey.lowerBound...].prefix(460)).contains("\"value\": \"Custom\""),
                      "the mode row says what model.mode.custom.name says, French included")
        let shared = try XCTUnwrap(catalog.range(of: "\n    \"Custom\": {\n"))
        XCTAssertTrue(String(catalog[shared.lowerBound...].prefix(460)).contains("\"value\": \"Sur mesure\""),
                      "the bot wizard's Custom keeps its own French word")
    }
    /// D-20261202-012: the iPhone has no mode chip under (or in) the
    /// capsule; the + menu's Model row holds it, as the desktop's + menu
    /// does at phone width (ComposerControls.tsx `ComposerModelRow`), and
    /// opens the mode sheet. Build stays out of ComposerModes.
    func testIPhonePlusSheetModelRowOpensTheModeSheetAndNoChipSitsUnderTheCapsule() throws {
        let composer = try source("App/Features/Chat/ChatComposer.swift")
        XCTAssertFalse(composer.contains("composerModeChip"), "no chip under the capsule")
        XCTAssertFalse(composer.contains("composer-model-chip"), "no chip under the capsule")
        let plus = try source("App/Features/Chat/PlusActions.swift")
        let row = try member(plus, from: "var plusModelRow: some View {")
        XCTAssertTrue(row.contains("showingModelMenu = true"), "the row opens the phone mode sheet")
        XCTAssertTrue(row.contains("Text(\"Model\")"), "the desktop's composer.plus.model")
        XCTAssertTrue(row.contains("Text(\"Model: \\(label)\")"), "the desktop's composer.plus.modelAria")
        XCTAssertTrue(row.contains("\"plus-model\""), "stable accessibility id")
        XCTAssertTrue(row.contains("Text(verbatim: label)"), "the choice, on the row's grey line")
        XCTAssertFalse(row.contains("Build"), "Build stays off the row")
        let list = try member(plus, from: "var plusActionList: some View {")
        let rows = try XCTUnwrap(list.range(of: "plusRows(kept.filter { PlusMenuGroups.isAttachment"))
        let model = try XCTUnwrap(list.range(of: "plusModelRow"))
        XCTAssertLessThan(rows.lowerBound, model.lowerBound, "the Model row follows the attachments, in sight when the menu opens")
        let chat = try source("App/ChatView.swift")
        XCTAssertTrue(chat.contains("ModelMenuSheet(bot: bot, close: { showingModelMenu = false }, manages: true)"))
        let modes = try source("Sources/CompanionCore/ComposerModes.swift")
        XCTAssertFalse(modes.contains("case build"), "Build is no mode")
        // one rule names the model choice: the row and the iPad chip ask the
        // same loader, which reads the same function as the Custom row
        XCTAssertTrue(modes.contains("func composerLabel(of selection: ModelSelection, instances: [Instance])"), "shared label rule")
        XCTAssertFalse(modes.contains("pinnedChipLabel"), "no second rule for a model picked by hand")
        let loader = try member(try source("App/Session.swift"), from: "func composerModelLabel(for bot: Bot")
        XCTAssertTrue(loader.contains("ComposerModes.composerLabel(of: selection, instances: instances)"))
        XCTAssertTrue(loader.contains("canEditBotField(bot, \"modelSelection\")"), "hidden only from a person who cannot change the model")
        let desktop = try source("App/Desktop/DesktopComposer.swift")
        for (name, text) in [("the + sheet's Model row", composer), ("the iPad chip", desktop)] {
            XCTAssertTrue(text.contains("session.composerModelLabel(for:"), "\(name) asks the shared loader")
            XCTAssertFalse(text.contains("ComposerModes.chipLabel"), "\(name) holds no copy of the rule")
            XCTAssertFalse(text.contains("models.options.first"), "\(name) reads no catalog of its own")
        }
        XCTAssertTrue(previewAsksToOpenChat(["-open-first"]))
    }

    /// Manage models closes Custom in the chat's own menu alone, as on the
    /// desktop (ModelPicker.tsx sets `onManage` for the chat bar's menu, not
    /// for the Models table's nor the bot profile's). The Models table opens
    /// this same sheet from inside the page the row leads to: offered there,
    /// the row would open that page over itself, without end on iPhone.
    func testManageModelsIsOfferedByTheChatMenuAlone() throws {
        let sheet = try source("App/Features/Chat/ModelMenuSheet.swift")
        XCTAssertTrue(sheet.contains("var manages = false"), "left out unless the caller is the chat")
        XCTAssertTrue(sheet.contains("onManage: manages ? { showingModels = true } : nil"), "no row where it is not asked")
        XCTAssertFalse(sheet.contains("onManage: { showingModels = true }"), "never offered on every surface")
        let callers = [
            "App/ChatView.swift": true,
            "App/Desktop/DesktopSettingsPages.swift": false,
            "App/Profile/BotPanelPhonePages.swift": false,
            "App/Cards/AccessCardView.swift": false,
            "App/Features/Sidebar/BulkEditBotsSheet.swift": false,
        ]
        for (path, manages) in callers {
            let text = try source(path)
            XCTAssertTrue(text.contains("ModelMenuSheet("), "\(path) opens the model sheet")
            XCTAssertEqual(text.contains("manages: true"), manages, "\(path)")
        }
        let table = try source("App/Desktop/DesktopSettingsPages.swift")
        XCTAssertTrue(table.contains("ModelMenuSheet(bot: bot, close: { editing = nil })"), "the Models table's menu, without Manage models")
    }

    /// M-20261130-015: the Effort row's value and the hand-back rule live
    /// once in ComposerModes.Reasoning, read by both menus.
    func testBothMenusReadTheOneEffortRule() throws {
        for path in ["App/Features/Chat/ModelMenuSheet.swift", "App/Desktop/DesktopModelMenu.swift"] {
            let menu = try source(path)
            XCTAssertTrue(menu.contains("levelRow.trailing(automatic:"), path)
            XCTAssertTrue(menu.contains("levelRow.picking("), path)
            XCTAssertFalse(menu.contains("func effortTrailing"), path)
            XCTAssertTrue(menu.contains("EffortImposedReason(active: levelRow.disabled)"), "\(path): a forced mode says why")
        }
    }
}
