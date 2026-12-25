import CompanionCore
import SwiftUI

struct RoutineScheduleWidgetView: View {
    let routineId: String
    let fallback: AnyView

    @EnvironmentObject private var session: Session
    @Environment(\.desktopChatText) private var desktop
    @Environment(\.locale) private var locale
    @Environment(\.scenePhase) private var scenePhase
    @State private var detail: RoutineScheduleDetail?
    @State private var editing: Routine?
    @State private var busy = false

    private var ink: ChatWidgetInk { .of(desktop) }

    var body: some View {
        Group {
            if let detail {
                card(detail)
            } else {
                fallback
            }
        }
        .task(id: scenePhase) {
            if scenePhase == .active { await reload() }
        }
        .themedSheet(item: $editing) { routine in
            RoutineEditorView(routine: routine) { await reload() }
        }
    }

    private func reload() async {
        let next = await session.loadRoutineSchedule(id: routineId, french: locale.language.languageCode?.identifier == "fr")
        if !Task.isCancelled { detail = next }
    }

    private func card(_ detail: RoutineScheduleDetail) -> some View {
        let routine = detail.routine
        var format = Date.FormatStyle(date: .abbreviated, time: .shortened, locale: locale)
        format.timeZone = TimeZone(identifier: detail.timeZone) ?? .current
        return VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .top) {
                Image(systemName: "calendar.badge.clock").foregroundStyle(ink.accentText)
                Text(routine.name).font(ink.font(15, .semibold))
                Spacer(minLength: 6)
                Text(routine.enabled && routine.suspended == nil ? LocalizedStringKey("Active") : LocalizedStringKey("Paused"))
                    .font(ink.font(12)).foregroundStyle(ink.secondary)
            }
            Text(detail.summary).font(ink.font(14)).foregroundStyle(ink.secondary)
            Text("Next dates").font(ink.font(13, .medium))
            if detail.dates.isEmpty {
                Text("No next run scheduled").font(ink.font(13)).foregroundStyle(ink.secondary)
            }
            ForEach(detail.dates, id: \.self) { at in
                Text(Date(timeIntervalSince1970: at / 1000).formatted(format.weekday(.abbreviated).timeZone(.specificName(.short))))
                    .font(ink.font(14))
                    .monospacedDigit()
            }
            ViewThatFits(in: .horizontal) {
                HStack { actions(routine) }
                VStack(alignment: .leading) { actions(routine) }
            }
            .disabled(busy)
        }
        .padding(14)
        .frame(maxWidth: 600, alignment: .leading)
        .foregroundStyle(ink.ink)
        .background(ink.surface, in: RoundedRectangle(cornerRadius: 20))
        .overlay { RoundedRectangle(cornerRadius: 20).strokeBorder(ink.ring).allowsHitTesting(false) }
    }

    @ViewBuilder private func actions(_ routine: Routine) -> some View {
        if routine.mayEdit {
            Button {
                busy = true
                Task {
                    _ = await session.setRoutineEnabled(routine, enabled: !routine.enabled)
                    await reload()
                    busy = false
                }
            } label: {
                Label(routine.enabled ? LocalizedStringKey("Pause") : LocalizedStringKey("Resume"), systemImage: routine.enabled ? "pause" : "play.circle")
            }
            Button("Edit", systemImage: "pencil") { editing = routine }
        }
        if routine.mayRun {
            Button("Run now", systemImage: "play.fill") {
                busy = true
                Task {
                    _ = await session.runRoutine(routine)
                    busy = false
                }
            }
        }
    }
}
