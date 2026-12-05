import XCTest
@testable import Sagax

final class AboutLicenseTests: XCTestCase {
    func testTheFooterFollowsTheAppLanguageAndFallsBackToTheSystem() {
        let english = "© 2026 Pulsatrix Technologies inc. The core uses the Apache License 2.0. Business features and Apple apps use the PolyForm Noncommercial License 1.0.0 with Pulsatrix terms. Store distribution of those parts or derivatives requires prior written permission."
        let french = "© 2026 Pulsatrix Technologies inc. Le cœur est sous licence Apache 2.0. Les fonctions d’affaires et les apps Apple sont sous licence PolyForm Noncommercial 1.0.0 avec les conditions de Pulsatrix. Il faut une permission écrite préalable pour distribuer ces parties ou leurs dérivés en boutique."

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
