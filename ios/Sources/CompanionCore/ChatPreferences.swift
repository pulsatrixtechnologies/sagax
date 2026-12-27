// The parts of the chat's preferences that are logic rather than screen:
// how much of a bot's working-out the transcript shows, and what sits on
// the composer's chip row.
//
// These live in the core, away from SwiftUI, because they are the pieces
// worth testing — the views that read them are wiring.
import Foundation

/// How much of a bot's activity the transcript shows.
public enum ActivityDetail: String, CaseIterable, Codable, Sendable {
    /// Every chip, as the harness sent them.
    case full
    /// Consecutive chips fold into one summary; failures never fold.
    case reduced
    /// No activity chips at all.
    case hidden

    public var label: String {
        switch self {
        case .full: String(localized: "Full")
        case .reduced: String(localized: "Reduced")
        case .hidden: String(localized: "Hidden")
        }
    }

    public var caption: String {
        switch self {
        case .full: String(localized: "Every step a bot takes.")
        case .reduced: String(localized: "Steps fold into one line. Failures always show.")
        case .hidden: String(localized: "No activity, only messages.")
        }
    }

    /// The desktop's Settings > Appearance > Tool calls ("Details",
    /// `features.showToolCalls`, off by default): on shows every step, off
    /// the pared-down chat (steps gone, the bot's words kept, failures kept).
    /// The phone follows that one switch rather than a setting of its own.
    public static func forToolCalls(_ showToolCalls: Bool?) -> ActivityDetail {
        showToolCalls == true ? .full : .hidden
    }
}

/// One chip on the composer's quick-reply row.
public struct QuickReply: Codable, Hashable, Identifiable, Sendable {
    public var id: String
    public var title: String
    public var prompt: String
    public var icon: String

    public init(id: String = UUID().uuidString, title: String, prompt: String, icon: String) {
        self.id = id
        self.title = title
        self.prompt = prompt
        self.icon = icon
    }

    /// The four the composer shipped with, kept as the reset target.
    public static let defaults: [QuickReply] = [
        QuickReply(id: "default.diff", title: "Show diff", prompt: "Show latest git diff", icon: "arrow.triangle.pull"),
        QuickReply(id: "default.tests", title: "Run tests", prompt: "Run all automated tests", icon: "checkmark.seal"),
        QuickReply(id: "default.explain", title: "Explain steps", prompt: "Explain the changes in detail", icon: "text.bubble"),
        QuickReply(id: "default.next", title: "What's next?", prompt: "What should we do next?", icon: "sparkles"),
    ]

    /// The untouched shipped four read (and send) in the app's language; a
    /// person's own words stay as typed.
    public var localized: QuickReply {
        guard Self.defaults.contains(where: { $0.id == id && $0.title == title && $0.prompt == prompt }) else { return self }
        var copy = self
        copy.title = ServerText.localized(title)
        copy.prompt = ServerText.localized(prompt)
        return copy
    }

    /// Icons offered by the editor. Small on purpose: a full symbol browser
    /// is a different feature, and twelve covers what a chip is ever for.
    public static let iconChoices = [
        "sparkles", "arrow.triangle.pull", "checkmark.seal", "text.bubble",
        "hammer", "ladybug", "doc.text", "terminal",
        "paperplane", "magnifyingglass", "clock.arrow.circlepath", "list.bullet",
    ]

    public static func encode(_ replies: [QuickReply]) -> String {
        guard let data = try? JSONEncoder().encode(replies) else { return "" }
        return String(decoding: data, as: UTF8.self)
    }

    /// The row above the composer is off until the person turns it on
    /// (`choice`, the editor's switch). With no choice made, a person who
    /// had already changed the four keeps their row.
    public static func rowShown(choice: Bool?, stored: String) -> Bool {
        choice ?? (decode(stored) != defaults)
    }

    /// Anything unreadable becomes the defaults. An empty *string* is a
    /// store that has never been written; an empty *list* is a row the user
    /// deliberately cleared, and those must not mean the same thing.
    public static func decode(_ json: String) -> [QuickReply] {
        guard !json.isEmpty, let data = json.data(using: .utf8) else { return defaults }
        guard let decoded = try? JSONDecoder().decode([QuickReply].self, from: data) else { return defaults }
        let ids = decoded.map { $0.id.trimmingCharacters(in: .whitespacesAndNewlines) }
        guard ids.allSatisfy({ !$0.isEmpty }), Set(ids).count == ids.count else { return defaults }
        return decoded
    }
}

/// Where the phone draws its "New" line when an unread conversation opens:
/// above the first row that is not the person's own after their last
/// message, the replies they have not read yet. Nil when they wrote last or
/// the conversation holds no line of theirs (nothing tells what is new).
public enum NewMessagesDivider {
    public static func anchor(_ rows: [TranscriptRow]) -> String? {
        guard let lastOwn = rows.lastIndex(where: { $0.role == .user }) else { return nil }
        let after = rows.index(after: lastOwn)
        guard after < rows.endIndex else { return nil }
        return rows[after...].first { $0.role != .user }?.id
    }
}

/// A transcript entry: a message, or one stretch of work (tool steps) read
/// as a single line.
public enum TranscriptRow: Identifiable, Hashable, Sendable {
    case message(Message)
    case activityRun(StepRun)
    case voiceCall(VoiceCallCardModel)
    /// #3581: requests received from bots or an AI client, one names line
    /// per burst ("Asked by [face] Bot B · 5 requests").
    case incoming(IncomingLine)

    /// The message a row answers for — its first, which is the one whose
    /// time and sender the transcript reads.
    public var head: Message {
        switch self {
        case let .message(message): message
        case let .activityRun(run): run.messages[0]
        case let .voiceCall(card): card.messages[0]
        case let .incoming(line): line.messages[0]
        }
    }

    public var id: String {
        switch self {
        case let .message(message): message.id
        case let .activityRun(run): run.id
        case let .voiceCall(card): "voice.\(card.callId)"
        case let .incoming(line): line.id
        }
    }

    public var at: Double { head.at }
    /// The last timestamp covered by this row. Date separators compare the
    /// next row with this value so a folded run cannot manufacture a gap.
    public var endAt: Double {
        switch self {
        case let .message(message): message.at
        case let .activityRun(run): run.messages.last?.at ?? head.at
        case let .voiceCall(card): card.messages.last?.at ?? head.at
        case let .incoming(line): line.messages.last?.at ?? head.at
        }
    }
    public var role: Message.Role { head.role }
    public var kind: Message.Kind { head.kind }
    public var senderName: String? { head.from?.name }
}

/// The one line a roster row shows under a chat's name.
///
/// Folded by the same rule as the transcript. Tool receipts are not
/// transcript rows at any level, so they are not the roster line either.
/// Reading the preview off the raw last message made a hidden tool call
/// the line under every chat.
/// `words`: the app's catalog; with it a teammate's work that did not
/// complete reads in the reader's language (HandoffOutcomeWords), the same
/// words as its chat row. `selfBotId`: the bot whose row this is.
public func rosterPreview(_ messages: [Message], detail: ActivityDetail, words: StepWords? = nil, selfBotId: String? = nil) -> String {
    // The digest is a row in the chat now, as a chip, but never the line
    // under a chat's name: it follows every reply, so it would be the
    // preview of every chat and say nothing about any of them.
    // Tool steps are never the line under a chat either: only the bot's
    // words, or the "Worked for" of a stretch of work.
    // A settled ask's receipt is not the line either (it stays in the chat
    // since issue #426; the roster said what came before it, as it did).
    // A finished session's final capture (#9883) is not drawn on the phone.
    let messages = messages.filter { $0.kind != .digest && !isToolActivityRow($0) && !isSettledPermission($0)
        && $0.finalCapture != true }
    guard let last = transcriptRows(messages, detail: detail).last else { return "" }
    switch last {
    case let .message(message):
        return previewText(of: message)
    case let .activityRun(run):
        return run.englishLabel
    case let .voiceCall(card):
        return spokenLines(card.messages).last?.text ?? ""
    case let .incoming(line):
        // the receipt's thread is the worker's: on its own row the line says
        // who the work was for, on the row of the bot that asked whose work it was
        let own = selfBotId == nil || line.messages[0].threadRef?.botId == selfBotId
        if let words, let outcome = line.outcome {
            return HandoffOutcomeWords.preview(outcome, worker: line.worker?.name, own: own, words: words)
        }
        // [M-20261210-002] a request this bot received, running or done, in
        // the reader's language, never the receipt's stored English name
        if let words, own, selfBotId != nil, line.verb == .askedBy, IncomingLines.isHandoffReceipt(line.messages[0]) {
            let name = line.exchanges[0].asker.name.trimmingCharacters(in: .whitespacesAndNewlines)
            return "\(words.t("chat.incoming.askedBy")) \(name.isEmpty ? words.t("a teammate") : name)"
        }
        return previewText(of: line.messages[0])
    }
}

/// The leading icon of a home preview line (`paperclip`, `paperplane`).
public enum RosterPreviewKind: String, Hashable, Sendable {
    /// Text only: no icon.
    case plain
    /// The last line carries a file or an image, either way.
    case attachment
    /// A message this bot sent to another bot.
    case sentToBot
}

/// A roster preview with the kind that picks its icon.
public struct RosterPreviewLine: Hashable, Sendable {
    public var text: String
    public var kind: RosterPreviewKind

    public init(text: String, kind: RosterPreviewKind) {
        self.text = text
        self.kind = kind
    }
}

/// `rosterPreview` plus the icon kind, folded by the same rules.
public func rosterPreviewLine(_ messages: [Message], detail: ActivityDetail, words: StepWords? = nil, selfBotId: String? = nil) -> RosterPreviewLine {
    let text = rosterPreview(messages, detail: detail, words: words, selfBotId: selfBotId)
    let visible = messages.filter { $0.kind != .digest && !isToolActivityRow($0) && !isSettledPermission($0) }
    guard case let .message(last)? = transcriptRows(visible, detail: detail).last else {
        return RosterPreviewLine(text: text, kind: .plain)
    }
    let kind = rosterPreviewKind(of: last)
    guard kind == .attachment, last.kind == .text, last.role == .user else {
        return RosterPreviewLine(text: text, kind: kind)
    }
    // A person's upload is stored as a transport tag: show the words, or the
    // file's name when the message was only the file.
    let parsed = AttachedMessageContent.parse(last.text ?? "")
    let words = parsed.text.trimmingCharacters(in: .whitespacesAndNewlines)
    return RosterPreviewLine(text: words.isEmpty ? (parsed.attachments.first?.name ?? text) : words, kind: kind)
}

/// Which icon one message earns in a roster row.
public func rosterPreviewKind(of message: Message) -> RosterPreviewKind {
    if let comm = message.comm { return isReceivedComm(comm, toolName: message.tool?.name) ? .plain : .sentToBot }
    if message.kind == .activity, message.threadRef != nil, message.role == .bot { return .sentToBot }
    if !(message.attachments ?? []).isEmpty { return .attachment }
    if message.kind == .text, let text = message.text,
       !AttachedMessageContent.parse(text).attachments.isEmpty {
        return .attachment
    }
    return .plain
}

/// A bot⇄bot note about a message this bot received, not one it sent. Older
/// servers send no direction: their received note reads "Message from @X".
public func isReceivedComm(_ comm: CommChip, toolName: String?) -> Bool {
    if let direction = comm.direction { return direction == "received" }
    return toolName?.hasPrefix("Message from") ?? false
}

/// What a single message reads as in a roster row.
func previewText(of message: Message) -> String {
    switch message.kind {
    // a reply's Markdown reads as its words in a row (PlainText)
    case .text:
        let text = message.webhookContent?.task ?? message.text ?? ""
        // a saved page's line is the server's, worded in English
        return message.withOutsideWriter(PlainText.from(markdown: message.artifactCard != nil ? ServerText.localized(text) : text))
    // a pending card's question is the preview; the roster row already
    // says "waiting on you" beside it
    case .options:
        guard let card = message.card else { return "" }
        return PlainText.from(markdown: card.isPending && !card.subtitle.isEmpty ? card.subtitle : card.displayTitle)
    case .secret:
        return message.secret?.label ?? message.text ?? String(localized: "Credential required")
    case .activity:
        let raw = message.tool?.name ?? ""
        // a failed turn reads as its chat row says it, never "error: …"
        // (the desktop's activityPreview)
        if FailureDedup.failedTurnCause(raw) != nil { return FailedTurnWords.shown(raw) }
        // a failed turn reads as what went wrong, never "error: ..." (the
        // desktop's row, Sidebar preview)
        let name = ErrorRowRules.text(message)
        // "Messaged @X: text" on the sender's note (parity 1C)
        if let comm = message.comm, !isReceivedComm(comm, toolName: name),
           let sent = comm.text?.trimmingCharacters(in: .whitespacesAndNewlines), !sent.isEmpty {
            return name.isEmpty ? sent : "\(name): \(sent)"
        }
        return name
    case .screen: return String(localized: "Screenshot")
    case .video: return message.video?.title ?? String(localized: "Video")
    case .digest: return ""
    case .compaction: return message.compaction?.chipText ?? message.text ?? ""
    case .routineRun: return message.routineRun?.previewLine ?? message.text ?? ""
    // a card's words are Markdown too ("**Dinner tonight** · Pick one")
    case .connector, .access, .goalRun, .widget, .unknown: return PlainText.from(markdown: message.text ?? "")
    case .roster: return message.roster.map { String(localized: "\($0.name) left the group") } ?? message.text ?? ""
    }
}

/// Rows the harness writes about a turn rather than in it: tool chips and,
/// since Phase 0, the digest and compaction receipts. Hidden together,
/// because a reader who turned activity off does not want the summary of
/// exactly those calls either.
/// A status row the server writes while a turn runs ("notice: Qwen hit a
/// rate limit and is retrying", a `recovery:` engine change, a usage-limit
/// switch). It tells the reader what the bot is doing, so, like desktop's
/// statusActivity, it is never folded with the tool chips. Hidden status
/// rows still leave via `isHiddenStatusNotice` (#1668 / #1698).
public func isStatusNotice(_ message: Message) -> Bool {
    guard message.kind == .activity, let tool = message.tool else { return false }
    if tool.limitFailover != nil { return true }
    // #5091: a Heavy run's row (the desktop's statusActivity "team"): drawn on its own
    if tool.team != nil { return true }
    return tool.name.hasPrefix("notice:") || tool.name.hasPrefix("recovery:")
}

/// The Workspace line Auto leaves when a turn starts on, or comes back to,
/// the person's own computer. The
/// server keeps writing it (it is how the thread knows where it last was),
/// but no client draws it: the computer is where a bot works by default
/// (desktop `isHiddenStatusActivity`, shared/workspace-line.ts). The cloud,
/// browser and Local VM lines and every "moved to" line stay.
public let quietWorkspaceLine = "notice: Workspace: On your computer"

/// Also every technical notice (`ChatNotices`, the desktop's
/// shared/chat-notices.ts): stored, never drawn. A usage-limit switch and
/// the return after it are transparent too (desktop `isHiddenStatusActivity`,
/// #1668 / #1698): rows stored before as `recovery:` lines are left out;
/// a wait stays.
public func isHiddenStatusNotice(_ message: Message) -> Bool {
    guard message.kind == .activity, let tool = message.tool else { return false }
    if tool.name == quietWorkspaceLine || ChatNotices.isTechnical(tool.name) { return true }
    let limit = tool.limitFailover?.kind
    return limit == "switched" || limit == "back"
}

/// Bookkeeping the desktop chat never draws (ChatView.tsx): a stop the
/// person asked for, stored by an older build as `error: turn stopped`, and
/// Sagax's own context fold (`compaction.by == "harness"`).
public func isHiddenReceipt(_ message: Message) -> Bool {
    if message.kind == .compaction { return message.compaction?.by == "harness" }
    guard message.kind == .activity, let name = message.tool?.name else { return false }
    return name.replacingOccurrences(of: #"^error:\s*"#, with: "", options: .regularExpression)
        .trimmingCharacters(in: .whitespaces) == "turn stopped"
}

/// The latest visible step in the bot's active transcript, like the desktop mascot.
/// A teammate's work that ended without completing (a row that carries its
/// outcome) is news rather than a broken turn: it counts only until the
/// person has read the conversation (`unread`, src/lib/mascot.ts).
public func lastVisibleStepFailed(_ messages: [Message], unread: Bool = true) -> Bool {
    let last = messages.last { message in
        switch message.kind {
        case .digest, .compaction: return false
        case .screen, .video: return message.requested == true
        case .activity: return !isHiddenStatusNotice(message) && !isHiddenReceipt(message)
        default: return true
        }
    }
    guard last?.kind == .activity, last?.tool?.ok == false else { return false }
    return last?.tool?.outcome == nil || unread
}

/// A tool step, running, done or failed, such as
/// `mcp_sagax-environment__run_command`. It never shows as a chip of its
/// own: a turn's steps fold into one step line (`StepRun`, desktop #488 and
/// #518), and Hidden leaves them out. Phone and iPad share `transcriptRows`.
///
/// Not a tool row: a status notice, a failed turn (`error:`), a parallel
/// task card, or a chip that opens another conversation.
public func isToolActivityRow(_ message: Message) -> Bool {
    guard message.kind == .activity, message.tool != nil else { return false }
    if message.parallelTask?.isCard == true { return false }
    if ErrorRowRules.isError(message) { return false }
    if isStatusNotice(message) { return false }
    if message.comm != nil || message.threadRef != nil { return false }
    // 2026-11-05 (visible roles): a role banner is a row of its own
    if message.tool?.roleNotice != nil { return false }
    // A ConnectWise widget is the transcript row. The tool chip stays folded.
    if message.tool?.widget != nil, CwWidgets.isViewTool(message.tool?.name) { return false }
    return true
}

/// Threads off (Settings > Appearance > Show threads, the default): the
/// single stream carries no thread receipt, so a chip that opens another
/// conversation is left out of the chat (desktop ChatView `MessagesList`
/// and ThreadChip, #1026). A bot-to-bot note (`comm`) without a thread
/// stays: on an Apple phone it is the only trace a teammate was consulted.
public func hidesThreadReceipt(_ message: Message, showThreads: Bool) -> Bool {
    !showThreads && message.threadRef != nil && message.tool != nil
}

/// The transcript the chat draws: `messages` without the thread receipts
/// the threads switch leaves out.
public func chatMessages(_ messages: [Message], showThreads: Bool) -> [Message] {
    showThreads ? messages : messages.filter { !hidesThreadReceipt($0, showThreads: false) }
}

public func isActivityReceipt(_ message: Message) -> Bool {
    switch message.kind {
    case .activity, .digest, .compaction: return true
    default: return false
    }
}

/// A finished permission ask the engine closed on its own (nobody could
/// answer it) or one put away leaves the chat; the message stays stored.
/// One a person answered, or that expired, stays as its one-line receipt
/// (issue #426, `approvalCardStaysInChat`). An open ask, a question and a
/// quiz are not this.
/// An answered, expired or closed permission ask (its receipt, if any).
public func isSettledPermission(_ message: Message) -> Bool {
    guard message.kind == .options, let card = message.card, card.isPermission else { return false }
    return !card.isPending
}

public func settledPermissionLeavesChat(_ message: Message) -> Bool {
    guard message.kind == .options, let card = message.card, card.isPermission else { return false }
    return !card.isPending && !ApprovalReceiptRules.staysInChat(card)
}

/// Folds a transcript to the requested level of detail.
///
/// Every stretch of one bot's work, its tool steps, becomes one step line
/// ("Worked 15s · 2 tools") that opens on the steps
/// (src/lib/activity-runs.ts); the bot's texts between two stretches are
/// rows of their own (#4437). Hidden drops the steps. A status notice, a failed turn, a parallel task
/// card, and a chip that opens another conversation stay rows of their own.
///
/// A digest is a row of its own, drawn as a chip: never folded into a run
/// of the tool chips it summarises, never counted as one of their steps,
/// and gone with them when activity is hidden.
///
/// `showThreads` false is Settings > Appearance > Threads off: a receipt
/// that opens another conversation (a thread chip, "Go to conversation")
/// leaves the chat, as the desktop's unified chat drops it (ChatView.tsx,
/// #1026).
///
/// `hidesPreSendRefusals` is a 1:1 bot chat (#2013): a failed turn the
/// engine refused before any prompt went out (PreSendRefusal) is not drawn;
/// the composer says it instead. A room keeps it as a quiet line.
///
/// #4437: every text the bot writes during a turn is a row of its own, in
/// order, while the turn runs and after; only the steps between two of them
/// fold into one run, so a run holds the work and never the bot's words.
public func transcriptRows(_ messages: [Message], detail: ActivityDetail, showThreads: Bool = true, threadBotId: String = "",
                           hidesPreSendRefusals: Bool = false) -> [TranscriptRow] {
    let voice = makeVoiceCallPlan(messages)
    // The same failure of the same bot, repeated since it last answered,
    // draws once: the last row (FailureDedup, desktop repeatedFailureIds).
    let repeatedFailures = FailureDedup.repeatedIds(messages, threadBotId: threadBotId)
    // #3438: one card per request: the input request rows the card of the
    // same ask already draws
    let drawnElsewhere = InputRequestRules.drawnElsewhere(messages)
    // #3581: requests received, folded per burst into one names line
    let incomingReplies = IncomingLines.replies(messages)
    let foldedReplies = Set(incomingReplies.values.map(\.id))
    // #4201: the first run a stored count names leaves with the count
    let countedRuns = RoutineRunRows.counted(messages)

    var rows: [TranscriptRow] = []
    var run: [Message] = []

    // One step on its own still reads as the step line.
    func flush() {
        if !run.isEmpty {
            rows.append(.activityRun(StepRun(messages: run, elapsed: StepGroup.span(run))))
        }
        run.removeAll()
    }
    // A run is one bot's work: another speaker starts a new one.
    func join(_ message: Message) {
        if let first = run.first, first.role != message.role || first.from?.botId != message.from?.botId { flush() }
        run.append(message)
    }

    var seenVoice = Set<String>()
    for message in messages {
        switch foldVoiceMessage(message, plan: voice, seen: &seenVoice) {
        case let .card(card):
            flush()
            rows.append(.voiceCall(card))
            continue
        case .skip:
            continue
        case .keep:
            break
        }
        // #3471: a teammate's parked question is a card of its own (answered
        // in place, skipped, folded once closed), never a step of a run nor
        // a thread chip
        if message.inputRequest != nil {
            if drawnElsewhere.contains(message.id) { continue }
            flush()
            rows.append(.message(message))
            continue
        }
        if isHiddenStatusNotice(message) || isHiddenReceipt(message) { continue }
        // #4066: the routine run rows the desktop chat leaves out
        if RoutineRunRows.outOfChat(message, counted: countedRuns) { continue }
        // #3581: a reply to a request received is read behind the asker's
        // name; the request itself joins its burst's names line, whatever
        // the threads setting (it is the trace that the bot worked for a teammate)
        if foldedReplies.contains(message.id) { continue }
        // #4112: the bot's answer to a phone-line request is that exchange's
        // reply, read behind the number as a teammate's answer is
        if run.isEmpty, case var .incoming(line)? = rows.last, let last = line.exchanges.last, last.asker.phone != nil,
           IncomingLines.answersPhoneLine(message, line: last.id) {
            let words = message.kind == .text ? message.text?.trimmingCharacters(in: .whitespacesAndNewlines) ?? "" : ""
            if !words.isEmpty {
                line.exchanges[line.exchanges.count - 1].reply = [last.reply, words].compactMap { $0 }.joined(separator: "\n\n")
            }
            line.messages.append(message)
            rows[rows.count - 1] = .incoming(line)
            continue
        }
        // the place is the one rule's (ChatRelevance): a trace. [M-20261210-002]
        // an answer whose request is on an older page is its own names line,
        // "Answer from [face] Beta", whatever the threads setting
        let orphan = IncomingLines.isHandoffResult(message)
        if orphan || IncomingLines.place(message) == .trace {
            let exchange = orphan ? IncomingLines.answer(message) : IncomingLines.exchange(message, replies: incomingReplies)
            // a request that says how it ended keeps a line of its own: a
            // count of requests never hides it (desktop collapseIncomingLines)
            if run.isEmpty, exchange.outcome == nil, case var .incoming(line)? = rows.last, line.verb == exchange.verb,
               line.exchanges.allSatisfy({ $0.outcome == nil }) {
                line.messages.append(message)
                line.exchanges.append(exchange)
                rows[rows.count - 1] = .incoming(line)
            } else {
                flush()
                rows.append(.incoming(IncomingLine(messages: [message], exchanges: [exchange])))
            }
            continue
        }
        if repeatedFailures.contains(message.id) { continue }
        if hidesPreSendRefusals, PreSendRefusal.kind(of: message) != nil { continue }
        // A failed routine run and a routine's access card pass as a
        // banner (TransientNotices), never a row.
        if TransientNotices.isTransient(message) { continue }
        if !showThreads, message.threadRef != nil, message.tool != nil { continue }
        // A tool step joins the stretch of work; with activity Hidden the
        // steps go.
        if isToolActivityRow(message) {
            if detail != .hidden { join(message) }
            continue
        }
        if settledPermissionLeavesChat(message) { continue }
        // A parallel task's live card and a failed turn are not receipts:
        // the desktop draws them whatever the tool-call setting says, and
        // never folds them into a run (they carry Stop, Open and Retry).
        if message.parallelTask?.isCard == true || ErrorRowRules.isError(message) {
            flush()
            rows.append(.message(message))
            continue
        }
        // Which credentials paid for a turn (organization servers) shows even
        // when activity is hidden, as the desktop's TurnAccessChip does.
        // Hidden drops the digest and compaction summaries of the steps,
        // never a notice, a failed turn, a parallel card, or a comm chip.
        let paidBy = message.kind == .digest && message.digest?.access != nil
        if detail == .hidden && (message.kind == .digest || message.kind == .compaction) && !paidBy { continue }
        // A turn that touched nothing leaves a digest with nothing to show;
        // an empty row would still cost the transcript a gap.
        if message.kind == .digest && !paidBy && DigestSummary(text: message.text ?? "").isEmpty { continue }
        flush()
        rows.append(.message(message))
    }
    flush()
    // #4437: a stretch the bot wrote after is over, even while its turn runs
    var wroteAfter = Set<String>()
    for index in rows.indices.reversed() {
        switch rows[index] {
        case let .message(message):
            if message.role == .bot, message.kind == .text, let turn = message.turnId, !turn.isEmpty { wroteAfter.insert(turn) }
        case let .activityRun(stretch):
            if stretch.messages.contains(where: { $0.turnId.map(wroteAfter.contains) == true }) {
                rows[index] = .activityRun(StepRun(messages: stretch.messages, elapsed: stretch.elapsed, closed: true))
            }
        default:
            break
        }
    }
    return rows
}
