// WP2: the approval dock and the interactive cards, decided as the Electron
// renderer decides them (PendingApproval.tsx, OptionCard.tsx,
// SecretRequestCard.tsx, AccessCard.tsx,
// ParallelTaskCard.tsx, GoalRunCard.tsx, ChatView.tsx ErrorRow), and the
// requests they send.
import Foundation
import XCTest
@testable import CompanionCore

final class CardActionsTests: XCTestCase {
    private func decode<T: Decodable>(_ type: T.Type, _ json: String) throws -> T {
        try JSONDecoder().decode(T.self, from: Data(json.utf8))
    }

    private func ask(
        _ id: String, tool: String, subtitle: String = "", input: String? = nil, extra: String = ""
    ) throws -> Message {
        let inputField = input.map { #","toolInput":\#(String(data: try! JSONEncoder().encode($0), encoding: .utf8)!)"# } ?? ""
        return try decode(Message.self, #"""
        {"id":"m-\#(id)","role":"bot","kind":"options","at":1,
         "card":{"title":"Approve?","subtitle":"\#(subtitle)","options":["Allow","Deny"],
                 "requestId":"\#(id)","tool":"\#(tool)"\#(inputField)\#(extra)}}
        """#)
    }

    func testSharedBotRulesProposal() throws {
        let message = try ask("change", tool: "rules_update", subtitle: "Rules update",
            extra: #","rulesChangeRequest":{"action":"replace","requestedByName":"Alexandria","oldText":"First","text":"Next","set":"Atlas"}"#)
        let card = try XCTUnwrap(message.card)
        XCTAssertTrue(ApprovalDockRules.isProposal(card))
        let detail = try XCTUnwrap(ApprovalHeading.detail(card))
        for word in ["Alexandria", "First", "Next", "Atlas"] { XCTAssertTrue(detail.contains(word)) }
        XCTAssertNotEqual(ApprovalHeading.of(card), .wantsTo(.of(tool: card.tool)))
    }

    func testSkillBatchConfirmsAllActionsAndKeepsIndividualResults() throws {
        let message = try ask("group", tool: "stage_skill", subtitle: "Enable alpha (waiting). Update beta (waiting).",
                              extra: #","skillRequest":{"version":1,"requestId":"group","botId":"b","threadId":"t","stagedId":"a","action":"create","name":"alpha","gist":"Notes","warnings":[],"createdAt":1,"batch":[{"name":"alpha","action":"create"},{"name":"beta","action":"update"}]}"#)
        let pending = try XCTUnwrap(ApprovalDockRules.pendingApprovals([message]).first)
        XCTAssertEqual(ApprovalDockRules.actions(for: pending, ownerOrAdmin: true, hasBot: true).primary, .confirm)
        XCTAssertEqual(ApprovalHeading.of(pending.card), .skillBatch("Approve?"))
        XCTAssertEqual(ApprovalHeading.detail(pending.card), pending.card.subtitle)
        var receipt = pending.card
        receipt.answered = "allow"
        XCTAssertEqual(ApprovalOutcome.of(receipt), .allowed)
    }

    private func text(_ id: String, _ role: Message.Role, _ words: String = "words") throws -> Message {
        try decode(Message.self, #"{"id":"\#(id)","role":"\#(role.rawValue)","kind":"text","at":1,"text":"\#(words)"}"#)
    }

    // MARK: Decoding

    func testDecodesTheDockFieldsOfAnApprovalCard() throws {
        let message = try ask("r1", tool: "Bash", subtitle: "ls", extra: #"""
        ,"allowSession":true,"heldCode":"held.guard","expired":false,"adminApproval":true,
         "toolHints":{"readOnly":true},
         "commandAllowlist":{"command":"ls -la","cwd":"/work","providerInstanceId":"claude"},
         "routineRequest":{"version":1,"operation":{"action":"create","name":"n"},"extra":[1,2]},
         "teamSetupRequest":{"deletion":true,"bots":[]}
        """#)
        let card = try XCTUnwrap(message.card)
        XCTAssertEqual(card.allowSession, true)
        XCTAssertEqual(card.heldCode, "held.guard")
        XCTAssertEqual(card.adminApproval, true)
        XCTAssertEqual(card.toolHints?.readOnly, true)
        XCTAssertEqual(card.commandAllowlist, CommandAllowlistCandidate(command: "ls -la", cwd: "/work", providerInstanceId: "claude"))
        XCTAssertEqual(card.routineRequest?.operation?.action, "create")
        XCTAssertEqual(card.teamSetupRequest?.deletion, true)
        XCTAssertTrue(card.isPending)
        XCTAssertEqual(try JSONDecoder().decode(Message.self, from: JSONEncoder().encode(message)), message)
    }

    func testAnExpiredProposalIsNotPending() throws {
        let card = try XCTUnwrap(try ask("r1", tool: "schedule_routine", extra: #","expired":true"#).card)
        XCTAssertFalse(card.isPending)
        XCTAssertEqual(ApprovalOutcome.of(card), .expired)
    }

    func testASupersededSecretIsNotPending() throws {
        let secret = try decode(SecretRequestCardData.self, #"{"label":"Key","superseded":true}"#)
        XCTAssertFalse(secret.isPending)
        XCTAssertFalse(SecretCardRules.canDismiss(secret))
    }

    // MARK: Risk

    func testRiskFollowsTheDesktopClassifier() {
        XCTAssertEqual(ApprovalRiskClassifier.risk(tool: "Read", input: nil), .read)
        XCTAssertEqual(ApprovalRiskClassifier.risk(tool: "Glob", input: nil), .read)
        XCTAssertEqual(ApprovalRiskClassifier.risk(tool: "Bash", input: "ls"), .execute)
        XCTAssertEqual(ApprovalRiskClassifier.risk(tool: "Write", input: nil), .write)
        XCTAssertEqual(ApprovalRiskClassifier.risk(tool: "mcp__perspicax__cw_psa_schedule_query", input: "{}"), .read)
        XCTAssertEqual(ApprovalRiskClassifier.risk(tool: "mcp__perspicax__cw_psa_tickets_delete", input: nil), .destructive)
        // a generic verb reads the arguments
        XCTAssertEqual(ApprovalRiskClassifier.risk(tool: "mcp__perspicax__cw_psa_write", input: #"{"method":"GET"}"#), .read)
        XCTAssertEqual(ApprovalRiskClassifier.risk(tool: "mcp__perspicax__cw_psa_write", input: #"{"method":"DELETE"}"#), .destructive)
        // annotations win
        XCTAssertEqual(ApprovalRiskClassifier.risk(tool: "mcp__x__do_thing", input: nil, hints: ToolHints(readOnly: true)), .read)
        XCTAssertEqual(ApprovalRiskClassifier.risk(tool: "mcp__x__list_items", input: nil, hints: ToolHints(destructive: true)), .destructive)
        XCTAssertEqual(ApprovalRiskClassifier.risk(tool: "mcp__x__list_items", input: nil, hints: ToolHints(readOnly: false)), .write)
        XCTAssertNil(ApprovalRiskClassifier.risk(tool: "mcp__x__frobnicate", input: nil))
        XCTAssertNil(ApprovalRiskClassifier.risk(tool: nil, input: nil))
    }

    // MARK: Dock

    func testPendingApprovalsAreOpenToolAsksOldestFirst() throws {
        var answered = try ask("old", tool: "Read")
        answered.card?.answered = "allow"
        var question = try ask("q", tool: "Read")
        question.card?.tool = nil
        var waiting = try ask("w", tool: "Read")
        waiting.state = "waiting-on-owner"
        let list = ApprovalDockRules.pendingApprovals([
            answered, try ask("a", tool: "Read"), question, try text("t", .user), waiting, try ask("b", tool: "Bash"),
        ])
        XCTAssertEqual(list.map(\.requestId), ["a", "b"])
        XCTAssertEqual(list[1].tool, "Bash")
    }

    func testAllowAllReadOnlyTakesOnlyPlainReads() throws {
        let list = ApprovalDockRules.pendingApprovals([
            try ask("read", tool: "Read"),
            try ask("glob", tool: "Glob"),
            try ask("bash", tool: "Bash", subtitle: "ls"),
            try ask("admin", tool: "Read", extra: #","adminApproval":true"#),
            try ask("skill", tool: "Read", extra: #","skillRequest":{"version":1,"requestId":"s","botId":"b","threadId":"t","stagedId":"x","action":"create","name":"n","gist":"g","warnings":[],"createdAt":1}"#),
        ])
        XCTAssertEqual(ApprovalDockRules.readOnly(list).map(\.requestId), ["read", "glob"])
    }

    func testTheStepperFollowsTheRequestNotItsPosition() throws {
        let list = ApprovalDockRules.pendingApprovals([try ask("a", tool: "Read"), try ask("b", tool: "Read"), try ask("c", tool: "Read")])
        XCTAssertEqual(ApprovalDockRules.stepperIndex(list, requestId: nil), 0)
        XCTAssertEqual(ApprovalDockRules.stepperIndex(list, requestId: "c"), 2)
        XCTAssertEqual(ApprovalDockRules.stepperIndex(list, requestId: "gone"), 0)
        var parallel = list[0]
        parallel.threadId = "parallel"
        XCTAssertNotEqual(parallel.id, list[0].id)
        XCTAssertEqual(ApprovalDockRules.stepperIndex(list + [parallel], requestId: parallel.id), 3)
        let after = Array(list.dropFirst())
        XCTAssertEqual(ApprovalDockRules.stepperIndex(after, requestId: "c"), 1)
    }

    /// 2026-10-20 (owner): a card with an owner rule offers one Always allow
    /// that keeps that rule in one click, and no older grant beside it.
    func testOwnerRuleIsTheOneAlwaysAllow() throws {
        let pending = try XCTUnwrap(ApprovalDockRules.pendingApprovals([try ask("a", tool: "Bash", extra: #","allowSession":true,"ownerRule":{"description":"Run a command (git)"}"#)]).first)
        let actions = ApprovalDockRules.actions(for: pending, ownerOrAdmin: true, hasBot: true)
        XCTAssertTrue(actions.alwaysAllowRule)
        XCTAssertFalse(actions.alwaysAllowSession)
        XCTAssertFalse(actions.alwaysAllowCommand)
        XCTAssertEqual(ApprovalDockRules.decision(.alwaysAllowRule, for: pending).rule, "allow")
        XCTAssertNil(ApprovalDockRules.decision(.allowOnce, for: pending).rule)
    }

    /// 2026-10-26 (#1065): a file card offers this file and the whole
    /// folder; the folder answer asks the server for the folder rule.
    func testFolderRuleIsASecondAlwaysAllow() throws {
        let pending = try XCTUnwrap(ApprovalDockRules.pendingApprovals([try ask("a", tool: "Read", extra: #","ownerRule":{"description":"Read files (a/b.md)"},"ownerRuleFolder":{"description":"Read files in a and its subfolders"}"#)]).first)
        let actions = ApprovalDockRules.actions(for: pending, ownerOrAdmin: true, hasBot: true)
        XCTAssertTrue(actions.alwaysAllowRule)
        XCTAssertTrue(actions.alwaysAllowFolder)
        let exact = ApprovalDockRules.decision(.alwaysAllowRule, for: pending)
        XCTAssertEqual(exact.rule, "allow")
        XCTAssertNil(exact.ruleScope)
        let folder = ApprovalDockRules.decision(.alwaysAllowFolder, for: pending)
        XCTAssertEqual(folder.rule, "allow")
        XCTAssertEqual(folder.ruleScope, "folder")
        XCTAssertFalse(actions.alwaysAllowFolderWrites)
        let writing = try XCTUnwrap(ApprovalDockRules.pendingApprovals([try ask("w", tool: "Write", extra: #","ownerRule":{"description":"Write files (a/b.md)"},"ownerRuleFolder":{"description":"Write files in a and its subfolders","writes":true}"#)]).first)
        XCTAssertTrue(ApprovalDockRules.actions(for: writing, ownerOrAdmin: true, hasBot: true).alwaysAllowFolderWrites)
        let plain = try XCTUnwrap(ApprovalDockRules.pendingApprovals([try ask("b", tool: "Read", extra: #","ownerRule":{"description":"Read files (a/b.md)"}"#)]).first)
        XCTAssertFalse(ApprovalDockRules.actions(for: plain, ownerOrAdmin: true, hasBot: true).alwaysAllowFolder)
        XCTAssertNil(ApprovalDockRules.decision(.alwaysAllowFolder, for: plain).ruleScope)
    }

    /// #3415: the compact card answers on one row: Deny, Always allow
    /// (on every card that can keep one), Allow once.
    func testTheCompactCardAnswersOnOneRowWithAlwaysAllow() throws {
        let rule = try XCTUnwrap(ApprovalDockRules.pendingApprovals([try ask("a", tool: "Bash", extra: #","ownerRule":{"description":"Run a command (git)"}"#)]).first)
        XCTAssertEqual(ApprovalDockRules.answers(ApprovalDockRules.actions(for: rule, ownerOrAdmin: true, hasBot: true)), [.deny, .alwaysAllowRule, .allowOnce])
        let folder = try XCTUnwrap(ApprovalDockRules.pendingApprovals([try ask("f", tool: "Read", extra: #","ownerRule":{"description":"Read files (a/b.md)"},"ownerRuleFolder":{"description":"Read files in a"}"#)]).first)
        XCTAssertEqual(ApprovalDockRules.answers(ApprovalDockRules.actions(for: folder, ownerOrAdmin: true, hasBot: true)), [.deny, .alwaysAllowRule, .alwaysAllowFolder, .allowOnce])
        let grant = try XCTUnwrap(ApprovalDockRules.pendingApprovals([try ask("g", tool: "message_bot", extra: ##","allowKey":"peer:b2""##)]).first)
        XCTAssertEqual(ApprovalDockRules.answers(ApprovalDockRules.actions(for: grant, ownerOrAdmin: true, hasBot: true)), [.deny, .alwaysAllowTool, .allowOnce])
        let session = try XCTUnwrap(ApprovalDockRules.pendingApprovals([try ask("s", tool: "Read", extra: #","allowSession":true"#)]).first)
        XCTAssertEqual(ApprovalDockRules.answers(ApprovalDockRules.actions(for: session, ownerOrAdmin: true, hasBot: true)), [.deny, .alwaysAllowSession, .allowOnce])
        let admin = try XCTUnwrap(ApprovalDockRules.pendingApprovals([try ask("x", tool: "Bash", extra: #","adminApproval":true"#)]).first)
        XCTAssertEqual(ApprovalDockRules.answers(ApprovalDockRules.actions(for: admin, ownerOrAdmin: false, hasBot: true)), [])
    }

    func testActionsForAProviderAskOfferTheSessionAllow() throws {
        let pending = try XCTUnwrap(ApprovalDockRules.pendingApprovals([try ask("a", tool: "Read", extra: #","allowSession":true"#)]).first)
        let actions = ApprovalDockRules.actions(for: pending, ownerOrAdmin: true, hasBot: true)
        XCTAssertFalse(actions.cancelTurn)
        XCTAssertTrue(actions.alwaysAllowSession)
        XCTAssertFalse(actions.alwaysAllowTool)
        XCTAssertFalse(actions.alwaysAllowCommand)
        XCTAssertEqual(actions.primary, .allowOnce)
        XCTAssertFalse(actions.denyIsCancel)
    }

    func testACommandTheOwnerMayRememberReplacesTheSessionAllow() throws {
        let pending = try XCTUnwrap(ApprovalDockRules.pendingApprovals([try ask("a", tool: "Bash", extra: #"""
        ,"allowSession":true,"commandAllowlist":{"command":"ls","cwd":"/w","providerInstanceId":"claude"}
        """#)]).first)
        let owner = ApprovalDockRules.actions(for: pending, ownerOrAdmin: true, hasBot: true)
        XCTAssertTrue(owner.alwaysAllowCommand)
        XCTAssertFalse(owner.alwaysAllowSession)
        let member = ApprovalDockRules.actions(for: pending, ownerOrAdmin: false, hasBot: true)
        XCTAssertFalse(member.alwaysAllowCommand)
        XCTAssertTrue(member.alwaysAllowSession)
    }

    func testAHarnessGrantKeyOffersAlwaysAllowOnlyWithABot() throws {
        let pending = try XCTUnwrap(ApprovalDockRules.pendingApprovals([try ask("a", tool: "message_bot", extra: ##","allowKey":"peer:b2","allowSession":true"##)]).first)
        XCTAssertTrue(ApprovalDockRules.actions(for: pending, ownerOrAdmin: true, hasBot: true).alwaysAllowTool)
        XCTAssertFalse(ApprovalDockRules.actions(for: pending, ownerOrAdmin: true, hasBot: true).alwaysAllowSession)
        XCTAssertFalse(ApprovalDockRules.actions(for: pending, ownerOrAdmin: true, hasBot: false).alwaysAllowTool)
    }

    /// A routine that gets its bot's saved logins: no Confirm and no Always
    /// allow until the whole request was read, and only that screen sends
    /// the card's print back.
    func testARequestIsReadWholeBeforeItIsConfirmed() throws {
        let print = String(repeating: "a1", count: 32)
        let extra = #","options":["Confirm","Cancel"],"ownerRule":{"tool":"sagax:routine","scope":{},"description":"Create routines"},"routineRequest":{"operation":{"action":"create"},"reviewFirst":true,"shown":""# + print + #""}"#
        let message = try ask("r", tool: "schedule_routine", extra: extra)
        let pending = try XCTUnwrap(ApprovalDockRules.pendingApprovals([message]).first)
        XCTAssertEqual(ApprovalDockRules.answers(ApprovalDockRules.actions(for: pending, ownerOrAdmin: true, hasBot: true)), [.deny, .review])
        XCTAssertNil(ApprovalDockRules.decision(.allowOnce, for: pending).reviewedSha256)
        XCTAssertEqual(ApprovalDockRules.decision(.allowOnce, for: pending, read: true).reviewedSha256, print)
        XCTAssertNil(ApprovalDockRules.decision(.deny, for: pending, read: true).reviewedSha256)
        // surfaces that cannot show it whole offer no answer
        XCTAssertEqual(ChatUpdate.answerOptions(kind: .needsYou, card: message.card), [])
        XCTAssertTrue(try XCTUnwrap(message.card).readBeforeAnswer)
        // every other routine card is confirmed as before
        let plain = try XCTUnwrap(try ask("p", tool: "schedule_routine", extra: #","routineRequest":{"operation":{"action":"create"},"shown":"x"}"#).card)
        XCTAssertNil(plain.reviewPrint)
        XCTAssertFalse(plain.readBeforeAnswer)
    }

    /// A card whose words become the person's with their yes: the dock and the
    /// watch have it whole and say so; a small place that does not opens the
    /// chat, and one that has room for all of it answers.
    func testAnAnswerSaysHowMuchOfTheCardWasShown() throws {
        let message = try ask("w", tool: "agents__sagax_act", subtitle: "Nimbus · Tidy up", extra: #","wholeText":15"#)
        let card = try XCTUnwrap(message.card)
        XCTAssertEqual(card.wholeText, 15)
        let pending = try XCTUnwrap(ApprovalDockRules.pendingApprovals([message]).first)
        XCTAssertEqual(ApprovalDockRules.decision(.allowOnce, for: pending).shown, 15)
        XCTAssertEqual(ApprovalDockRules.decision(.alwaysAllowRule, for: pending).shown, 15)
        XCTAssertNil(ApprovalDockRules.decision(.deny, for: pending).shown)
        XCTAssertNil(ApprovalDockRules.decision(.alwaysAllowRule, for: pending, whole: false).shown, "the watch, under a notification")
        XCTAssertFalse(ApprovalDockRules.answers(ApprovalDockRules.actions(for: pending, ownerOrAdmin: true, hasBot: true)).contains(.review), "no press more in the chat")
        // widgets, the lock screen, the car and a call
        XCTAssertTrue(card.readBeforeAnswer)
        XCTAssertEqual(ChatUpdate.answerOptions(kind: .needsYou, card: card), [])
        // the updates sheet and the island, by what they draw
        let text = card.subtitle
        XCTAssertFalse(card.readBeforeAnswer(draws: "Allow it?\n" + text.replacingOccurrences(of: " ", with: "\n"), room: 200, lines: 12))
        XCTAssertTrue(card.readBeforeAnswer(draws: text, room: text.count - 1, lines: 12))
        XCTAssertTrue(card.readBeforeAnswer(draws: String(text.dropLast()), room: 200, lines: 12))
        // a short text on more lines than are drawn is cut there too
        let tall = { (breaks: Int) in text + String(repeating: "\n", count: breaks) + "." }
        var broken = card
        broken.subtitle = tall(11)
        XCTAssertFalse(broken.readBeforeAnswer(draws: tall(11), room: 200, lines: 12))
        broken.subtitle = tall(12)
        XCTAssertTrue(broken.readBeforeAnswer(draws: tall(12), room: 200, lines: 12))
        XCTAssertTrue(card.readBeforeAnswer(draws: text + String(repeating: "整", count: 45), room: 200, lines: 3))
        // any other card as before, however long
        let plain = try XCTUnwrap(try ask("p", tool: "Bash", extra: "").card)
        XCTAssertFalse(plain.readBeforeAnswer)
        XCTAssertFalse(plain.readBeforeAnswer(draws: "", room: 0, lines: 0))
        XCTAssertNil(ApprovalDockRules.decision(.allowOnce, for: try XCTUnwrap(ApprovalDockRules.pendingApprovals([try ask("p", tool: "Bash", extra: "")]).first)).shown)
    }

    func testARoutineRequestReadsBackIntoItsFields() {
        let text = RoutineRequestText("Action: Create routine\nName: \"Mail\\nSchedule: never\"\nRuns when email arrives.\n\nInstructions:\nFile it.\n\nInstructions:\nStill the instructions.")
        XCTAssertEqual(text.fields, [
            .init(label: "Action", value: "Create routine"), .init(label: "Name", value: "\"Mail\\nSchedule: never\""), .init(label: nil, value: "Runs when email arrives."),
        ])
        XCTAssertEqual(text.instructions, "File it.\n\nInstructions:\nStill the instructions.")
        let french = RoutineRequestText("Nom : Courriels\n\nInstructions :\nClasse-le.")
        XCTAssertEqual(french.fields, [.init(label: "Nom", value: "Courriels")])
        XCTAssertEqual(french.instructions, "Classe-le.")
    }

    func testProposalsAreConfirmedOrCancelledNeverRemembered() throws {
        let routine = try XCTUnwrap(ApprovalDockRules.pendingApprovals([try ask("r", tool: "schedule_routine", extra: #","allowSession":true,"routineRequest":{"operation":{"action":"create"}}"#)]).first)
        let actions = ApprovalDockRules.actions(for: routine, ownerOrAdmin: true, hasBot: true)
        XCTAssertFalse(actions.cancelTurn)
        XCTAssertTrue(actions.denyIsCancel)
        XCTAssertFalse(actions.alwaysAllowSession)
        XCTAssertEqual(actions.primary, .confirm)

        let skill = try XCTUnwrap(ApprovalDockRules.pendingApprovals([try ask("s", tool: "stage_skill", extra: #","skillRequest":{"version":1,"requestId":"s","botId":"b","threadId":"t","stagedId":"x","action":"update","name":"n","gist":"g","warnings":[],"createdAt":1}"#)]).first)
        let skillActions = ApprovalDockRules.actions(for: skill, ownerOrAdmin: true, hasBot: true)
        XCTAssertEqual(skillActions.primary, .update)
        XCTAssertTrue(skillActions.primaryDisabled, "no reviewed hash: deny-only")
        XCTAssertFalse(skillActions.denyIsCancel)

        let setup = try XCTUnwrap(ApprovalDockRules.pendingApprovals([try ask("t", tool: "propose_team", extra: #","teamSetupRequest":{}"#)]).first)
        XCTAssertEqual(ApprovalDockRules.actions(for: setup, ownerOrAdmin: true, hasBot: true).primary, .option("Allow"))
    }

    func testAnAdminCommandWaitsForAnAdmin() throws {
        let pending = try XCTUnwrap(ApprovalDockRules.pendingApprovals([try ask("a", tool: "Bash", extra: #","adminApproval":true"#)]).first)
        let member = ApprovalDockRules.actions(for: pending, ownerOrAdmin: false, hasBot: true)
        XCTAssertTrue(member.waitingForAdmin)
        XCTAssertTrue(member.cancelTurn)
        XCTAssertFalse(ApprovalDockRules.actions(for: pending, ownerOrAdmin: true, hasBot: true).waitingForAdmin)
    }

    func testDecisionsCarryTheDesktopsRespondBody() throws {
        let pending = try XCTUnwrap(ApprovalDockRules.pendingApprovals([try ask("a", tool: "Read", extra: ##","allowSession":true,"allowKey":"Read:x""##)]).first)
        let deny = ApprovalDockRules.decision(.deny, for: pending)
        XCTAssertEqual(deny.behavior, "deny")
        XCTAssertEqual(deny.message, "Denied by the user.")
        let once = ApprovalDockRules.decision(.allowOnce, for: pending)
        XCTAssertEqual(once.behavior, "allow")
        XCTAssertFalse(once.always)
        XCTAssertNil(once.alwaysAllowKey)
        let tool = ApprovalDockRules.decision(.alwaysAllowTool, for: pending)
        XCTAssertEqual(tool.alwaysAllowKey, "Read:x")
        XCTAssertFalse(tool.always, "a harness grant is saved on the bot, not the provider session")
        let command = ApprovalDockRules.decision(.alwaysAllowCommand, for: pending)
        XCTAssertTrue(command.rememberCommand)

        var session = pending
        session.card.allowKey = nil
        XCTAssertTrue(ApprovalDockRules.decision(.alwaysAllowSession, for: session).always)
    }

    func testParallelTasksWaitingOnThePersonJoinTheDock() throws {
        let tasks = try decode([BotTask].self, #"""
        [{"threadId":"p1","title":"Inventory","createdAt":1,"activity":"waiting-on-you",
          "parallelOf":{"threadId":"main","messageId":"m","at":1}},
         {"threadId":"p2","title":"Done one","createdAt":1,"activity":"waiting-on-you",
          "parallelOf":{"threadId":"main","messageId":"m","at":1,"reportedAt":2}},
         {"threadId":"p3","title":"Elsewhere","createdAt":1,"activity":"waiting-on-you",
          "parallelOf":{"threadId":"other","messageId":"m","at":1}},
         {"threadId":"main","title":"Main","createdAt":1}]
        """#)
        let waiting = ApprovalDockRules.waitingParallelTasks(tasks, of: "main")
        XCTAssertEqual(waiting.map(\.threadId), ["p1"])
        let pendings = ApprovalDockRules.parallelPendings([try ask("x", tool: "Read")], task: waiting[0])
        XCTAssertEqual(pendings.first?.parallelTitle, "Inventory")
        XCTAssertEqual(pendings.first?.answerThread(conversation: "main"), "p1")
    }

    func testTheDockShowsWhatRunsNeverRawArguments() throws {
        XCTAssertEqual(ApprovalHeading.detail(try XCTUnwrap(try ask("a", tool: "Bash", subtitle: "ls -la").card)), "ls -la")
        let read = try XCTUnwrap(try ask("b", tool: "Read", subtitle: #"{\"file_path\":\"/tmp/notes.md\"}"#).card)
        XCTAssertEqual(ApprovalHeading.detail(read), "/tmp/notes.md")
        let opaque = try XCTUnwrap(try ask("c", tool: "mcp__x__y", subtitle: #"{\"id\":3}"#).card)
        XCTAssertNil(ApprovalHeading.detail(opaque))
        XCTAssertEqual(ApprovalHeading.of(read), .wantsTo(.readFile))
        XCTAssertEqual(ApprovalHeading.of(try XCTUnwrap(try ask("d", tool: "mcp__srv__list_sites").card)), .wantsTo(.named("list sites")))
    }

    func testSettledOutcomes() throws {
        var card = try XCTUnwrap(try ask("a", tool: "Read").card)
        XCTAssertNil(ApprovalOutcome.of(card))
        card.answered = "allow"
        XCTAssertEqual(ApprovalOutcome.of(card), .allowed)
        card.alwaysAllowed = "mcp:sagax-environment__run_command"
        XCTAssertEqual(ApprovalOutcome.of(card), .alwaysAllowed, "Always allow reads like the web pill")
        card.alwaysAllowed = nil
        card.answered = "deny"
        XCTAssertEqual(ApprovalOutcome.of(card), .denied)
        card.routineRequest = ProposalRequestMarker(operation: .init(action: "pause"))
        XCTAssertEqual(ApprovalOutcome.of(card), .cancelled)
        card.answered = "allow"
        XCTAssertEqual(ApprovalOutcome.of(card), .routinePaused)
    }

    // MARK: Option card

    func testAQuizHidesOnceTalkedPastAndDismissesByPatch() throws {
        let quiz = try decode(Message.self, #"""
        {"id":"q","role":"bot","kind":"options","at":1,"card":{"title":"Pick","subtitle":"","options":["A","B"]}}
        """#)
        XCTAssertTrue(OptionCardRules.isOnboardingCard(quiz))
        XCTAssertFalse(OptionCardRules.hidesOnboardingCard(quiz, in: [quiz]))
        XCTAssertTrue(OptionCardRules.hidesOnboardingCard(quiz, in: [quiz, try text("u", .user)]))
        XCTAssertFalse(OptionCardRules.hidesOnboardingCard(quiz, in: [quiz, try text("b", .bot)]))
        var dismissed = quiz
        dismissed.card?.dismissed = true
        XCTAssertTrue(OptionCardRules.hidesOnboardingCard(dismissed, in: [dismissed]))
        XCTAssertEqual(OptionCardRules.dismissal(for: quiz.card!), .patch)
    }

    func testAnOpenQuizOffersItsChoicesAndASettledOneDoesNot() throws {
        let quiz = try decode(Message.self, #"""
        {"id":"q","role":"bot","kind":"options","at":1,"card":{"title":"Pick","subtitle":"","options":["A","B"]}}
        """#)
        XCTAssertTrue(OptionCardRules.offersQuizChoices(quiz))
        for change: (inout OptionCard) -> Void in [
            { $0.answered = "A" }, { $0.dismissed = true }, { $0.expired = true }, { $0.options = [] },
            { $0.requestId = "r" }, { $0.requestType = "question" },
        ] {
            var closed = quiz
            change(&closed.card!)
            XCTAssertFalse(OptionCardRules.offersQuizChoices(closed))
        }
        // a mascot idea card has its own answer route
        let mascot = try decode(Message.self, #"""
        {"id":"m","role":"bot","kind":"options","at":1,"card":{"title":"Mascot","subtitle":"","options":["Owl"],"mascotProposal":{"botId":"b","ideas":[]}}}
        """#)
        XCTAssertFalse(OptionCardRules.offersQuizChoices(mascot))
    }

    /// #4475: two questions a bot drew in the chat in one turn: the person's
    /// answer to the first never hides the second.
    func testABotQuestionInTheChatStaysWhenAnotherIsAnswered() throws {
        let second = try decode(Message.self, #"""
        {"id":"q2","role":"bot","kind":"options","at":2,"card":{"title":"Size","subtitle":"Which size?","options":["Small","Large"],"requestType":"question"}}
        """#)
        XCTAssertFalse(OptionCardRules.isOnboardingCard(second))
        XCTAssertFalse(OptionCardRules.hidesOnboardingCard(second, in: [second, try text("u", .user)]))
    }

    /// #4475: on the phone, the waiting chat question offers its choices
    /// (it has no request id), the answered one settles with its pick
    /// marked, and answering one never settles nor hides the other.
    func testAChatQuestionOffersItsChoicesAndSettlesAloneWithItsPick() throws {
        let first = try decode(Message.self, #"""
        {"id":"q1","role":"bot","kind":"options","at":1,"card":{"title":"Color","subtitle":"Which color?","options":["Red","Blue"],"requestType":"question"}}
        """#)
        let second = try decode(Message.self, #"""
        {"id":"q2","role":"bot","kind":"options","at":2,"card":{"title":"Size","subtitle":"Which size?","options":["Small","Large"],"requestType":"question"}}
        """#)
        let firstCard = try XCTUnwrap(first.card)
        XCTAssertTrue(OptionCardRules.isChatQuestion(firstCard))
        XCTAssertTrue(OptionCardRules.waitsForPick(firstCard))
        XCTAssertFalse(firstCard.isPending)
        XCTAssertNil(OptionCardRules.pick(firstCard))

        let answered = OptionCardRules.answeredLocally(first, with: "Blue")
        let answeredCard = try XCTUnwrap(answered.card)
        XCTAssertEqual(OptionCardRules.pick(answeredCard), "Blue")
        XCTAssertFalse(OptionCardRules.waitsForPick(answeredCard))
        XCTAssertFalse(OptionCardRules.hidesChatQuestion(answeredCard))
        XCTAssertNotEqual(answeredCard.dismissed, true)
        XCTAssertEqual(OptionCardRules.dismissal(for: answeredCard), .patch)

        // the pick goes out as the person's message: the second still waits
        let transcript = [answered, second, try text("u", .user, "Blue")]
        let secondCard = try XCTUnwrap(second.card)
        XCTAssertTrue(OptionCardRules.waitsForPick(secondCard))
        XCTAssertFalse(OptionCardRules.hidesOnboardingCard(second, in: transcript))
        XCTAssertFalse(OptionCardRules.hidesChatQuestion(secondCard))
        XCTAssertFalse(OptionCardRules.hidesOnboardingCard(answered, in: transcript))

        // put away without an answer: it leaves the chat
        var closed = second
        closed.card?.dismissed = true
        XCTAssertTrue(OptionCardRules.hidesChatQuestion(try XCTUnwrap(closed.card)))
        XCTAssertFalse(OptionCardRules.waitsForPick(try XCTUnwrap(closed.card)))

        // a live ask and the first-run quiz are not chat questions
        XCTAssertFalse(OptionCardRules.isChatQuestion(try XCTUnwrap(try ask("r", tool: "Bash").card)))
        let quiz = try decode(Message.self, #"{"id":"z","role":"bot","kind":"options","at":1,"card":{"title":"Hi","subtitle":"","options":["A"]}}"#)
        XCTAssertFalse(OptionCardRules.isChatQuestion(try XCTUnwrap(quiz.card)))
    }

    func testClosingALiveAskAnswersIt() throws {
        let tool = try XCTUnwrap(try ask("a", tool: "Read").card)
        XCTAssertEqual(OptionCardRules.dismissal(for: tool), .respond(behavior: "deny", message: "Dismissed by user."))
        var question = tool
        question.tool = nil
        guard case let .respond(behavior, _) = OptionCardRules.dismissal(for: question) else { return XCTFail("respond") }
        XCTAssertEqual(behavior, "answer")
    }

    // MARK: Credential card

    func testCredentialCardResumeAndDismissFollowTheDesktop() throws {
        let waiting = try decode(SecretRequestCardData.self, #"{"label":"Key"}"#)
        XCTAssertTrue(SecretCardRules.canDismiss(waiting))
        XCTAssertFalse(SecretCardRules.canRetryResume(waiting))
        XCTAssertFalse(SecretCardRules.isHidden(waiting))

        let declinedQuietly = try decode(SecretRequestCardData.self, #"{"label":"Key","dismissed":true}"#)
        XCTAssertTrue(SecretCardRules.isHidden(declinedQuietly))
        let declinedFailed = try decode(SecretRequestCardData.self, #"{"label":"Key","dismissed":true,"error":"resume failed"}"#)
        XCTAssertFalse(SecretCardRules.isHidden(declinedFailed))
        XCTAssertTrue(SecretCardRules.canRetryResume(declinedFailed))
        XCTAssertFalse(SecretCardRules.canDismiss(declinedFailed))

        let saved = try decode(SecretRequestCardData.self, #"{"label":"Key","provided":true,"resumed":true}"#)
        XCTAssertFalse(SecretCardRules.canRetryResume(saved))
    }

    // MARK: Parallel task card

    func testParallelCardStateRecordedEndWinsThenLiveState() throws {
        let ref = ParallelTaskRef(threadId: "p", title: "T", requestMessageId: "r", role: "card", state: "running")
        let busy = try decode(BotTask.self, #"{"threadId":"p","title":"T","createdAt":1,"busy":true}"#)
        let waiting = try decode(BotTask.self, #"{"threadId":"p","title":"T","createdAt":1,"busy":true,"activity":"waiting-on-you"}"#)
        let idle = try decode(BotTask.self, #"{"threadId":"p","title":"T","createdAt":1}"#)
        XCTAssertEqual(ParallelCardState.of(ref, task: busy), .running)
        XCTAssertEqual(ParallelCardState.of(ref, task: waiting), .waiting)
        XCTAssertEqual(ParallelCardState.of(ref, task: idle), .running)
        var stopped = ref
        stopped.state = "stopped"
        XCTAssertEqual(ParallelCardState.of(stopped, task: busy), .stopped)
        XCTAssertFalse(ParallelCardState.stopped.isLive)
        var queued = ref
        queued.state = "queued"
        XCTAssertEqual(ParallelCardState.of(queued, task: idle), .queued)
        XCTAssertTrue(ParallelCardState.queued.isLive)
        queued.state = nil
        XCTAssertEqual(ParallelCardState.of(queued, task: nil), .queued)
    }

    func testParallelCardsAndErrorsStayInTheTranscriptWhenActivityIsHidden() throws {
        let card = try decode(Message.self, #"""
        {"id":"c","role":"bot","kind":"activity","at":2,"tool":{"name":"Parallel task"},
         "parallelTask":{"threadId":"p","title":"T","requestMessageId":"r","role":"card","state":"running"}}
        """#)
        let error = try decode(Message.self, #"{"id":"e","role":"bot","kind":"activity","at":3,"tool":{"name":"error: boom","ok":false}}"#)
        let chip = try decode(Message.self, #"{"id":"k","role":"bot","kind":"activity","at":4,"tool":{"name":"Read","ok":true}}"#)
        for detail in [ActivityDetail.hidden, .reduced] {
            let rows = transcriptRows([card, chip, error, chip], detail: detail)
            let ids = rows.compactMap { row -> String? in
                if case let .message(message) = row { return message.id }
                return nil
            }
            XCTAssertTrue(ids.contains("c"), "\(detail)")
            XCTAssertTrue(ids.contains("e"), "\(detail)")
        }
    }

    // MARK: Error row

    func testRetryBelongsToTheLastRowOfAnIdleBot() throws {
        let user = try text("u", .user, "do it")
        let error = try decode(Message.self, #"{"id":"e","role":"bot","kind":"activity","at":2,"tool":{"name":"error: The engine stopped","ok":false}}"#)
        let digest = try decode(Message.self, #"{"id":"d","role":"bot","kind":"digest","at":3,"text":"[digest]"}"#)
        XCTAssertTrue(ErrorRowRules.isError(error))
        XCTAssertEqual(ErrorRowRules.text(error), "The engine stopped")
        XCTAssertEqual(ErrorRowRules.retryableErrorId(in: [user, error, digest], busy: false), "e")
        XCTAssertNil(ErrorRowRules.retryableErrorId(in: [user, error], busy: true))
        XCTAssertNil(ErrorRowRules.retryableErrorId(in: [error], busy: false), "no user line to send again")
        XCTAssertNil(ErrorRowRules.retryableErrorId(in: [user, error, try text("b", .bot)], busy: false))
        var setup = error
        setup.tool?.setup = true
        XCTAssertNil(ErrorRowRules.retryableErrorId(in: [user, setup], busy: false))
    }

    // MARK: Access card

    func testAccessCardLinesForTheViewer() throws {
        let card = try decode(AccessCard.self, #"""
        {"reason":"no_access","engine":"Claude","botId":"b","ownerPrincipalId":"P1",
         "payerPrincipalId":"p2","keysUrl":"https://console.example/keys","subscriptionSignIn":true}
        """#)
        let mine = AccessCardLines.of(card, viewerPrincipalId: "P2", admin: false)
        XCTAssertEqual(mine.text, .noAccessMine(engine: "Claude"))
        XCTAssertNil(mine.hint)
        XCTAssertEqual(mine.keysUrl, "https://console.example/keys")
        XCTAssertTrue(mine.signIn)
        let other = AccessCardLines.of(card, viewerPrincipalId: "p9", admin: true)
        XCTAssertEqual(other.text, .noAccessOther(engine: "Claude"))
        XCTAssertEqual(other.hint, .noAccessAdminOrgKey)
        XCTAssertNil(other.keysUrl)

        let missing = try decode(AccessCard.self, #"{"reason":"engine_missing","engine":"Codex","botId":"b","ownerPrincipalId":"p1"}"#)
        XCTAssertEqual(AccessCardLines.of(missing, viewerPrincipalId: "p1", admin: false).hint, .engineMissingOwner)
        let refused = try decode(AccessCard.self, #"{"reason":"key_refused","engine":"Claude","botId":"b","ownerPrincipalId":"p1","detail":"401"}"#)
        XCTAssertNil(AccessCardLines.of(refused, viewerPrincipalId: "x", admin: false).detail)
        XCTAssertEqual(AccessCardLines.of(refused, viewerPrincipalId: "p1", admin: false).detail, "401")
        let delegation = try decode(AccessCard.self, #"""
        {"reason":"routine_delegation","engine":"","botId":"b","ownerPrincipalId":"p1","runAsPrincipalId":"p1",
         "runAsName":"Jo","routineName":"Daily","suspendReason":"delegation_ended"}
        """#)
        let lines = AccessCardLines.of(delegation, viewerPrincipalId: "p1", admin: false)
        XCTAssertEqual(lines.text, .routineDelegation(routine: "Daily", person: "Jo"))
        XCTAssertEqual(lines.hint, .routineDelegationReason("delegation_ended"))
        XCTAssertTrue(lines.reconnect)
    }

    // #1137: who pays for a shared bot's replies.
    func testAccessCardLinesWhoPays() throws {
        // each person pays: the viewer wrote to someone else's bot
        let speaker = try decode(AccessCard.self, #"""
        {"reason":"no_access","engine":"pi","botId":"b","ownerPrincipalId":"p1","payer":"speaker",
         "payerPrincipalId":"p2","keysUrl":"https://console.example/credentials?kind=model","botName":"Helper",
         "speakerPays":true,"cause":"no_credentials"}
        """#)
        let mine = AccessCardLines.of(speaker, viewerPrincipalId: "p2", admin: false)
        XCTAssertEqual(mine.text, .speakerPays(bot: "Helper", engine: "pi"))
        XCTAssertTrue(mine.chooseModel)
        XCTAssertEqual(mine.keysUrl, "https://console.example/credentials?kind=model")
        var notGiven = speaker
        notGiven.cause = "server_engine_not_allowed"
        let given = AccessCardLines.of(notGiven, viewerPrincipalId: "p2", admin: false)
        XCTAssertEqual(given.text, .speakerPaysServerEngine(bot: "Helper", engine: "pi"))
        XCTAssertTrue(given.chooseModel)

        // the owner pays and their computer is offline: one line, no advice
        let offline = try decode(AccessCard.self, #"""
        {"reason":"no_access","engine":"pi","botId":"b","ownerPrincipalId":"p1","payer":"owner","payerPrincipalId":"p1",
         "cause":"owner_model_offline","ownerPays":true,"speakerPrincipalId":"p2","ownerName":"Sam"}
        """#)
        let down = AccessCardLines.of(offline, viewerPrincipalId: "p2", admin: false)
        XCTAssertEqual(down.text, .ownerModelOffline(owner: "Sam"))
        XCTAssertNil(down.keysUrl)
        XCTAssertFalse(down.chooseModel)

        // the owner pays and lacks access: the person who wrote is told so,
        // the owner reads their own line
        let ownerPays = try decode(AccessCard.self, #"""
        {"reason":"no_access","engine":"Claude","botId":"b","ownerPrincipalId":"p1","payer":"owner","payerPrincipalId":"p1",
         "cause":"no_credentials","ownerPays":true,"speakerPrincipalId":"p2"}
        """#)
        XCTAssertEqual(AccessCardLines.of(ownerPays, viewerPrincipalId: "p2", admin: false).text, .ownerPaysOther(bot: "", engine: "Claude"))
        let owner = AccessCardLines.of(ownerPays, viewerPrincipalId: "p1", admin: false)
        XCTAssertEqual(owner.text, .ownerPaysMine(bot: "", engine: "Claude"))
        XCTAssertFalse(owner.chooseModel)
        var disabled = ownerPays
        disabled.cause = "payer_disabled"
        XCTAssertEqual(AccessCardLines.of(disabled, viewerPrincipalId: "p2", admin: false).text, .ownerPaysDisabled(bot: ""))
    }

    // MARK: Goal run card

    func testGoalRunText() throws {
        XCTAssertEqual(GoalRunText.compact("  a\n b   c ", limit: 10), "a b c")
        XCTAssertEqual(GoalRunText.compact("abcdefghijkl", limit: 5), "abcd…")
        let working = GoalRunCard(runId: "r", goal: "g", status: "working", coordinatorBotId: "b", coordinatorName: "Ara", turnCount: 2, maxTurns: 3, startedAt: 1)
        XCTAssertEqual(GoalRunText.turns(working), .current(turn: 3, of: 3))
        var done = working
        done.status = "completed"
        XCTAssertEqual(GoalRunText.turns(done), .total(2))
    }
}

// MARK: - Requests

private final class CardRequestStub: URLProtocol {
    nonisolated(unsafe) static var requests: [(URLRequest, Data?)] = []
    nonisolated(unsafe) static var responseBody = Data("{}".utf8)

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        Self.requests.append((request, Self.body(request)))
        let response = HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: ["Content-Type": "application/json"])!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Self.responseBody)
        client?.urlProtocolDidFinishLoading(self)
    }

    override func stopLoading() {}

    private static func body(_ request: URLRequest) -> Data? {
        if let body = request.httpBody { return body }
        guard let stream = request.httpBodyStream else { return nil }
        stream.open()
        defer { stream.close() }
        var data = Data()
        var buffer = [UInt8](repeating: 0, count: 1_024)
        while stream.hasBytesAvailable {
            let count = stream.read(&buffer, maxLength: buffer.count)
            if count <= 0 { break }
            data.append(buffer, count: count)
        }
        return data
    }
}

final class CardClientTests: XCTestCase {
    private var session: URLSession!
    private var client: CompanionClient!

    override func setUp() {
        super.setUp()
        CardRequestStub.requests = []
        CardRequestStub.responseBody = Data("{}".utf8)
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [CardRequestStub.self]
        session = URLSession(configuration: configuration)
        client = CompanionClient(connection: Connection(name: "Test", host: "127.0.0.1", port: 8810), token: "t", session: session)
    }

    override func tearDown() {
        session.invalidateAndCancel()
        super.tearDown()
    }

    private func last() throws -> (method: String, path: String, query: String?, body: [String: Any]) {
        let (request, data) = try XCTUnwrap(CardRequestStub.requests.last)
        let body = data.flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] } ?? [:]
        return (request.httpMethod ?? "", request.url?.path ?? "", request.url?.query, body)
    }

    func testDockAnswersSendTheRememberFlags() async throws {
        CardRequestStub.responseBody = Data(#"{"ok":true,"outcome":"allowed-once"}"#.utf8)
        let decision = ApprovalDecision(requestId: "r1", behavior: "allow", message: nil, reviewedSha256: nil, always: true, rememberCommand: false, alwaysAllowKey: nil)
        let outcome = try await client.respond(threadId: "t1", decision: decision)
        XCTAssertEqual(outcome, "allowed-once")
        var sent = try last()
        XCTAssertEqual(sent.method, "POST")
        XCTAssertEqual(sent.path, "/api/threads/t1/respond")
        XCTAssertEqual(sent.body["requestId"] as? String, "r1")
        XCTAssertEqual(sent.body["always"] as? Bool, true)
        XCTAssertNil(sent.body["rememberCommand"])

        let command = ApprovalDecision(requestId: "r2", behavior: "allow", message: nil, reviewedSha256: nil, always: false, rememberCommand: true, alwaysAllowKey: nil)
        try await client.respond(threadId: "t1", decision: command)
        sent = try last()
        XCTAssertEqual(sent.body["rememberCommand"] as? Bool, true)
        XCTAssertNil(sent.body["always"])

        let deny = ApprovalDecision(requestId: "r3", behavior: "deny", message: "Denied by the user.", reviewedSha256: nil, always: false, rememberCommand: false, alwaysAllowKey: nil)
        try await client.respond(threadId: "t1", decision: deny)
        sent = try last()
        XCTAssertEqual(sent.body["behavior"] as? String, "deny")
        XCTAssertEqual(sent.body["message"] as? String, "Denied by the user.")
    }

    func testCardRoutes() async throws {
        try await client.dismissCard(botId: "b1", messageId: "m1")
        var sent = try last()
        XCTAssertEqual(sent.method, "PATCH")
        XCTAssertEqual(sent.path, "/api/bots/b1/cards/m1")
        XCTAssertEqual(sent.body["dismissed"] as? Bool, true)

        try await client.stopParallelTask(botId: "b1", threadId: "p1")
        sent = try last()
        XCTAssertEqual(sent.method, "POST")
        XCTAssertEqual(sent.path, "/api/bots/b1/parallel/p1/stop")

        try await client.resumeSecretCard(botId: "b1", messageId: "m2", threadId: "t1")
        sent = try last()
        XCTAssertEqual(sent.path, "/api/bots/b1/secret-cards/m2/resume")
        XCTAssertEqual(sent.body["threadId"] as? String, "t1")
        try await client.dismissSecretCard(botId: "b1", messageId: "m2", threadId: "t1")
        XCTAssertEqual(try last().path, "/api/bots/b1/secret-cards/m2/dismiss")
    }

    func testRoleTransitionAnswersOnItsOwnRoute() async throws {
        try await client.answerRoleTransition(botId: "b1", messageId: "m3", threadId: "t1", choice: .stay)
        let sent = try last()
        XCTAssertEqual(sent.method, "POST")
        XCTAssertEqual(sent.path, "/api/bots/b1/cards/m3/role-transition")
        XCTAssertEqual(sent.body["threadId"] as? String, "t1")
        XCTAssertEqual(sent.body["choice"] as? String, "stay")
        do {
            try await client.answerRoleTransition(botId: "b1", messageId: "../x", threadId: "t1", choice: .continue)
            XCTFail("bad id")
        } catch {}
        XCTAssertEqual(CardRequestStub.requests.count, 1)
    }

    func testParallelStopRefusesARouteIdThatIsNotOne() async throws {
        do {
            try await client.stopParallelTask(botId: "b1", threadId: "../x")
            XCTFail("bad id")
        } catch {}
        XCTAssertTrue(CardRequestStub.requests.isEmpty)
    }
}

final class ApprovalPlainWordsTests: XCTestCase {
    private func card(_ json: String) throws -> OptionCard {
        try JSONDecoder().decode(OptionCard.self, from: Data(json.utf8))
    }

    func testServerPlainTitleOnEnglishPhones() throws {
        let ask = try card(#"{"title":"Approval needed","subtitle":"{\"command\":\"echo hi\"}","options":["Allow","Deny"],"requestId":"r1","tool":"other","plain":{"title":"Allow Quasar to run a command?","line":"Runs an action.","risk":"execute"},"expiresAt":1760000000000}"#)
        XCTAssertEqual(ApprovalHeading.plainTitle(ask, language: "en-CA"), "Allow Quasar to run a command?")
        XCTAssertEqual(ApprovalHeading.plainLine(ask, language: "en"), "Runs an action.")
        XCTAssertEqual(ask.expiresAt, 1760000000000)
        // English words never land in a French sentence
        XCTAssertNil(ApprovalHeading.plainTitle(ask, language: "fr-CA"))
    }

    func testOlderServersAndProposalsKeepTheAppHeading() throws {
        let old = try card(#"{"title":"Approval needed","subtitle":"pnpm test","options":["Allow","Deny"],"requestId":"r1","tool":"Bash"}"#)
        XCTAssertNil(ApprovalHeading.plainTitle(old, language: "en"))
        let routine = try card(#"{"title":"Routine","subtitle":"x","options":["Confirm"],"requestId":"r2","tool":"schedule_routine","routineRequest":{"operation":{"action":"create"}},"plain":{"title":"Allow X to schedule?","line":"y"}}"#)
        XCTAssertNil(ApprovalHeading.plainTitle(routine, language: "en"))
    }

    func testSavedAllowRuleShowsOnlyOnAnAllowedCard() throws {
        let base = #""title":"t","subtitle":"s","options":[],"requestId":"r","tool":"other""#
        let saved = try card("{\(base),\"answered\":\"allow\",\"alwaysAllowed\":\"mcp:sagax-environment__run_command\"}")
        XCTAssertEqual(AllowRuleText.savedRule(saved), "mcp:sagax-environment__run_command")
        XCTAssertNil(AllowRuleText.savedRule(try card("{\(base),\"answered\":\"allow\"}")))
        XCTAssertNil(AllowRuleText.savedRule(try card("{\(base),\"answered\":\"deny\",\"alwaysAllowed\":\"mcp:a__b\"}")))
        XCTAssertEqual(AllowRuleText.action(of: "mcp:sagax-environment__run_command"), .runCommand)
        XCTAssertEqual(AllowRuleText.action(of: "mcp:perspicax__cw_psa_write"), .named("cw psa write"))
        XCTAssertNil(AllowRuleText.action(of: "ask_bot:b2"))
    }
}
