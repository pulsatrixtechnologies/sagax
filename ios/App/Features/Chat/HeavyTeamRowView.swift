// A Heavy run in the chat (#5091, the desktop's HeavyTeamRow.tsx and
// HeavyDivision.tsx, #5089, #5090, #5476 / #5487, M-20261127-178; the phone's
// division #5695): every expert is the conversation's bot, exactly as the chat
// header draws it (ChatAvatarView / BotMascotView with the bot unchanged),
// duplicated once per expert in the row and in Thoughts; never a colour per
// expert, an owl or a generic shape. While the team works the bot's mascot
// divides in place into one cell per expert (HeavyDivisionView, owner
// 2026-11-26, M-20261126-122, D-20261126-022 "La division remplace l'orbite",
// D-20261126-037), and once the pile has closed up each cell becomes the bot's
// own avatar again, alive while the run goes with the one speaking at work; an
// expert that failed stays dimmed. While its leader picks the team the row
// shows the bot itself. Beside the drawing "Experts proposing · round 1 of 5 ·
// 6s" or "Experts critiquing · round 2 of 5 · 9s" by the round's kind; under
// it a sentence per seat that refused (M-20261123-040), then, once the team
// has an expert, a live line per expert (a failed one dimmed, saying so first)
// and the leader's step, set off by a hairline on their left as the desktop's
// preview is. After: "Thought for
// 8s · agreed in round 2" (or the leader decided), which opens the Thoughts
// sheet. Auto's choice of Heavy reads in one line above. The state is the
// server's (CompanionCore HeavyTeamLine), and the division's motion is the
// desktop's numbers (CompanionCore HeavyDivisionSim), so one Heavy run looks
// the same on the phone and on the desktop.
import SwiftUI
import UIKit
import CompanionCore

/// One expert of a Heavy run, in the row's pile, the division and the Thoughts
/// sheet: the conversation's bot exactly as the chat's header draws it
/// (ChatAvatarView, the bot unchanged), never a colour, an owl or a shape of
/// its own (M-20261127-178). Only its life is the expert's: at work while it
/// speaks.
private struct ExpertAvatarView: View {
    let chat: Chat
    let size: CGFloat
    var working = false
    var animated = false
    var compactFullBody = false

    var body: some View {
        ChatAvatarView(chat: chat, size: size, state: working ? .thinking : .idle, animated: animated, compactFullBody: compactFullBody)
    }
}

/// A leader's step in the person's words (the desktop's leaderStepText).
private func leaderStepText(_ step: HeavyTeamLine.LeaderStep) -> String {
    switch step.kind {
    case "planned": return String(localized: "Picked the team")
    case "sent": return String(localized: "Sent to the experts")
    case "agreed": return String(localized: "Experts agreed in round \(step.round ?? 0)")
    case "decided": return String(localized: "No agreement after round \(step.round ?? 0): deciding")
    case "writing": return String(localized: "Writing the plan and acting")
    default: return String(localized: "Experts working…")
    }
}

/// "Expert 2 · Security": an expert's name in the preview, the refusals and Thoughts (the desktop's expertName).
private func expertName(n: Int, persona: String?) -> String {
    if let persona { return String(localized: "Expert \(n) · \(persona)") }
    return String(localized: "Expert \(n)")
}

/// Why a seat gave no answer, in the person's words (the desktop's heavyCauseText, M-20261123-040).
private func heavyCauseText(_ cause: String) -> String {
    switch cause {
    case "access": return String(localized: "this account may not use it")
    case "credits": return String(localized: "the account is out of credits")
    case "limit": return String(localized: "the account reached a limit")
    case "model": return String(localized: "the provider does not offer this model")
    case "unavailable": return String(localized: "the provider is not answering")
    case "timeout": return String(localized: "no answer in time")
    default: return String(localized: "the engine stopped with an error")
    }
}

/// One sentence per seat that refused: which model on which engine, the real
/// cause with the provider's status, and what became of its expert (the
/// desktop's refusalText).
private func refusalText(_ refusal: HeavyTeamLine.Refusal) -> String {
    let cause = heavyCauseText(refusal.cause)
    let code = refusal.status.map { " (HTTP \($0))" } ?? ""
    let expert = expertName(n: refusal.n, persona: refusal.persona)
    if let replacement = refusal.replacedBy {
        return String(localized: "\(refusal.modelLabel) on \(refusal.engineLabel) refused: \(cause)\(code). \(expert) went on with \(replacement.modelLabel).")
    }
    return String(localized: "\(refusal.modelLabel) on \(refusal.engineLabel) refused: \(cause)\(code). No other model was free, so \(expert) left the team.")
}

/// A Heavy run's own avatar size in the row (the desktop's 22 px, 22 pt on the phone).
private let heavyAvatarSize: CGFloat = 22
/// A failed expert, dimmed (the desktop's HEAVY_FAILED_OPACITY).
private let heavyFailedOpacity = HeavyDivisionPaint.failedOpacity
/// The ring that cuts an expert of the pile out of the one before it (the desktop's `ring-2`).
private let heavyPileRing = CGFloat(HeavyDivisionPaint.ring)

/// What the row's leading edge draws (the desktop's ExpertsDivision): the bot
/// while its leader picks the team, then its mascot dividing into one cell per
/// expert (its own shape, or a round in its colour for a character or a photo,
/// D-20261126-037), and once the pile has closed up each cell becomes the
/// bot's own avatar again. A run that is over, past its first round, or
/// already shown on this device starts as the pile, and never replays.
private struct ExpertsDivisionView: View {
    let line: HeavyTeamLine
    let chat: Chat
    /// The run's own id (its message): a division plays once per run.
    let runId: String
    let running: Bool
    /// The run was past its first round when the row first showed: it starts as the pile.
    let settled: Bool

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    /// The division reached its pile: the bot's own avatars are in its place.
    @State private var piled: Bool
    @State private var materialStill: HeavyDivisionMaterialStill?
    /// Bumped when a person's own shape was baked off the main thread: draw it now.
    @State private var baked = 0

    init(line: HeavyTeamLine, chat: Chat, runId: String, running: Bool, settled: Bool) {
        self.line = line
        self.chat = chat
        self.runId = runId
        self.running = running
        self.settled = settled
        // a run that is over, one past its first round, or one this device already showed starts as the pile;
        // under Reduce Motion the division lands in its pile on its first frame, which sets it too
        _piled = State(initialValue: !running || settled || HeavyDivisionDriver.hasPlayed(runId))
    }

    private enum Face: Hashable { case leader, dividing, pile }

    var body: some View {
        let art = piled ? nil : HeavyDivisionArtSource.art(for: bot)
        let face = face(art: art)
        ZStack(alignment: .leading) {
            drawing(face: face, art: art)
                .id(face)
                .transition(.opacity)
        }
        .animation(reduceMotion ? nil : .easeOut(duration: 0.6), value: face)
        // Start the material still while the leader is still picking the team.
        .task(id: art?.material) {
            materialStill = nil
            guard let art, let material = art.material else { return }
            let pixels = Int(ceil(100 * heavyAvatarSize / art.span))
            let still = await HeavyDivisionMaterialRenderer.shared.still(material, px: pixels)
            guard !Task.isCancelled else { return }
            materialStill = still
        }
        .task(id: ownShape) {
            guard let ownShape else { return }
            await Task.detached(priority: .userInitiated) {
                _ = ShapeEngineBake.still(ownShape.shape, avatarDef: ownShape.def, flat: ownShape.flat)
            }.value
            baked += 1
        }
        .frame(minWidth: heavyAvatarSize, alignment: .leading)
    }

    /// The bot of the conversation, when the row has one: a room has no single mascot to divide.
    private var bot: Bot? {
        if case let .bot(bot) = chat { return bot }
        return nil
    }

    /// A person's own shape, still being inferred off the main thread (ShapeMascotView).
    private struct OwnShape: Hashable {
        let shape: MascotShape
        let def: MascotAvatarDef
        let flat: Bool
    }

    /// The bot's own shape still being inferred: the row shows the bot meanwhile (ShapeMascotView).
    private var ownShape: OwnShape? {
        guard let bot, let shape = HeavyDivisionArtSource.shape(for: bot), let def = bot.resolvedMascotLook.avatarDef,
              ShapeEngineStill.bakedShape(shape, avatarDef: def) == nil else { return nil }
        let flat = HeavyDivisionArtSource.flatGeometry(for: bot)
        guard !ShapeEngineBake.isReady(shape, avatarDef: def, flat: flat) else { return nil }
        return OwnShape(shape: shape, def: def, flat: flat)
    }

    private func face(art: HeavyDivisionArt?) -> Face {
        if piled { return .pile }
        if line.agents.isEmpty || art == nil { return .leader }
        return .dividing
    }

    @ViewBuilder private func drawing(face: Face, art: HeavyDivisionArt?) -> some View {
        switch face {
        case .pile:
            expertPile
        case .leader:
            ExpertAvatarView(chat: chat, size: heavyAvatarSize, working: false, animated: running)
                .accessibilityIdentifier("heavy-leader-avatar")
        case .dividing:
            if let art {
                HeavyDivisionView(
                    art: art,
                    materialStill: materialStill,
                    count: line.agents.count,
                    running: running,
                    runId: runId,
                    size: heavyAvatarSize,
                    settled: settled,
                    failed: line.agents.map { $0.status == "failed" },
                    onRest: { piled = true }
                )
            }
        }
    }

    /// The bot's own avatar once per expert, alive
    /// while the run goes with the one speaking at work, a failed one dimmed
    /// (the desktop's AgentAvatars). Each sits on a disc of the transcript's
    /// ground two points wider than itself (`rounded-full bg-app ring-2
    /// ring-app`), and every disc is under every avatar: the desktop's avatar
    /// is positioned (`relative`), so the page paints all the discs first and
    /// all the avatars after them, each expert whole, overlapping the one
    /// before it. A disc drawn with its own avatar would cut the one before it.
    private var expertPile: some View {
        ZStack(alignment: .leading) {
            // the discs' layer, then the avatars' layer, laid out by the same row so each disc is under its avatar
            pileRow { _ in
                Color.clear
                    .frame(width: heavyAvatarSize, height: heavyAvatarSize)
                    .background(Circle().fill(HeavyDivisionView.surface).padding(-heavyPileRing))
            }
            pileRow { expert in
                ExpertAvatarView(chat: chat, size: heavyAvatarSize, working: running && expert.speaking == true,
                                 animated: running, compactFullBody: true)
                    .opacity(expert.status == "failed" ? heavyFailedOpacity : 1)
                    .accessibilityIdentifier("heavy-expert-avatar-\(expert.n)")
            }
        }
        .accessibilityLabel(Text("\(line.agents.count) experts"))
        .accessibilityIdentifier("heavy-avatars")
    }

    /// One slot per expert at the step the division's cells end at (the desktop's `-ml-1.5` of 22: 16/22 of the
    /// size), so the swap from the cells to the avatars never moves them.
    private func pileRow<Slot: View>(@ViewBuilder _ slot: @escaping (HeavyTeamLine.Expert) -> Slot) -> some View {
        HStack(spacing: CGFloat(divisionGeometry(Double(heavyAvatarSize)).stack) - heavyAvatarSize) {
            ForEach(Array(line.agents.enumerated()), id: \.offset) { _, expert in slot(expert) }
        }
    }
}

struct HeavyTeamRowView: View {
    let line: HeavyTeamLine
    let chat: Chat
    /// The run's own id (its message): its division plays once.
    var runId: String = ""
    @State private var thoughtsOpen = false
    @ScaledMetric(relativeTo: .footnote) private var headerSize = 13.0
    @ScaledMetric(relativeTo: .footnote) private var headerLineHeight = 20.0

    var body: some View {
        TimelineView(.periodic(from: .now, by: 1)) { context in
            let busy = chat.busy
            let running = line.isRunning(busy: busy)
            let working = (line.phase == "planning" || line.phase == "agents") && busy
            // a row that first shows once the experts are past their first round starts as the pile: their division is long over
            let settled = line.phase == "leader" || line.rounds.contains { $0.endedAt != nil }
            VStack(alignment: .leading, spacing: 4) {
                if let auto = autoText { Text(auto).font(.footnote).foregroundStyle(Theme.textSecondary).accessibilityIdentifier("heavy-auto") }
                Button { thoughtsOpen = true } label: {
                    HStack(alignment: .top, spacing: 8) {
                        if running || !line.agents.isEmpty {
                            ExpertsDivisionView(line: line, chat: chat, runId: runId, running: running, settled: settled)
                                .fixedSize()
                                .frame(minHeight: headerLineHeight)
                                .padding(.trailing, 4)
                        }
                        heading(
                            header(now: context.date.timeIntervalSince1970 * 1000, busy: busy, running: running),
                            outcome: working ? nil : outcomeText
                        )
                        Image(systemName: "chevron.right")
                            .font(.system(size: 14, weight: .semibold))
                            .foregroundStyle(Theme.textTertiary)
                            .frame(width: 14, height: 14)
                            .frame(minHeight: headerLineHeight)
                            .accessibilityHidden(true)
                    }
                    .font(.system(size: headerSize))
                    .padding(.horizontal, 6)
                    .padding(.vertical, 4)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .padding(.leading, -6)
                .accessibilityHint(Text("Open the Thoughts panel"))
                .accessibilityIdentifier("heavy-open")
                // M-20261123-040: the seats that refused, one sentence each (the desktop's data-heavy-refusals)
                if let refusals = line.refusals, !refusals.isEmpty {
                    VStack(alignment: .leading, spacing: 0) {
                        ForEach(Array(refusals.enumerated()), id: \.offset) { _, refusal in
                            Text(verbatim: refusalText(refusal)).fixedSize(horizontal: false, vertical: true)
                        }
                    }
                    .font(.footnote)
                    .foregroundStyle(Theme.textSecondary)
                    .padding(.leading, 6)
                    .accessibilityIdentifier("heavy-refusals")
                }
                if line.showsPreview(busy: busy) {
                    // the live preview, once the team has an expert, set off by its hairline on the left (the desktop's
                    // `border-l border-hairline/60 pl-3`)
                    VStack(alignment: .leading, spacing: 4) {
                        ForEach(line.agents, id: \.n) { expert in
                            HStack(alignment: .firstTextBaseline, spacing: 8) {
                                // a failed expert's name is dimmed, the one speaking reads first (the desktop's ink-tertiary, ink, ink-secondary)
                                Text(expertName(n: expert.n, persona: expert.persona))
                                    .foregroundStyle(expert.status == "failed" ? Theme.textTertiary : expert.speaking == true ? Theme.textPrimary : Theme.textSecondary)
                                    .lineLimit(1).frame(width: 132, alignment: .leading)
                                // a failed expert says so first, its last words after it; it and "Thinking…" are dimmed
                                Text(verbatim: previewText(expert.preview))
                                    .foregroundStyle(expert.previewDimmed ? Theme.textTertiary : Theme.textPrimary)
                                    .lineLimit(1)
                            }
                            .font(.footnote)
                            .accessibilityIdentifier("heavy-agent-\(expert.n)")
                        }
                        // the leader's step, under the experts (the desktop's data-heavy-leader)
                        HStack(alignment: .firstTextBaseline, spacing: 8) {
                            Text("Leader").foregroundStyle(Theme.textSecondary).lineLimit(1).frame(width: 132, alignment: .leading)
                            Text(leaderStepText(line.leaderNow)).foregroundStyle(Theme.textTertiary).lineLimit(1)
                        }
                        .font(.footnote)
                        .accessibilityIdentifier("heavy-leader")
                    }
                    .padding(.leading, 12)
                    .overlay(alignment: .leading) { Rectangle().fill(Theme.hairline.opacity(0.6)).frame(width: 1) }
                    .padding(.leading, 6)
                    .padding(.top, 2)
                    .accessibilityIdentifier("heavy-preview")
                }
            }
        }
        .themedSheet(isPresented: $thoughtsOpen) { HeavyThoughtsSheet(line: line, chat: chat) }
        .accessibilityIdentifier("heavy-team")
    }

    @ViewBuilder private func heading(_ title: String, outcome: String?) -> some View {
        let header = Text(verbatim: title).foregroundColor(Theme.textSecondary)
        if let outcome {
            let conclusion = Text(verbatim: outcome).foregroundColor(Theme.textTertiary)
            Text("\(header) · \(conclusion)")
                .lineSpacing(max(0, headerLineHeight - UIFont.systemFont(ofSize: headerSize).lineHeight))
                .fixedSize(horizontal: false, vertical: true)
                .frame(minHeight: headerLineHeight, alignment: .topLeading)
                .accessibilityIdentifier("heavy-header")
        } else {
            header
                .lineLimit(1)
                .frame(minHeight: headerLineHeight)
                .accessibilityIdentifier("heavy-header")
        }
    }

    /// The header in the person's words (the desktop's heavyHeader): proposing or critiquing by the kind of the
    /// round that runs, `heavy.runningPropose` and `heavy.runningCritique` word for word.
    private func header(now: Double, busy: Bool, running: Bool) -> String {
        let elapsed = ParallelCardState.elapsed(ms: line.thoughtMs(now: now, running: running))
        switch line.header(busy: busy) {
        case .stopped: return String(localized: "Stopped after \(elapsed)")
        case .planning: return String(localized: "Leader picking the team · \(elapsed)")
        case let .proposing(round): return String(localized: "Experts proposing · round \(round) of \(line.maxRounds) · \(elapsed)")
        case let .critiquing(round): return String(localized: "Experts critiquing · round \(round) of \(line.maxRounds) · \(elapsed)")
        case let .betweenRounds(round): return String(localized: "Experts thinking · round \(round) of \(line.maxRounds) · \(elapsed)")
        case .running: return String(localized: "Experts thinking · \(elapsed)")
        case .thought: return String(localized: "Thought for \(elapsed)")
        }
    }

    private var outcomeText: String? {
        let last = line.rounds.last?.n ?? 0
        if line.outcome == "agreed" { return String(localized: "agreed in round \(line.rounds.first { $0.agreed == true }?.n ?? last)") }
        if line.outcome == "decided" { return String(localized: "no agreement after \(last) rounds, the leader decided") }
        return nil
    }

    private var autoText: String? {
        switch line.auto {
        case "risky": return String(localized: "Auto chose Heavy: a risky task.")
        case "big": return String(localized: "Auto chose Heavy: a big task.")
        default: return nil
        }
    }

    /// An expert's live line in the person's words (the desktop's agentPreview and failedPreview): "Did not finish ·
    /// its last words" for one that failed, "Thinking…" (`heavy.agent.working`, « Réfléchit… ») before it writes.
    private func previewText(_ preview: HeavyExpertPreview) -> String {
        switch preview {
        case let .said(text):
            return text
        case let .failed(timeout, said):
            let status = timeout ? String(localized: "No answer in time") : String(localized: "Did not finish")
            guard let said else { return status }
            return String(localized: "\(status) · \(said)")
        case .thinking:
            return String(localized: "heavy.agent.working", defaultValue: "Thinking…")
        case .stopped:
            return String(localized: "Stopped")
        case .nothing:
            return String(localized: "Nothing written")
        }
    }
}

/// The Thoughts sheet (the desktop's ThoughtsPanel.tsx): how it ended, the
/// points still in dispute, then each expert with its persona, seat and one
/// message per round. Each expert's avatar is the conversation's bot
/// (ExpertAvatarView, M-20261127-178).
struct HeavyThoughtsSheet: View {
    let line: HeavyTeamLine
    let chat: Chat
    @Environment(\.dismiss) private var dismiss

    private var outcomeLine: String? {
        let last = line.rounds.last?.n ?? 0
        if line.outcome == "agreed" { return String(localized: "agreed in round \(line.rounds.first { $0.agreed == true }?.n ?? last)") }
        if line.outcome == "decided" { return String(localized: "no agreement after \(last) rounds, the leader decided") }
        return nil
    }

    var body: some View {
        NavigationStack {
            ThemedList(ink: false) {
                Section(header: Text("Leader")) {
                    Text(verbatim: line.leader.modelLabel).foregroundStyle(Theme.textSecondary)
                    // its steps, each at its second of the run (ThoughtsPanel.tsx)
                    ForEach(Array(line.leader.steps.enumerated()), id: \.offset) { _, step in
                        HStack(alignment: .firstTextBaseline, spacing: 12) {
                            Text(verbatim: ParallelCardState.elapsed(ms: step.at - line.startedAt))
                                .font(.footnote.monospacedDigit())
                                .foregroundStyle(Theme.textTertiary)
                                .frame(width: 36, alignment: .leading)
                            Text(leaderStepText(step)).foregroundStyle(Theme.textSecondary)
                        }
                        .accessibilityElement(children: .combine)
                    }
                    // how it ended, as the row says it (ThoughtsPanel.tsx)
                    if let outcome = outcomeLine {
                        Text(verbatim: outcome)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .fixedSize(horizontal: false, vertical: true)
                            .accessibilityIdentifier("heavy-thoughts-outcome")
                    }
                    if line.outcome == "decided", let points = line.disagreements, !points.isEmpty {
                        VStack(alignment: .leading, spacing: 4) {
                            Text("Still in dispute").font(.footnote).foregroundStyle(Theme.textSecondary)
                            ForEach(points, id: \.self) { Text(verbatim: "• \($0)") }
                        }
                    }
                }
                ForEach(Array(line.agents.enumerated()), id: \.element.n) { _, expert in
                    Section(header: HStack(spacing: 6) {
                        ExpertAvatarView(chat: chat, size: 18)
                            .accessibilityIdentifier("heavy-thoughts-avatar-\(expert.n)")
                        Text(expertName(n: expert.n, persona: expert.persona))
                            .lineLimit(1)
                            .layoutPriority(1)
                        Text(verbatim: expert.modelLabel).foregroundStyle(Theme.textSecondary).lineLimit(1)
                        Spacer(minLength: 4)
                        // its last verdict (the desktop's Agrees / Disagrees)
                        if let agrees = expert.agrees {
                            (agrees ? Text("Agrees") : Text("Disagrees")).foregroundStyle(Theme.textTertiary).lineLimit(1).fixedSize()
                        }
                    }) {
                        ForEach(Array(expert.messages.enumerated()), id: \.offset) { round, text in
                            VStack(alignment: .leading, spacing: 2) {
                                Text("Round \(round + 1)").font(.caption).foregroundStyle(Theme.textTertiary)
                                Text(verbatim: text)
                            }
                        }
                        if let live = expert.live { Text(verbatim: live) }
                        if let error = expert.error { Text(verbatim: error).foregroundStyle(Theme.warning) }
                    }
                }
            }
            .navigationTitle(Text("Thoughts"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) { Button { dismiss() } label: { Text("Done") } }
            }
        }
    }
}
