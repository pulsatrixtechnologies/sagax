// What waits for an answer in Duet (#9616): one calm card. An approval says
// what the bot wants in a sentence and keeps the request itself under
// Details; a question lists its answers in one card and folds into one line
// once answered; an empty conversation opens with the bot speaking first.
// The rules, the answers and the words are the app's own (`ApprovalDock`,
// `QuestionSheet`): this file only places them.
import CompanionCore
import SwiftUI

/// The card everything that waits wears.
struct DuetWaitCard<Content: View>: View {
    @Environment(\.themePalette) private var palette
    @ViewBuilder var content: () -> Content

    var body: some View {
        VStack(alignment: .leading, spacing: 0, content: content)
            .padding(20)
            .frame(maxWidth: .infinity, alignment: .leading)
            .modifier(DuetWaitSurface())
    }
}

struct DuetWaitSurface: ViewModifier {
    @Environment(\.themePalette) private var palette
    private let shape = RoundedRectangle(cornerRadius: 28, style: .continuous)

    func body(content: Content) -> some View {
        content
            .background(palette.attentionSurface.color, in: shape)
            .overlay { shape.strokeBorder(palette.attentionBorder.color, lineWidth: 1).allowsHitTesting(false) }
    }
}

/// The message bar steps aside while the person writes in a card: the card,
/// its field and the keyboard share the screen.
struct DuetTuck: ViewModifier {
    let away: Bool

    func body(content: Content) -> some View {
        content
            .frame(height: away ? 0 : nil)
            .opacity(away ? 0 : 1)
            .allowsHitTesting(!away)
            .accessibilityHidden(away)
    }
}

// MARK: - Approval

extension ApprovalDock {
    /// The calm card: a mark, the ask, one sentence, Details folded, then the
    /// answer alone on its row and the two ways to say no under it.
    func duetBody(_ pending: PendingApproval, index: Int) -> some View {
        let card = pending.card
        let proposal = ApprovalDockRules.isProposal(card)
        let ask = TeammateAsk.parse(card)
        let risk = ApprovalRiskClassifier.risk(of: card)
        let answers = ApprovalDockRules.actions(for: pending, ownerOrAdmin: session.answersServerCards, hasBot: session.askingBotId(pending, in: chat) != nil)
        let readOnly = ApprovalDockRules.readOnly(readOnlyPool ?? approvals)
        return DuetWaitCard {
            HStack(alignment: .top, spacing: 0) {
                Image(systemName: Self.duetSymbol(card, risk: risk))
                    .font(.system(size: 18)).foregroundStyle(Theme.textPrimary).frame(height: 20)
                    .accessibilityHidden(true)
                Spacer(minLength: 8)
                if stepCount > 1 { stepper(index: index).padding(.top, -4) }
            }
            .padding(.bottom, 12)
            CardRecordText(text: heading(pending))
                .font(Theme.font(15, .semibold))
                .foregroundStyle(Theme.attentionText)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityAddTraits(.isHeader)
                .accessibilityIdentifier("approval-dock-title")
            if let under = pending.parallelTitle.map({ String(localized: "Parallel task · \($0)") }) ?? (proposal ? nil : risk.map(DesktopApprovalText.riskLabel)) {
                Text(verbatim: under)
                    .font(Theme.font(13)).foregroundStyle(Theme.attentionSecondary)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(.top, 5)
                    .accessibilityIdentifier("approval-dock-summary")
            }
            if let ask {
                let ink = ApprovalInk.of(nil, accent: Theme.textPrimary)
                VStack(alignment: .leading, spacing: 8) {
                    if !ask.recipients.isEmpty { TeammateRecipientsView(ask: ask, ink: ink) }
                    TeammateQuoteView(ask: ask, ink: ink)
                }
                .padding(.top, 9)
            } else if proposal, let text = ApprovalHeading.detail(card) {
                // what a proposal proposes is what is decided: in view
                detailBlock(text).padding(.top, 9)
            } else if !proposal {
                CardRecordText(text: Self.plainLine(card, risk: risk))
                    .font(Theme.font(14.5)).lineSpacing(1.6).foregroundStyle(Theme.attentionText)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(.top, 9)
            }
            ApprovalHeldLine(card: card, ink: ApprovalInk(
                ink: Theme.attentionText, secondary: Theme.attentionSecondary, tertiary: Theme.attentionSecondary,
                inset: Theme.inset, hairline: Theme.hairline, accent: Theme.textPrimary,
                success: Theme.success, danger: Theme.danger, font: { Theme.font($0 + 1, $1) }
            ))
            .padding(.top, ApprovalWords.held(card) == nil ? 0 : 8)
            DuetApprovalDetails(
                card: card, showsRequest: !proposal, remembers: duetRemembers(answers, pending), busy: answering,
                fullRequest: proposal ? nil : { detail = pending },
                cancelTurn: answers.cancelTurn ? { run { await session.cancelTurn(for: pending, in: chat) } } : nil
            )
            .id(pending.id)
            if stepCount > 1, readOnly.count > 1 {
                Button {
                    Haptics.selection()
                    run { await session.allowAll(readOnly, in: chat) }
                } label: {
                    Text("Allow all read-only (\(readOnly.count))")
                        .font(Theme.font(13.5, .medium)).foregroundStyle(Theme.attentionSecondary)
                        .frame(minHeight: 36).contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .disabled(answering)
                .accessibilityHint(Text("Allows only the waiting requests that just read data"))
                .accessibilityIdentifier("approval-allow-read-only")
            }
            if answers.waitingForAdmin {
                Text("This command runs on the server: waiting for an admin to approve it.")
                    .font(Theme.font(13)).foregroundStyle(Theme.attentionSecondary)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(.top, 6)
            } else {
                duetAnswers(answers, pending)
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("approval-dock")
        // M-20261210-001: the card's linked copies (CardRecordText.swift)
        .cardRecordTexts(card)
        .sheet(item: $detail) { ApprovalDetailSheet(chat: chat, pending: $0) }
    }

    @ViewBuilder
    private func duetAnswers(_ answers: ApprovalDockActions, _ pending: PendingApproval) -> some View {
        if answers.reviewFirst {
            DuetButton(title: Text(verbatim: String(localized: "approval.review.open", defaultValue: "View the request")), filled: true, busy: answering) { detail = pending }
                .accessibilityIdentifier("approval-review")
                .padding(.top, 6)
        } else {
            DuetButton(title: Text(verbatim: primaryLabel(answers.primary, pending)), filled: true, busy: answering) {
                Haptics.notification(.success)
                run { await session.decide(.allowOnce, on: pending, in: chat) }
            }
            .disabled(answers.primaryDisabled)
            .opacity(answers.primaryDisabled ? 0.45 : 1)
            .accessibilityIdentifier("approval-allow-once")
            .padding(.top, 6)
        }
        DuetFlow(spacing: 10) {
            DuetButton(title: Text(answers.denyIsCancel ? "Cancel" : "Deny"), wide: false) {
                run { await session.decide(.deny, on: pending, in: chat) }
            }
            .accessibilityIdentifier("approval-deny")
            // never a refusal: the bot is told there is no answer
            DuetButton(title: Text("Not right now"), wide: false) {
                run { await session.skipApproval(pending, in: chat) }
            }
            .accessibilityHint(Text(verbatim: WaitingCardWords.skip))
            .accessibilityIdentifier("card-skip-approval-dock")
        }
        .disabled(answering)
        .padding(.top, 10)
    }

    /// The choices that keep an answer, each a row of the details.
    private func duetRemembers(_ answers: ApprovalDockActions, _ pending: PendingApproval) -> [DuetApprovalDetails.Remember] {
        guard !answers.waitingForAdmin, !answers.reviewFirst else { return [] }
        let session = session, chat = chat
        func row(_ title: String, _ id: String, _ decision: @escaping () async -> Void) -> DuetApprovalDetails.Remember {
            .init(id: id, title: title) { run(decision) }
        }
        var rows: [DuetApprovalDetails.Remember] = []
        for choice in ApprovalDockRules.answers(answers) {
            switch choice {
            case .alwaysAllowRule:
                let title = !answers.alwaysAllowFolder ? String(localized: "Always allow")
                    : answers.alwaysAllowFolderWrites ? String(localized: "Always allow changes to this file") : String(localized: "Always allow this file")
                rows.append(row(title, "approval-always-allow") { await session.decide(.alwaysAllowRule, on: pending, in: chat) })
            case .alwaysAllowFolder:
                let title = answers.alwaysAllowFolderWrites
                    ? String(localized: "Always allow changes in the whole folder, deletions included") : String(localized: "Always allow the whole folder")
                rows.append(row(title, "approval-always-allow-folder") { await session.decide(.alwaysAllowFolder, on: pending, in: chat) })
            case .alwaysAllowTool:
                rows.append(row(String(localized: "Always allow"), "approval-always-allow") { await session.decide(.alwaysAllowTool, on: pending, in: chat) })
            case .alwaysAllowCommand:
                rows.append(row(String(localized: "Always allow"), "approval-always-command") { await session.decide(.alwaysAllowCommand, on: pending, in: chat) })
            case .alwaysAllowSession:
                rows.append(row(String(localized: "Always allow"), "approval-always-session") { await session.decide(.alwaysAllowSession, on: pending, in: chat) })
            case .deny, .allowOnce, .review: break
            }
        }
        return rows
    }

    /// What the ask is about, in one line mark.
    static func duetSymbol(_ card: OptionCard, risk: ApprovalRisk?) -> String {
        switch card.tool ?? "" {
        case "Bash", "shell", "execute": "terminal"
        case "Read", "Glob", "Grep", "Write", "Edit", "MultiEdit", "NotebookEdit", "edit", "read": "doc.text"
        case "WebFetch", "WebSearch", "fetch": "globe"
        default:
            if TeammateAsk.parse(card) != nil { "bubble.left.and.bubble.right" } else if ApprovalDockRules.isProposal(card) { "checklist" } else {
                switch risk {
                case .read?: "eye"
                case .write?: "pencil.line"
                case .destructive?: "trash"
                case .execute?: "play"
                case nil: "wrench.adjustable"
                }
            }
        }
    }
}

/// Details, folded: the tool, what runs, when it expires, and the choices
/// that keep an answer.
private struct DuetApprovalDetails: View {
    struct Remember: Identifiable {
        let id: String
        let title: String
        let choose: () -> Void
    }

    let card: OptionCard
    let showsRequest: Bool
    let remembers: [Remember]
    let busy: Bool
    let fullRequest: (() -> Void)?
    let cancelTurn: (() -> Void)?
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var open = false

    private var empty: Bool { !showsRequest && card.expiresAt == nil && remembers.isEmpty && cancelTurn == nil }

    var body: some View {
        if empty {
            Color.clear.frame(height: 8)
        } else {
            Button {
                Haptics.selection()
                withAnimation(reduceMotion ? .easeInOut(duration: 0.2) : .spring(response: 0.38, dampingFraction: 0.86)) { open.toggle() }
            } label: {
                HStack(spacing: 5) {
                    Text("Details")
                    Image(systemName: "chevron.right").font(.system(size: 10, weight: .semibold)).rotationEffect(.degrees(open ? 90 : 0))
                }
                .font(Theme.font(13.5)).foregroundStyle(Theme.attentionSecondary)
                .frame(minHeight: 36).contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(Text("Approval details to review"))
            .accessibilityValue(Text(open ? "Expanded" : "Collapsed"))
            .accessibilityIdentifier("approval-dock-fold")
            if open {
                inset.padding(.bottom, 8).transition(.opacity)
            }
        }
    }

    private var inset: some View {
        VStack(alignment: .leading, spacing: 7) {
            if showsRequest {
                if let tool = card.tool, !tool.isEmpty { fact("Tool") { Text(verbatim: tool).font(Theme.font(14)) } }
                if let text = ApprovalHeading.detail(card) {
                    fact("Request", top: true) {
                        ApprovalTextScroll(maxHeight: 160, ink: Theme.attentionSecondary) {
                            Text(verbatim: text).font(Theme.mono(12.5)).textSelection(.enabled)
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .accessibilityIdentifier("approval-dock-detail")
                        }
                    }
                    CardRecordRefs(text: text)
                }
            }
            if let expires = card.expiresAt {
                fact("Expires") { DuetExpiry(at: Date(timeIntervalSince1970: expires / 1000)) }
            }
            if let fullRequest { row(String(localized: "See the full request"), id: "approval-full-request", action: fullRequest) }
            ForEach(remembers) { choice in row(choice.title, id: choice.id, action: choice.choose) }
            if let cancelTurn { row(String(localized: "Cancel turn"), id: "approval-cancel-turn", action: cancelTurn) }
        }
        .foregroundStyle(Theme.textPrimary)
        .padding(14)
        .background(Theme.inset, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
    }

    /// `top`: the value scrolls and has no first line to stand on.
    private func fact<Value: View>(_ label: LocalizedStringKey, top: Bool = false, @ViewBuilder _ value: () -> Value) -> some View {
        HStack(alignment: top ? .top : .firstTextBaseline, spacing: 0) {
            Text(label).font(Theme.font(13)).foregroundStyle(Theme.textSecondary).frame(width: 78, alignment: .leading)
            value().fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 0)
        }
        .accessibilityElement(children: .combine)
    }

    private func row(_ title: String, id: String, action: @escaping () -> Void) -> some View {
        VStack(spacing: 7) {
            Rectangle().fill(Theme.hairline.opacity(0.6)).frame(height: 0.5)
            Button {
                Haptics.selection()
                action()
            } label: {
                HStack {
                    Text(verbatim: title).font(Theme.font(14)).multilineTextAlignment(.leading).fixedSize(horizontal: false, vertical: true)
                    Spacer(minLength: 8)
                    Image(systemName: "chevron.right").font(.system(size: 11, weight: .semibold)).foregroundStyle(Theme.textTertiary)
                }
                .frame(minHeight: 34).contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .disabled(busy)
            .accessibilityIdentifier(id)
        }
    }
}

/// How long is left, minute by minute.
private struct DuetExpiry: View {
    let at: Date

    var body: some View {
        TimelineView(.periodic(from: .now, by: 1)) { clock in
            Group {
                if clock.date >= at { Text("Expired") } else {
                    let left = ApprovalContent.timeLeft(
                        seconds: max(0, Int(ceil(at.timeIntervalSince(clock.date)))),
                        locale: Locale(identifier: Bundle.main.preferredLocalizations.first ?? "en"))
                    Text("in \(left)")
                }
            }
            .font(Theme.font(14).monospacedDigit())
        }
        .accessibilityLabel(Text(at.formatted(date: .abbreviated, time: .shortened)))
    }
}

/// Two capsules on a row, one under the other when the words need it.
struct DuetFlow<Content: View>: View {
    let spacing: CGFloat
    @ViewBuilder var content: () -> Content

    var body: some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: spacing) { content().fixedSize(horizontal: true, vertical: false) }
            VStack(alignment: .leading, spacing: spacing, content: content)
        }
    }
}

// MARK: - Question

/// An answered question: what was asked and what was said, on one line; the
/// answer goes under it when the two do not fit.
struct DuetAnsweredLine: View {
    let question: String
    let answer: String
    var closed = false

    private var mark: some View {
        Image(systemName: closed ? "xmark" : "checkmark")
            .font(.system(size: 12, weight: .semibold))
            .foregroundStyle(closed ? Theme.attentionSecondary : Theme.success)
            .accessibilityHidden(true)
    }

    private var asked: some View { CardRecordText(text: question).foregroundStyle(Theme.textSecondary) }
    private var said: some View {
        CardRecordText(text: answer).font(Theme.font(13.5, .medium)).foregroundStyle(closed ? Theme.attentionSecondary : Theme.textPrimary)
    }

    var body: some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 10) {
                mark
                asked.lineLimit(1).fixedSize()
                Spacer(minLength: 12)
                said.lineLimit(1).fixedSize()
            }
            HStack(alignment: .firstTextBaseline, spacing: 10) {
                mark
                VStack(alignment: .leading, spacing: 3) {
                    asked.fixedSize(horizontal: false, vertical: true)
                    said.fixedSize(horizontal: false, vertical: true)
                }
                Spacer(minLength: 0)
            }
        }
        .font(Theme.font(13.5))
        .padding(.horizontal, 16)
        .padding(.vertical, 12)
        .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
        .background(Theme.attentionSurface, in: RoundedRectangle(cornerRadius: 22, style: .continuous))
        .overlay { RoundedRectangle(cornerRadius: 22, style: .continuous).strokeBorder(Theme.attentionBorder, lineWidth: 1) }
        .accessibilityElement(children: .combine)
    }
}

/// The skip of a question card, drawn on the row of "Other answer".
private struct DuetQuestionSkipKey: EnvironmentKey {
    static let defaultValue: DuetQuestionSkip? = nil
}

struct DuetQuestionSkip {
    let id: String
    let action: () -> Void
}

extension EnvironmentValues {
    var duetQuestionSkip: DuetQuestionSkip? {
        get { self[DuetQuestionSkipKey.self] }
        set { self[DuetQuestionSkipKey.self] = newValue }
    }
}

/// One answer of a question card: the label, what it means under it, a hair
/// line below. No letter: the row is the button.
struct DuetAnswerRow: View {
    let colors: QuestionSheetColors
    let label: String
    let detail: String?
    let symbol: String?
    let multi: Bool
    let on: Bool
    let settled: Bool
    let dimmed: Bool
    /// "Other answer": quiet, with the skip at its end.
    let other: Bool

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 12) {
                if multi {
                    Image(systemName: on ? "checkmark.circle.fill" : "circle")
                        .font(.system(size: 19, weight: .light)).foregroundStyle(on ? colors.ink : colors.inkSecondary)
                }
                if let symbol { Image(systemName: symbol).font(.system(size: 15)).foregroundStyle(colors.inkSecondary).frame(width: 20) }
                VStack(alignment: .leading, spacing: 2) {
                    CardRecordText(text: other ? String(localized: "Another answer…") : label)
                        .font(Theme.font(15, other ? .regular : .medium))
                        .foregroundStyle(other ? Theme.composerPlaceholder : colors.ink)
                        .fixedSize(horizontal: false, vertical: true)
                    if let detail, !detail.isEmpty { CardMarkdown(source: detail).font(Theme.font(13)).foregroundStyle(colors.inkSecondary) }
                }
                Spacer(minLength: 0)
                if on, !multi, !other { Image(systemName: "checkmark").font(.system(size: 14, weight: .semibold)).foregroundStyle(colors.ink) }
            }
            .frame(minHeight: other ? 44 : detail?.isEmpty == false ? 56 : 48)
            .contentShape(Rectangle())
            if !other { Rectangle().fill(Theme.hairline.opacity(0.6)).frame(height: 0.5) }
        }
        .opacity((settled && !on) || dimmed ? 0.45 : 1)
    }
}

/// A pick that needs no request (the first conversation's two questions, a
/// bot's question drawn in the chat): the same card, a tap sends the words.
struct DuetChoiceCard: View {
    let chat: Chat
    let message: Message
    let card: OptionCard
    @EnvironmentObject private var session: Session
    @State private var answering = false

    var body: some View {
        let colors = QuestionSheetColors(desktop: nil)
        if let pick = OptionCardRules.pick(card) {
            DuetAnsweredLine(question: card.title, answer: pick).accessibilityIdentifier("card-pick-\(message.id)")
        } else {
            QuestionSheet(
                colors: colors, title: card.title, onDismiss: answering ? nil : { dismiss() },
                dismissLabel: String(localized: "Dismiss"), dismissId: "card-dismiss-\(message.id)"
            ) {
                if !card.subtitle.isEmpty {
                    CardMarkdown(source: card.subtitle).font(Theme.font(13)).foregroundStyle(colors.inkSecondary)
                }
                VStack(spacing: 0) {
                    ForEach(Array(card.options.enumerated()), id: \.offset) { position, option in
                        QuestionSheetRow(colors: colors, index: position, label: option, disabled: answering) { choose(option) }
                    }
                }
            }
        }
    }

    private func choose(_ option: String) {
        guard !answering else { return }
        answering = true
        Task {
            if OptionCardRules.isChatQuestion(card) {
                await session.answerChatQuestion(message, in: chat, pick: option)
            } else {
                await session.send(option, to: chat)
            }
            answering = false
        }
    }

    private func dismiss() {
        answering = true
        Task {
            if WaitingCardSkip.waits(card) {
                await session.skipOptionCard(message, in: chat)
            } else {
                await session.dismissOptionCard(message, in: chat)
            }
            answering = false
        }
    }

    /// The cards this one draws in Duet.
    static func draws(_ message: Message) -> Bool {
        guard Theme.isDuet, let card = message.card, !card.options.isEmpty else { return false }
        return OptionCardRules.isChatQuestion(card) || OptionCardRules.isOnboardingCard(message)
    }
}

// MARK: - The empty conversation

/// Nothing was said yet: the bot speaks first, says who it is and offers a
/// way to begin. A tap on a line sends it.
struct DuetGreeting: View {
    @EnvironmentObject private var session: Session
    let bot: Bot
    let begin: (String) -> Void

    private var firstName: String? {
        session.account?.name?.trimmingCharacters(in: .whitespaces).split(separator: " ").first.map(String.init)
    }

    private var starters: [String] {
        [String(localized: "Show me what you can do"), String(localized: "Help me plan my day"), String(localized: "Let's start a project")]
    }

    private var about: String {
        let duty = (bot.description ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let me = String(localized: "I'm \(bot.name).")
        return [me, duty, String(localized: "You can start with:")].filter { !$0.isEmpty }.joined(separator: " ")
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            DuetDateLine(date: .now, first: true)
            VStack(alignment: .leading, spacing: 0) {
                Image(systemName: "cup.and.saucer").font(.system(size: 31, weight: .ultraLight)).frame(height: 38)
                    .padding(.leading, 7).padding(.top, 8).padding(.bottom, 13)
                    .accessibilityHidden(true)
                Group {
                    if let firstName { Text("Hello, \(firstName)") } else { Text("Hello") }
                }
                .font(Theme.font(15, .semibold)).padding(.bottom, 5)
                .accessibilityAddTraits(.isHeader)
                Text(verbatim: about).font(Theme.Font.body).lineSpacing(Theme.bodyLineSpacing)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(.bottom, 4)
                ForEach(Array(starters.enumerated()), id: \.offset) { position, line in
                    Button {
                        Haptics.selection()
                        begin(line)
                    } label: {
                        HStack(alignment: .firstTextBaseline, spacing: 8) {
                            Circle().fill(BubbleColor.theirsText).frame(width: 6, height: 6).padding(.leading, 11).padding(.bottom, 3)
                            DesktopIconView(icon: .messageCircle, size: 14, strokeWidth: 2.1).alignmentGuide(.firstTextBaseline) { $0[.bottom] - 2 }
                            Text(verbatim: line).underline().multilineTextAlignment(.leading).fixedSize(horizontal: false, vertical: true)
                        }
                        .font(Theme.Font.body)
                        .foregroundStyle(Theme.blue)
                        .frame(maxWidth: .infinity, minHeight: 32, alignment: .leading)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(DuetPress())
                    .accessibilityHint(Text("Sends this message"))
                    .accessibilityIdentifier("duet-starter.\(position)")
                }
            }
            .foregroundStyle(BubbleColor.theirsText)
            .padding(.horizontal, 14)
            .padding(.vertical, 13)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(BubbleColor.theirs, in: RoundedRectangle(cornerRadius: DuetThread.cardRadius, style: .continuous))
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("duet-greeting")
        }
    }
}
