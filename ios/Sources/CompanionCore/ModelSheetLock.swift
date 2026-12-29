/// What stays usable in the model sheet while a bot is working.
public enum ModelSheetLock {
    /// The choices stay put while a turn is running, so a tap cannot change
    /// the model under it. Browsing the catalog is not that turn.
    public static func choicesEnabled(saving: Bool, browsingCatalog: Bool, botBusy: Bool) -> Bool {
        if saving { return false }
        if browsingCatalog { return true }
        return !botBusy
    }

    /// Done closes the sheet. A bot that is working locks the choices, not
    /// the way out, and so does opening the catalog beside that turn.
    public static func doneEnabled(saving: Bool, browsingCatalog: Bool, botBusy: Bool) -> Bool {
        _ = (browsingCatalog, botBusy)
        return !saving
    }
}
