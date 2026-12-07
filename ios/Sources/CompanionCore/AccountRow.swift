// The account row of the desktop sidebar (SidebarProfileMenu.tsx, #194,
// #215; matrix DC14, DC15). The phone has no account row: its account
// menu's header line shows the person's title and points, and opens My
// profile (#6476).
//
// - Title and points: the viewer's own only, each while its switch is on
//   ("Show my title", "Show my points"). Other people's rows never show them.
import Foundation

public enum AccountRow {
    /// The title under the person's name, while "Show my title" is on.
    public static func title(_ snapshot: AchievementSnapshot?) -> AchievementText? {
        guard let snapshot, snapshot.settings.showTitle, let id = snapshot.settings.title else { return nil }
        for reward in AchievementDefinition.catalog.flatMap(\.rewards) {
            if case let .title(rewardId, name) = reward, rewardId == id { return name }
        }
        return nil
    }

    /// The points, while "Show my points" is on.
    public static func points(_ snapshot: AchievementSnapshot?) -> Int? {
        guard let snapshot, snapshot.settings.showPoints else { return nil }
        return snapshot.points
    }
}
