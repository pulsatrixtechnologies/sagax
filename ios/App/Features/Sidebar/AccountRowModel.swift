// The desktop sidebar's account row on the phone (#194, #215; matrix DC14,
// DC15). The phone has no account row: the account menu opens on a line with
// the person's own title and points, each while its switch is on, and that
// line opens My profile (#6476), where the routines are.
import CompanionCore
import SwiftUI
import UIKit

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
        return Group {
            if let openProfile {
                // a menu draws an image, a title and a grey line: nothing
                // else of a custom row reaches the system's menu
                Button(action: openProfile) {
                    Image(uiImage: AccountMenuPhoto.image(session.accountPhoto, name: name))
                    Text(verbatim: name)
                    if !subtitle.isEmpty { Text(verbatim: subtitle) }
                }
                .accessibilityHint(Text("Open my profile"))
            } else {
                Text(verbatim: subtitle.isEmpty ? name : "\(name)\n\(subtitle)")
            }
        }
        .accessibilityIdentifier("account-menu.header")
    }
}

/// The person's round photo, or their initials, as the image of a menu row.
@MainActor
enum AccountMenuPhoto {
    static func image(_ photo: UIImage?, name: String, side: CGFloat = 28) -> UIImage {
        let rect = CGRect(x: 0, y: 0, width: side, height: side)
        return UIGraphicsImageRenderer(size: rect.size).image { context in
            UIBezierPath(ovalIn: rect).addClip()
            if let photo, photo.size.width > 0, photo.size.height > 0 {
                let scale = max(side / photo.size.width, side / photo.size.height)
                let size = CGSize(width: photo.size.width * scale, height: photo.size.height * scale)
                photo.draw(in: CGRect(x: (side - size.width) / 2, y: (side - size.height) / 2, width: size.width, height: size.height))
                return
            }
            UIColor.systemGray.setFill()
            context.fill(rect)
            let initials = NSAttributedString(string: People.initials(name), attributes: [
                .font: UIFont.systemFont(ofSize: side * 0.42, weight: .semibold), .foregroundColor: UIColor.white,
            ])
            let bounds = initials.size()
            initials.draw(at: CGPoint(x: (side - bounds.width) / 2, y: (side - bounds.height) / 2))
        }
        .withRenderingMode(.alwaysOriginal)
    }
}
