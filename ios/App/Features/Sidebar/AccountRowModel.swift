// The desktop sidebar's account row on the phone (#194, #215; matrix DC14,
// DC15). The phone has no account row: the account menu opens on a line with
// the person's own title and points, each while its switch is on, and that
// line opens My profile (#6476), where the routines are.
import CompanionCore
import SwiftUI

/// The account menu's first line: the person's name, their title and their
/// points (each while its switch is on), as on the desktop's own row.
struct AccountMenuHeader: View {
    var openProfile: (() -> Void)? = nil
    @EnvironmentObject private var session: Session
    @ObservedObject private var achievements = AchievementStore.shared
    @ObservedObject private var people = PeopleDirectory.shared

    var body: some View {
        let snapshot = achievements.status == .ready ? achievements.snapshot : nil
        let name = session.account?.name ?? session.account?.email ?? session.connection?.name ?? String(localized: "You")
        var parts: [String] = []
        if let title = AccountRow.title(snapshot) {
            parts.append(title.resolved(AchievementLanguage.current ?? Locale.current.language.languageCode?.identifier))
        }
        if let points = AccountRow.points(snapshot) {
            let formatter = NumberFormatter()
            formatter.numberStyle = .decimal
            parts.append(String(localized: "\(formatter.string(from: NSNumber(value: points)) ?? String(points)) points"))
        }
        var subtitle = parts.joined(separator: " · ")
        if let id = session.account?.principalId, let entry = people.presence.entry(id) {
            let words = PresenceDot.words(entry)
            subtitle = subtitle.isEmpty ? words : "\(subtitle) · \(words)"
        }
        let label = Text(verbatim: subtitle.isEmpty ? name : "\(name)\n\(subtitle)")
        return Group {
            if let openProfile {
                Button(action: openProfile) {
                    HStack(spacing: 10) {
                        AccountPhoto(photo: session.accountPhoto, name: name, size: 28)
                        label
                        Spacer(minLength: 0)
                        Image(systemName: "chevron.right")
                    }
                    .frame(minHeight: 44)
                    .contentShape(Rectangle())
                }
                .accessibilityHint(Text("Open my profile"))
            } else {
                label
            }
        }
        .accessibilityIdentifier("account-menu.header")
    }
}
