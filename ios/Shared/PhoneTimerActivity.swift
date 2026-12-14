import ActivityKit
import AlarmKit
import SwiftUI
import WidgetKit

@available(iOS 26.0, *)
struct PhoneTimerMetadata: AlarmMetadata {
    /// The name the bot gave the timer; nil for an unnamed one.
    var label: String?
}

@available(iOS 26.0, *)
struct PhoneTimerCountdown: View {
    let mode: AlarmPresentationState.Mode

    var body: some View {
        Group {
            switch mode {
            case .countdown(let value):
                Text(timerInterval: value.startDate...max(value.startDate, value.fireDate), countsDown: true)
            case .paused(let value):
                Text(Duration.seconds(max(0, value.totalCountdownDuration - value.previouslyElapsedDuration)), format: .time(pattern: .minuteSecond))
            case .alert:
                Image(systemName: "bell.fill")
            @unknown default:
                Image(systemName: "timer")
            }
        }
        .monospacedDigit()
        .lineLimit(1)
        .minimumScaleFactor(0.6)
    }
}

@available(iOS 26.0, *)
struct PhoneTimerBanner: View {
    let mode: AlarmPresentationState.Mode
    var label: String?

    var body: some View {
        HStack {
            Group {
                if let label { Label(label, systemImage: "timer") } else { Label("Timer", systemImage: "timer") }
            }
            .font(.headline)
            .lineLimit(1)
            Spacer()
            PhoneTimerCountdown(mode: mode)
                .font(.largeTitle)
                .multilineTextAlignment(.trailing)
        }
        .padding()
    }
}

@available(iOS 26.0, *)
struct PhoneTimerActivity: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: AlarmAttributes<PhoneTimerMetadata>.self) { context in
            PhoneTimerBanner(mode: context.state.mode, label: context.attributes.metadata?.label)
        } dynamicIsland: { context in
            DynamicIsland {
                DynamicIslandExpandedRegion(.center) {
                    PhoneTimerBanner(mode: context.state.mode, label: context.attributes.metadata?.label)
                }
            } compactLeading: {
                Image(systemName: "timer")
            } compactTrailing: {
                PhoneTimerCountdown(mode: context.state.mode).frame(width: 56)
            } minimal: {
                Image(systemName: "timer")
            }
        }
    }
}
