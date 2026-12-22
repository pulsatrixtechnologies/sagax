// Settings > Notifications (#222; matrix DC16 to DC18): what a new message
// or a nudge does on this phone. The desktop's rows, in its order:
// notification sounds, keep notifications on screen, unread count on the
// app icon, nudge sound, and the nudge's shake, which on a phone is a
// haptic. All on by default, kept on this device. A received nudge plays
// the wizz, buzzes and, unless its conversation is open in front, posts a
// local notification that opens it.
import AVFoundation
import CompanionCore
import SwiftUI
import UIKit
import UserNotifications

enum AttentionPrefs {
    static let badgeKey = "companion.prefs.appBadge"
    static let nudgeSoundKey = "companion.prefs.nudgeSound"
    static let nudgeHapticKey = "companion.prefs.nudgeHaptic"
    static let routineReportsKey = "companion.prefs.routineReports"
    static let approvalChimeKey = "companion.prefs.approvalChime"

    static var settings: AttentionSettings {
        let defaults = UserDefaults.standard
        return AttentionSettings(
            sound: NotificationSounds.isEnabled,
            badge: defaults.object(forKey: badgeKey) as? Bool ?? true,
            nudgeSound: defaults.object(forKey: nudgeSoundKey) as? Bool ?? true,
            nudgeHaptic: defaults.object(forKey: nudgeHapticKey) as? Bool ?? true,
            approvalChime: defaults.object(forKey: approvalChimeKey) as? Bool ?? true,
            routineReports: defaults.object(forKey: routineReportsKey) as? Bool ?? true
        )
    }
}

/// Settings > Notifications > Live Activities (Dynamic Island). Off by
/// default (the owner 2026-11-08), for new installs and, once, for existing ones.
enum LiveActivityPrefs {
    static let key = "companion.prefs.liveActivities"
    private static let migratedKey = "companion.prefs.liveActivities.off0865"

    static var isEnabled: Bool {
        UserDefaults.standard.object(forKey: key) as? Bool ?? false
    }

    /// Existing installs: force off one time. Call at launch.
    static func migrateOnce() {
        let defaults = UserDefaults.standard
        guard !defaults.bool(forKey: migratedKey) else { return }
        defaults.set(false, forKey: key)
        defaults.set(true, forKey: migratedKey)
    }
}

/// The approval banner's own sound. On unless this phone turned it off.
enum ApprovalChime {
    static var isEnabled: Bool {
        UserDefaults.standard.object(forKey: AttentionPrefs.approvalChimeKey) as? Bool ?? true
    }
}

/// Which conversation is on screen, for the nudge's "already looking".
@MainActor
final class AttentionCenter {
    static let shared = AttentionCenter()
    var viewingThreadId: String?
    private var player: AVAudioPlayer?
    /// Nudges already played, from the stream or a push (NudgeFrame.dedupKey).
    private var playedNudges: [String] = []

    /// Returns false when this nudge already rang.
    private func firstTime(_ key: String?) -> Bool {
        guard let key else { return true }
        if playedNudges.contains(key) { return false }
        playedNudges.append(key)
        if playedNudges.count > 32 { playedNudges.removeFirst() }
        return true
    }

    /// An APNs push that arrived while the app is in front.
    func presentation(for push: PushPayload, appActive: Bool) -> UNNotificationPresentationOptions {
        let sound: UNNotificationPresentationOptions = NotificationSounds.isEnabled ? [.sound] : []
        if push.kind == .message, push.routineRunId != nil, !AttentionPrefs.settings.routineReports { return [] }
        switch push.kind {
        case .nudge:
            // the stream already shook and rang for it: nothing more
            guard firstTime(push.nudgeKey) else { return [] }
            let settings = AttentionPrefs.settings
            var rang = false
            if settings.nudgeSound { rang = playWizz() }
            if settings.nudgeHaptic { buzz() }
            if !ForegroundNotification.showsSystemBanner(appActive: appActive, viewingThreadId: viewingThreadId, threadId: push.threadId) {
                return []
            }
            let shown: UNNotificationPresentationOptions = [.banner, .list]
            return rang ? shown : shown.union(sound)
        case .settled, .read:
            // a withdrawal is never shown: its banner is taken down instead
            return []
        default:
            if !ForegroundNotification.showsSystemBanner(appActive: appActive, viewingThreadId: viewingThreadId, threadId: push.threadId) {
                return []
            }
            let shown: UNNotificationPresentationOptions = [.banner, .list, .badge]
            return shown.union(sound)
        }
    }

    /// A `nudge` frame addressed to this person.
    func receive(_ nudge: NudgeFrame) {
        guard firstTime(nudge.dedupKey) else { return }
        let decision = NudgeAttention.decide(
            nudge, now: Date().timeIntervalSince1970 * 1000,
            appActive: UIApplication.shared.applicationState == .active,
            viewingThreadId: viewingThreadId, settings: AttentionPrefs.settings
        )
        guard decision.fresh else { return }
        var rang = false
        if decision.sound { rang = playWizz() }
        if decision.haptic { buzz() }
        if decision.notify { NotificationCoordinator.shared.deliverNudge(nudge, ring: !rang && AttentionPrefs.settings.nudgeSound) }
    }

    /// The bundled wizz (`public/nudge.mp3`), mixed with other audio.
    @discardableResult
    func playWizz() -> Bool {
        guard let url = Bundle.main.url(forResource: "nudge", withExtension: "mp3") else { return false }
        do {
            try AVAudioSession.sharedInstance().setCategory(.ambient, options: [.mixWithOthers])
            let player = try AVAudioPlayer(contentsOf: url)
            player.volume = 0.6
            self.player = player
            return player.play()
        } catch {
            return false
        }
    }

    /// The shake's phone equivalent: three heavy taps.
    func buzz() {
        let generator = UIImpactFeedbackGenerator(style: .heavy)
        generator.prepare()
        for step in 0..<3 {
            DispatchQueue.main.asyncAfter(deadline: .now() + Double(step) * 0.12) { generator.impactOccurred() }
        }
    }
}

extension NotificationCoordinator {
    /// A nudge's notification: opens the conversation its line went to.
    func deliverNudge(_ nudge: NudgeFrame, ring: Bool) {
        let content = UNMutableNotificationContent()
        let name = nudge.fromName.trimmingCharacters(in: .whitespacesAndNewlines)
        let display = name.isEmpty ? String(localized: "Someone") : name
        content.title = display
        content.body = String(localized: "Open the conversation to answer.")
        content.sound = ring ? .default : nil
        content.interruptionLevel = .timeSensitive
        if let open = nudge.open {
            content.threadIdentifier = open.threadId
            content.userInfo = ["threadId": open.threadId, "botId": open.groupId, "kind": "nudge"]
        }
        let sender = PushSenderIdentity(
            id: nudge.fromId.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? display : nudge.fromId,
            displayName: display,
            conversationId: nudge.open?.threadId ?? nudge.fromId,
            avatarUrl: nil
        )
        let posted = CommunicationNotification.applyingIntent(content, sender: sender, imageData: nil)
        // the APNs push for the same nudge (apns-collapse-id) replaces it
        let identifier = PushCollapse.identifier(threadId: nudge.open?.threadId, kind: "nudge")
        UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: identifier, content: posted, trigger: nil))
    }
}

struct NotificationsSettingsView: View {
    @Environment(\.themePalette) var themePalette
    @EnvironmentObject private var session: Session
    @AppStorage(NotificationSounds.key) private var sounds = true
    @AppStorage(AttentionPrefs.badgeKey) private var badge = true
    @AppStorage(AttentionPrefs.nudgeSoundKey) private var nudgeSound = true
    @AppStorage(AttentionPrefs.nudgeHapticKey) private var nudgeHaptic = true
    @AppStorage(AttentionPrefs.routineReportsKey) private var routineReports = true
    @AppStorage(AttentionPrefs.approvalChimeKey) private var approvalChime = true
    @AppStorage(LiveActivityPrefs.key) private var liveActivities = false
    @AppStorage(ConnectionNoticePrefs.key) private var connectionNotices = ConnectionNoticePrefs.defaultValue
    @ObservedObject private var talk = PushToTalkController.shared
    @State private var talkBotId = PushToTalkPrefs().botId

    var body: some View {
        SettingsPage(title: "Notifications") {
            // the system's permission first (the root's row says On or Off)
            SettingsCard { SystemNotificationsRow() }
            SettingsSpacer(SettingsMetrics.cardGap)
            SettingsCard {
                SettingsRow(
                    title: "Notification sounds",
                    subtitle: "Play a sound when an agent finishes or needs you.",
                    accessory: .toggle(Binding(get: { sounds }, set: { value in
                        sounds = value
                        Task {
                            await NotificationSounds.set(value, session: session)
                            // the server applies this phone's switches to its pushes
                            await PushRegistrar.shared.sync()
                        }
                    })),
                    identifier: "settings-notification-sounds"
                )
                CardHairline(leadingInset: SettingsMetrics.rowInset)
                SettingsRow(
                    title: "Routine reports",
                    accessory: .toggle(Binding(get: { routineReports }, set: { value in
                        routineReports = value
                        Task { await PushRegistrar.shared.sync() }
                    })),
                    identifier: "settings-routine-reports"
                )
                CardHairline(leadingInset: SettingsMetrics.rowInset)
                SettingsRow(
                    title: "Approval chime",
                    subtitle: "A distinct sound when an approval is waiting.",
                    accessory: .toggle(Binding(get: { approvalChime }, set: { value in
                        approvalChime = value
                        Task { await PushRegistrar.shared.sync() }
                    })),
                    identifier: "settings-approval-chime"
                )
                CardHairline(leadingInset: SettingsMetrics.rowInset)
                SettingsRow(
                    title: "Unread count on the app icon",
                    accessory: .toggle(Binding(get: { badge }, set: { value in
                        badge = value
                        NotificationCoordinator.shared.setBadge(session.state.unreadCount)
                        Task { await PushRegistrar.shared.sync() }
                    })),
                    identifier: "settings-notification-badge"
                )
            }
            SettingsFooter(text: "To keep notifications on screen until you close them, choose the Persistent banner style for Sagax in the iOS Settings app.")
            NotificationSoundChoiceCard()
            SettingsSpacer(SettingsMetrics.cardGap)
            SettingsCard {
                SettingsRow(
                    title: "Nudge sound",
                    subtitle: "Play the nudge sound when someone nudges you.",
                    accessory: .toggle(Binding(get: { nudgeSound }, set: { value in
                        nudgeSound = value
                        Task { await PushRegistrar.shared.sync() }
                    })),
                    identifier: "settings-nudge-sound"
                )
                CardHairline(leadingInset: SettingsMetrics.rowInset)
                SettingsRow(
                    title: "Buzz on nudge",
                    subtitle: "The phone buzzes, as the desktop window shakes.",
                    accessory: .toggle($nudgeHaptic),
                    identifier: "settings-nudge-haptic"
                )
            }
            .task { await NotificationSounds.pull(session) }
            SettingsSpacer(SettingsMetrics.cardGap)
            SettingsCard {
                SettingsRow(
                    title: "Live Activities (Dynamic Island)",
                    subtitle: "Show a bot that works or needs you, with its Allow and Deny buttons, in the Dynamic Island and on the lock screen.",
                    accessory: .toggle(Binding(get: { liveActivities }, set: { value in
                        liveActivities = value
                        Task { await LiveActivityBridge.shared.preferenceChanged() }
                    })),
                    identifier: "settings-live-activities"
                )
            }
            SettingsSpacer(SettingsMetrics.cardGap)
            SettingsCard {
                SettingsRow(
                    title: "Push to Talk",
                    subtitle: "Hold to talk to a bot from the lock screen and the Dynamic Island. Its answer is spoken back.",
                    accessory: .toggle(Binding(get: { talk.phase != .off }, set: { value in
                        Task { if value { await talk.enable() } else { await talk.disable() } }
                    })),
                    identifier: "settings-push-to-talk"
                )
                if talk.phase != .off {
                    CardHairline(leadingInset: SettingsMetrics.rowInset)
                    Menu {
                        ForEach(session.state.bots) { bot in
                            Button {
                                talkBotId = bot.id
                                talk.prefs.botId = bot.id
                                Task { await talk.botChanged() }
                            } label: {
                                if PrimaryBotChoice.bot(chosenId: talkBotId, bots: session.state.bots)?.id == bot.id {
                                    Label(bot.name, systemImage: "checkmark")
                                } else {
                                    Text(verbatim: bot.name)
                                }
                            }
                        }
                    } label: {
                        SettingsRow(
                            title: "Talks to",
                            accessory: .valueChevron(PrimaryBotChoice.bot(chosenId: talkBotId, bots: session.state.bots)?.name ?? String(localized: "a bot"))
                        )
                    }
                    .accessibilityIdentifier("settings-push-to-talk-bot")
                }
            }
            if let problem = talk.problem {
                SettingsFooter(text: LocalizedStringKey(problem))
            }
            SettingsSpacer(SettingsMetrics.cardGap)
            SettingsCard {
                SettingsRow(
                    title: "Connection notices",
                    subtitle: "A line at the top of the chat while the server updates or can't be reached.",
                    accessory: .toggle(Binding(get: { connectionNotices }, set: { value in
                        connectionNotices = value
                        ConnectionNoticeCenter.shared.setEnabled(value)
                    })),
                    identifier: "settings-connection-notices"
                )
            }
            // #3465: « Ce que je reçois », the person's proactive choices
            ProactiveReceiveSection()
            // Presence and read receipts moved to Privacy and security (2026-10-26).
        }
    }
}
