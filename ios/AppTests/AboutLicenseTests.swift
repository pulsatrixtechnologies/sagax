import XCTest
@testable import Sagax

final class AboutLicenseTests: XCTestCase {
    func testTheFooterFollowsTheAppLanguageAndFallsBackToTheSystem() {
        let english = "© 2026 Pulsatrix Technologies inc. Core open source under the Apache License 2.0; business features and Apple apps under the PolyForm Noncommercial License 1.0.0."
        let french = "© 2026 Pulsatrix Technologies inc. Cœur en code source ouvert sous licence Apache 2.0 ; fonctions d'affaires et apps Apple sous licence PolyForm Noncommercial 1.0.0."

        let defaults = UserDefaults.standard
        let previousLanguage = defaults.object(forKey: PrefKey.language)
        defer { defaults.set(previousLanguage, forKey: PrefKey.language) }

        for (language, expected) in [(AppLanguage.english, english), (.french, french)] {
            defaults.set(language.rawValue, forKey: PrefKey.language)
            XCTAssertEqual(AboutLicense.footer, expected, language.rawValue)
        }

        defaults.set(AppLanguage.system.rawValue, forKey: PrefKey.language)
        XCTAssertEqual(AboutLicense.footer, Bundle.main.localizedString(forKey: english, value: english, table: nil))
    }
}
