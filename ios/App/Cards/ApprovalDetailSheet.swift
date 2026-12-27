// The whole of one permission ask, opened from the approval dock's title
// (the reference design's command approval sheet): a close button, the
// question ("Allow <bot> to run a command?"), its state (waiting, then
// "Allowed once" in green or "Denied" in red once answered here), the
// plain line in a card, where it runs, and the command in a monospace
// block that scrolls. While it waits, Deny and Allow once answer it exactly
// as the dock's buttons do (`Session.decide`); every other choice (Always
// allow, Cancel turn, the stepper) stays on the dock.
import CompanionCore
import SwiftUI

struct ApprovalDetailSheet: View {
    @Environment(\.themePalette) var themePalette
    @EnvironmentObject private var session: Session
    @Environment(\.dismiss) private var dismiss
    let chat: Chat
    let pending: PendingApproval

    private enum Outcome { case allowed, denied }

    @State private var outcome: Outcome?
    @State private var answering = false

    private var card: OptionCard { pending.card }
    private var botName: String { pending.message.from?.name ?? chat.name }
    private var action: ApprovalToolAction {
        if case let .wantsTo(action) = ApprovalHeading.of(card) { return action }
        return .useTool
    }

    /// A request confirmed only once it was read whole [D-20261221-130]: its
    /// text runs down the sheet uncut, and Confirm stands after its last line.
    private var review: Bool { card.reviewPrint != nil }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                GlassCircleButton(systemImage: "xmark", accessibilityLabel: "Close", glyphSize: 16) { dismiss() }
                    .chatGlassRim(Circle())
                    .accessibilityIdentifier("approval-detail-close")
                    .padding(.bottom, 28)

                Text(verbatim: title)
                    .font(.system(size: 22, weight: .semibold))
                    .foregroundStyle(Theme.textPrimary)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityAddTraits(.isHeader)
                    .accessibilityIdentifier("approval-detail-title")
                status
                    .padding(.top, 6)

                if !review, let line = ApprovalHeading.plainLine(card) {
                    // M-20261210-001: the plain line may be what runs (a shell
                    // command's line is the command itself): its words whole,
                    // character for character, and a record it names as a chip
                    // under it, as the dock's summary line draws it
                    descriptionBox(Text(verbatim: line))
                    CardRecordRefs(text: line)
                        .padding(.horizontal, Theme.Profile.textInset)
                        .padding(.top, 8)
                } else if !review, let cardTitle = titleLine {
                    // the card's own title: its words, a record in them as a chip
                    descriptionBox(CardRecordText(text: cardTitle))
                }

                if !review { HStack(spacing: 12) {
                    Text("Runs on")
                        .font(Theme.Font.body)
                        .foregroundStyle(Theme.textPrimary)
                    Spacer(minLength: 12)
                    Text(verbatim: place)
                        .font(Theme.Font.body)
                        .foregroundStyle(Theme.textSecondary)
                        .lineLimit(1)
                }
                .padding(.horizontal, Theme.Profile.textInset)
                .frame(height: Theme.Profile.toggleRow)
                .background(Theme.card, in: RoundedRectangle(cornerRadius: Theme.Metric.cardRadius, style: .continuous))
                .padding(.top, 16)
                .accessibilityElement(children: .combine)
                .accessibilityIdentifier("approval-detail-place") }

                if review {
                    RequestTextView(text: card.subtitle).padding(.top, 22)
                } else if let detail = ApprovalHeading.detail(card) {
                    Text(action == .runCommand ? LocalizedStringKey("Command") : LocalizedStringKey("Details"))
                        .font(Theme.Profile.labelFont)
                        .foregroundStyle(Theme.textTertiary)
                        .padding(.leading, Theme.Profile.textInset)
                        .padding(.top, 28)
                        .padding(.bottom, 8)
                    ScrollView(.vertical) {
                        // M-20261210-001: what runs is shown whole, character for character
                        Text(verbatim: detail)
                            .font(Theme.mono(13))
                            .foregroundStyle(Theme.textSecondary)
                            .textSelection(.enabled)
                            .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    .frame(maxHeight: 220)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(Theme.Profile.textInset)
                    .background(Theme.card, in: RoundedRectangle(cornerRadius: Theme.Metric.cardRadius, style: .continuous))
                    .accessibilityIdentifier("approval-detail-command")
                    // the records it names, beside it
                    CardRecordRefs(text: detail)
                        .padding(.horizontal, Theme.Profile.textInset)
                        .padding(.top, 8)
                }

                // issue #426: the whole request, arguments included (a
                // teammate ask's `<tool> {json}` never shows on the card)
                if !review, let arguments = DesktopApprovalText.arguments(card), arguments != ApprovalHeading.detail(card) {
                    Text("Full request")
                        .font(Theme.Profile.labelFont)
                        .foregroundStyle(Theme.textTertiary)
                        .padding(.leading, Theme.Profile.textInset)
                        .padding(.top, 28)
                        .padding(.bottom, 8)
                    ScrollView(.vertical) {
                        Text(verbatim: arguments)
                            .font(Theme.mono(12))
                            .foregroundStyle(Theme.textSecondary)
                            .textSelection(.enabled)
                            .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    .frame(maxHeight: 260)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(Theme.Profile.textInset)
                    .background(Theme.card, in: RoundedRectangle(cornerRadius: Theme.Metric.cardRadius, style: .continuous))
                    .accessibilityIdentifier("approval-detail-arguments")
                    // M-20261210-001: an argument that is a record the person read here, beside it
                    CardRecordRefs(text: arguments)
                        .padding(.horizontal, Theme.Profile.textInset)
                        .padding(.top, 8)
                }

                if outcome == nil, card.isPending, card.adminApproval != true {
                    buttons.padding(.top, 28)
                }
            }
            .padding(.horizontal, 20)
            .padding(.top, 20)
            .padding(.bottom, 32)
        }
        .background(Theme.bg.ignoresSafeArea())
        .presentationDragIndicator(.hidden)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("approval-detail")
        .cardRecordTexts(card)
    }

    // MARK: Parts

    /// The server's plain question in English, else "Allow <bot> to run a
    /// command?" in the phone's language.
    private var title: String {
        if review {
            return card.routineRequest?.operation?.action == "create"
                ? String(localized: "Confirm this routine") : String(localized: "Confirm this routine change")
        }
        if let request = card.rulesChangeRequest { return request.title }
        // a teammate ask names who it writes to (#426)
        if TeammateAsk.parse(card) != nil { return ApprovalWords.wantsTo(card, name: botName, session: session) }
        return ApprovalHeading.plainTitle(card)
            ?? String(localized: "Allow \(botName) to \(ApprovalDock.phrase(action))?")
    }

    /// The card's title under the question, when the server sent no plain
    /// line and it says more than the question.
    private var titleLine: String? {
        if card.rulesChangeRequest != nil { return nil }
        let text = card.displayTitle.trimmingCharacters(in: .whitespacesAndNewlines)
        return text.isEmpty || text == title ? nil : text
    }

    /// The description's card under the question.
    private func descriptionBox(_ words: some View) -> some View {
        words
            .font(Theme.Font.body)
            .foregroundStyle(Theme.textPrimary)
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(Theme.Profile.textInset)
            .background(Theme.card, in: RoundedRectangle(cornerRadius: Theme.Metric.cardRadius, style: .continuous))
            .padding(.top, 22)
            .accessibilityIdentifier("approval-detail-description")
    }

    /// A member's server command runs on the server; the rest on the
    /// bot's own computer, named after the bot.
    private var place: String {
        card.adminApproval == true ? String(localized: "The server") : String(localized: "\(botName)'s computer")
    }

    @ViewBuilder
    private var status: some View {
        switch outcome {
        case .allowed:
            Text("Allowed once").foregroundStyle(Theme.success)
                .font(Theme.Font.body)
                .accessibilityIdentifier("approval-detail-status")
        case .denied:
            Text("Denied").foregroundStyle(Theme.destructive)
                .font(Theme.Font.body)
                .accessibilityIdentifier("approval-detail-status")
        case nil:
            // opened from a receipt: what the ask became
            if let pill = ApprovalPill.of(card) {
                Text(verbatim: ApprovalWords.pill(pill))
                    .foregroundStyle(pill.tone == .success ? Theme.success : pill.tone == .danger ? Theme.destructive : Theme.textSecondary)
                    .font(Theme.Font.body)
                    .accessibilityIdentifier("approval-detail-status")
            } else {
                Text("Waiting for you").foregroundStyle(Theme.textSecondary)
                    .font(Theme.Font.body)
                    .accessibilityIdentifier("approval-detail-status")
            }
        }
    }

    private var buttons: some View {
        HStack(spacing: 10) {
            answer(review ? String(localized: "Cancel") : String(localized: "Deny"), primary: false, id: "approval-detail-deny") {
                await session.decide(.deny, on: pending, in: chat)
                outcome = .denied
            }
            answer(review ? String(localized: "Confirm") : String(localized: "Allow once"), primary: true, id: "approval-detail-allow") {
                await session.decide(.allowOnce, on: pending, in: chat, read: review)
                outcome = .allowed
            }
        }
    }

    private func answer(_ label: String, primary: Bool, id: String, _ action: @escaping () async -> Void) -> some View {
        Button {
            Haptics.selection()
            answering = true
            Task {
                await action()
                answering = false
            }
        } label: {
            Text(verbatim: label)
                .font(.system(size: 15, weight: .semibold))
                .foregroundStyle(primary ? Theme.accentInk : Theme.textPrimary)
                .frame(maxWidth: .infinity)
                .frame(height: 44)
                .background(Capsule().fill(primary ? Theme.accent : Theme.cardRaised))
                .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .disabled(answering)
        .accessibilityIdentifier(id)
    }
}

/// The whole request of a routine card. The server writes each field on one
/// line (server/routines/routine-card-text.ts), then the instructions after
/// the first blank line: each field is its own row and the instructions a box
/// of their own, so nothing written in one reads as another. Never cut.
private struct RequestTextView: View {
    @Environment(\.themePalette) var themePalette
    let text: String

    var body: some View {
        let parts = RoutineRequestText(text)
        VStack(alignment: .leading, spacing: 16) {
            VStack(alignment: .leading, spacing: 10) {
                ForEach(Array(parts.fields.enumerated()), id: \.offset) { _, field in
                    VStack(alignment: .leading, spacing: 2) {
                        if let label = field.label {
                            Text(verbatim: label)
                                .font(Theme.Profile.labelFont)
                                .foregroundStyle(Theme.textTertiary)
                        }
                        Text(verbatim: field.value)
                            .font(Theme.Font.body)
                            .foregroundStyle(Theme.textPrimary)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    .accessibilityElement(children: .combine)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(Theme.Profile.textInset)
            .background(Theme.card, in: RoundedRectangle(cornerRadius: Theme.Metric.cardRadius, style: .continuous))
            .accessibilityIdentifier("approval-detail-fields")
            if let instructions = parts.instructions {
                VStack(alignment: .leading, spacing: 8) {
                    Text(verbatim: parts.instructionsLabel)
                        .font(Theme.Profile.labelFont)
                        .foregroundStyle(Theme.textTertiary)
                    Text(verbatim: instructions)
                        .font(Theme.Font.body)
                        .foregroundStyle(Theme.textPrimary)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(Theme.Profile.textInset)
                .background(Theme.card, in: RoundedRectangle(cornerRadius: Theme.Metric.cardRadius, style: .continuous))
                .accessibilityIdentifier("approval-detail-instructions")
            }
        }
        .textSelection(.enabled)
    }
}
