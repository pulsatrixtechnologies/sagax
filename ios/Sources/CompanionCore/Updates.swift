// What the Updates pill shows: only the chats doing something.
//
// Three kinds, in the order a person cares about them — a bot that has
// stopped and needs an answer, a bot mid-turn, and a bot that finished with
// something you have not read. A bot that is idle and read is not an update
// and never appears here; that is what the roster below is for.
//
// The computation lives in Core rather than the app target so the Updates
// sheet, the Live Activity, and home-screen widgets all consume one
// definition of "what needs you" and can never disagree; ChatUpdate is
// Codable so the same value can serialize into a widget snapshot.
import Foundation

public struct ChatUpdate: Identifiable, Hashable, Codable {
    public enum Kind: Int, Comparable, Codable, Sendable {
        case needsYou = 0, working, toReview
        public static func < (a: Kind, b: Kind) -> Bool { a.rawValue < b.rawValue }
    }

    public let chat: Chat
    public let kind: Kind
    /// One line under the name — the question, what it is doing, or what it said.
    public let line: String
    /// The card to answer, when `kind == .needsYou`.
    public let card: OptionCard?

    public var id: String { chat.conversationID }

    /// The options a compact surface may offer as one-tap answers: a live
    /// ask with a real card, minus SKILL.md requests, which must be read in
    /// the chat before they enable anything. The Updates sheet's pills and
    /// the widgets' buttons share this one rule, so they can never disagree
    /// about what is answerable.
    public var answerOptions: [String] {
        Self.answerOptions(kind: kind, card: card)
    }

    /// #2909: one short label per answer, each shown whole on its pill; nil
    /// while `answerOptions` is set means they cannot all be shown whole:
    /// the surface offers Open only, which goes to the card.
    public var answerLabels: [String]? {
        let options = answerOptions
        return options.isEmpty ? nil : NotificationChoiceLabels.labels(for: options)
    }

    /// #2909: what the row says before anyone picks: the question, then
    /// what happened (a markdown table as readable lines), multi-line.
    public var context: String {
        guard kind == .needsYou, let card else { return line }
        let ask = NeedsYouText(update: self)
        let question = NotificationContextLines.plain(ask.question)
        let detail = NotificationContextLines.plain(ask.detail ?? "")
        let parts = [question, Self.answerLines(card: card), detail].filter { !$0.isEmpty }
        let text = parts.joined(separator: "\n")
        return text.isEmpty ? line : text
    }

    /// #2909: a question's answers, each with what it does ("• Locale:
    /// garde la copie du Mac"), so the row says what each pick means
    /// before anyone picks. Two or more answers only; a permission's
    /// Allow / Deny need no gloss.
    public static func answerLines(card: OptionCard) -> String {
        guard !card.isPermission, card.options.count >= 2 else { return "" }
        let described = card.questionRequest?.questions.first?.options ?? []
        return card.options.map { option -> String in
            // M-20261210-001: a line of plain words: a record link reads as its label, never its address
            let detail = RecordLinks.withoutLinks(described.first { $0.label == option }?.detail ?? "")
                .split(whereSeparator: \.isWhitespace).joined(separator: " ")
            let label = RecordLinks.withoutLinks(option)
            return detail.isEmpty || detail == label ? "• \(label)" : "• \(label): \(detail)"
        }.joined(separator: "\n")
    }

    /// The rule behind `answerOptions`, in the form a snapshot row can also
    /// reach: it sees the kind and the card, nothing else.
    public static func answerOptions(kind: Kind, card: OptionCard?) -> [String] {
        guard kind == .needsYou, let card, card.isPending, !card.readBeforeAnswer else { return [] }
        return card.options
    }
}

extension CompanionState {
    public var updates: [ChatUpdate] {
        var out: [ChatUpdate] = []
        var seen = Set<String>()

        // Newest approval first, one per chat: the pill headlines the most
        // recent thing that stopped, and the sheet lists the rest.
        for pending in pendingApprovals {
            guard let chat = chat(forThread: pending.threadId), seen.insert(chat.conversationID).inserted else { continue }
            let card = pending.message.card
            // a bot writes its question in Markdown: the lock screen reads its words
            out.append(ChatUpdate(chat: chat, kind: .needsYou, line: PlainText.from(markdown: card?.subtitle ?? card?.title ?? ""), card: card))
        }

        for bot in bots where bot.hidden != true {
            for task in bot.attentionOrderedTasks(queuedThreadIds: queuedThreadIds) {
                guard let projected = bot.projected(forThread: task.threadId) else { continue }
                let chat = Chat.bot(projected)
                guard seen.insert(chat.conversationID).inserted else { continue }
                if task.activity == "waiting-on-you" {
                    out.append(ChatUpdate(chat: chat, kind: .needsYou, line: "Waiting on you", card: nil))
                } else if let held = pendingQueued[task.threadId], !held.isEmpty {
                    out.append(ChatUpdate(chat: chat, kind: .working, line: queuedLine(for: held), card: nil))
                } else if projected.busy == true {
                    out.append(ChatUpdate(chat: chat, kind: .working, line: workingLine(threadId: task.threadId), card: nil))
                } else if projected.unread {
                    out.append(ChatUpdate(chat: chat, kind: .toReview, line: lastLine(threadId: task.threadId), card: nil))
                }
            }
        }
        for room in rooms {
            let chat = Chat.room(room)
            guard !seen.contains(chat.conversationID) else { continue }
            if let held = pendingQueued[room.threadId], !held.isEmpty {
                seen.insert(chat.conversationID)
                out.append(ChatUpdate(chat: chat, kind: .working, line: queuedLine(for: held), card: nil))
            } else if room.busyBotId != nil {
                seen.insert(chat.conversationID)
                out.append(ChatUpdate(chat: chat, kind: .working, line: workingLine(threadId: room.threadId), card: nil))
            } else if room.unread {
                seen.insert(chat.conversationID)
                out.append(ChatUpdate(chat: chat, kind: .toReview, line: lastLine(threadId: room.threadId), card: nil))
            }
        }
        return out.sorted { $0.kind < $1.kind }
    }

    public func chat(forThread threadId: String) -> Chat? {
        if let bot = bot(forThread: threadId) { return .bot(bot) }
        if let room = room(forThread: threadId) { return .room(room) }
        return nil
    }

    /// One line for a thread's held sends. Only a capacity hold waits for a
    /// free slot; a hold behind the running turn is simply queued, and the
    /// pill must not promise a slot it is not waiting for.
    private func queuedLine(for held: [QueuedSend]) -> String {
        if held.count == 1 {
            return held[0].reason == "capacity"
                ? String(localized: "Queued. Waiting for an available slot")
                : String(localized: "Queued")
        }
        return String(localized: "\(held.count) messages queued")
    }

    private func workingLine(threadId: String) -> String {
        if let live = streaming[threadId], !live.isEmpty {
            return PlainText.from(markdown: String(live.suffix(120)))
        }
        // The hidden "On your computer" line is never the working line either.
        if let last = visibleTranscript(forThread: threadId).last(where: { !isHiddenStatusNotice($0) }), last.kind == .activity, let tool = last.tool {
            return tool.name
        }
        return "Working…"
    }

    private func lastLine(threadId: String) -> String {
        guard let last = visibleTranscript(forThread: threadId).last(where: { $0.kind != .digest && !isHiddenStatusNotice($0) }) else { return "" }
        switch last.kind {
        // The new card kinds read as their text until their cards land
        // (WP2), exactly as they did while they decoded as `unknown`.
        case .text, .unknown, .connector, .access, .goalRun, .widget, .roster: return last.withOutsideWriter(PlainText.from(markdown: last.text ?? ""))
        case .options: return PlainText.from(markdown: last.card?.title ?? "")
        case .secret: return last.secret?.label ?? last.text ?? String(localized: "Credential required")
        case .activity: return last.tool?.name ?? ""
        case .screen: return String(localized: "Screenshot")
        case .video: return last.video?.title ?? "Video"
        case .digest: return ""
        case .compaction: return last.compaction?.chipText ?? last.text ?? ""
        case .routineRun: return last.routineRun?.previewLine ?? last.text ?? ""
        }
    }
}

/// #2909: a bot's markdown as readable plain lines (shared/notification-context.ts
/// `notificationContextText`): a table row becomes "Header: value · …",
/// bold, links and code keep their words, a bullet becomes "• ".
public enum NotificationContextLines {
    public static func plain(_ markdown: String) -> String {
        let lines = markdown.replacingOccurrences(of: "\r\n", with: "\n").components(separatedBy: "\n")
        var out: [String] = []
        var header: [String]?
        for (position, raw) in lines.enumerated() {
            let trimmed = raw.trimmingCharacters(in: .whitespaces)
            if trimmed.hasPrefix("```") { continue }
            if isRule(trimmed) { continue }
            // a table row: outer pipes, or (#2909) none, inside a table or
            // as a header whose next line is the |---| rule
            let next = position + 1 < lines.count ? lines[position + 1].trimmingCharacters(in: .whitespaces) : ""
            let tableRow = trimmed.contains("|")
                && (trimmed.hasPrefix("|") || trimmed.hasSuffix("|") || header != nil || (isRule(next) && next.contains("|")))
            if tableRow {
                let cells = cellsOf(trimmed).map { inline($0) }
                if let names = header {
                    let row = cells.enumerated().compactMap { index, cell -> String? in
                        guard !cell.isEmpty else { return nil }
                        let name = index < names.count ? names[index] : ""
                        return !name.isEmpty && name != cell ? "\(name): \(cell)" : cell
                    }
                    if !row.isEmpty { out.append(row.joined(separator: " · ")) }
                } else {
                    header = cells
                }
                continue
            }
            header = nil
            var line = trimmed
            // a heading ("## Résumé"), never a number ("#4187")
            if let range = line.range(of: "^#{1,6}\\s+", options: .regularExpression) { line.removeSubrange(range) }
            if line.hasPrefix("- ") || line.hasPrefix("* ") || line.hasPrefix("+ ") { line = "• " + line.dropFirst(2) }
            let clean = inline(line)
            if clean.isEmpty {
                if let last = out.last, !last.isEmpty { out.append("") }
            } else {
                out.append(clean)
            }
        }
        while out.last == "" { out.removeLast() }
        return out.joined(separator: "\n")
    }

    /// A row's cells: split on pipes outside inline code, `\\|` kept.
    private static func cellsOf(_ row: String) -> [String] {
        var body = Substring(row)
        if body.hasPrefix("|") { body = body.dropFirst() }
        if body.hasSuffix("|"), !body.hasSuffix("\\|") { body = body.dropLast() }
        var cells: [String] = []
        var cell = ""
        var code = false
        var previous: Character?
        for char in body {
            defer { previous = char }
            if char == "`" { code.toggle() }
            if char == "|", previous == "\\" { cell.removeLast(); cell.append(char); continue }
            if char == "|", !code { cells.append(cell); cell = ""; continue }
            cell.append(char)
        }
        cells.append(cell)
        return cells
    }

    private static func isRule(_ line: String) -> Bool {
        guard line.contains("-") else { return false }
        return line.allSatisfy { "|-: ".contains($0) } && line.filter({ $0 == "-" }).count >= 2
    }

    private static func inline(_ text: String) -> String {
        var value = text
        // links keep their words
        if let regex = try? NSRegularExpression(pattern: "!?\\[([^\\]]*)\\]\\([^)]*\\)") {
            value = regex.stringByReplacingMatches(in: value, range: NSRange(value.startIndex..., in: value), withTemplate: "$1")
        }
        for mark in ["**", "__", "~~", "`"] { value = value.replacingOccurrences(of: mark, with: "") }
        return value.split(whereSeparator: \.isWhitespace).joined(separator: " ")
    }
}
