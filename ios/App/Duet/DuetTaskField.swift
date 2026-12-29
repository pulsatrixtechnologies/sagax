// The bar at the bottom of the Tasks place and of a task's own page: one line
// of glass, the words, the microphone, and the round that sends once there is
// something to send. Dictation is the message bar's own (`SpeechDictation`).
import CompanionCore
import SwiftUI

struct DuetTaskField<Leading: View>: View {
    @Environment(\.themePalette) private var palette
    @Binding var text: String
    let prompt: String
    var focused: FocusState<Bool>.Binding
    @ObservedObject var dictation: SpeechDictation
    /// The Tasks place fills its microphone; a task's page draws it plain.
    var filledMic = false
    var showsMic = true
    var busy = false
    /// Something besides words is ready to go.
    var ready = false
    var id: String
    let ears: () async -> SpeechDictation.Ears
    let submit: () -> Void
    @ViewBuilder var leading: () -> Leading

    private var typed: Bool { ready || !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
    private var listening: Bool { dictation.isListening || dictation.isStarting }

    var body: some View {
        HStack(alignment: .bottom, spacing: 0) {
            leading()
            TextField("", text: $text, prompt: Text(verbatim: prompt).foregroundColor(palette.composerPlaceholder.color), axis: .vertical)
                .lineLimit(1...5)
                .focused(focused)
                .font(palette.duetFont(15.5))
                .foregroundStyle(palette.textPrimary.color)
                .tint(palette.caret.color)
                .padding(.vertical, 15)
                .allowsHitTesting(!listening && !dictation.isProcessing && !busy)
                .onHardwareReturn { if typed { send() } }
                .accessibilityLabel(Text(verbatim: prompt))
                .accessibilityIdentifier(id)
            if typed, !listening {
                sendRound
            } else if showsMic {
                mic
            }
        }
        .frame(minHeight: DuetBarMetrics.field)
        .contentShape(Rectangle())
        .onTapGesture { focused.wrappedValue = true }
        .duetGlass(RoundedRectangle(cornerRadius: DuetBarMetrics.field / 2, style: .continuous))
        .animation(.snappy(duration: 0.2), value: typed)
        .onValueChange(of: dictation.transcript) { spoken in
            guard listening || dictation.isProcessing else { return }
            text = Dictation.draft(base: dictation.base, transcript: spoken)
        }
    }

    private func send() {
        guard !busy else { return }
        dictation.stop()
        submit()
    }

    private var sendRound: some View {
        Button(action: send) {
            ZStack {
                Circle().fill(palette.primaryFill.color)
                if busy { ProgressView().controlSize(.small).tint(palette.primaryInk.color) } else {
                    Image(systemName: "arrow.up").font(.system(size: 16, weight: .semibold)).foregroundStyle(palette.primaryInk.color)
                }
            }
            .frame(width: 36, height: 36)
            .frame(width: 52, height: DuetBarMetrics.field)
            .contentShape(Rectangle())
        }
        .buttonStyle(DuetPress())
        .disabled(busy)
        .transition(.scale(scale: 0.7).combined(with: .opacity))
        .accessibilityLabel(Text("Send"))
        .accessibilityIdentifier("\(id)-send")
    }

    private var mic: some View {
        Button {
            Haptics.selection()
            focused.wrappedValue = false
            dictation.toggle(capturing: text, ears: ears)
        } label: {
            Image(systemName: listening ? "stop.fill" : "mic")
                .font(.system(size: listening ? 13 : 18))
                .foregroundStyle((listening ? palette.danger : filledMic ? palette.primaryInk : palette.textPrimary).color)
                .frame(width: 36, height: 36)
                .background { if filledMic { Circle().fill(palette.primaryFill.color) } }
                .frame(width: 52, height: DuetBarMetrics.field)
                .contentShape(Rectangle())
        }
        .buttonStyle(DuetPress())
        .disabled(dictation.isProcessing || busy)
        .transition(.scale(scale: 0.7).combined(with: .opacity))
        .accessibilityLabel(listening ? Text("Stop dictation") : Text("Start dictation"))
        .accessibilityIdentifier("\(id)-mic")
    }
}
