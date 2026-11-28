import XCTest
@testable import CompanionCore

final class DeviceMarketingModelTests: XCTestCase {
    func testKnownIPhoneIdentifiersMapToMarketingNames() {
        XCTAssertEqual(DeviceMarketingModel.name(forIdentifier: "iPhone17,1"), "iPhone 16 Pro")
        XCTAssertEqual(DeviceMarketingModel.name(forIdentifier: "iPhone17,2"), "iPhone 16 Pro Max")
        XCTAssertEqual(DeviceMarketingModel.name(forIdentifier: "iPhone17,3"), "iPhone 16")
        XCTAssertEqual(DeviceMarketingModel.name(forIdentifier: "iPhone17,4"), "iPhone 16 Plus")
        XCTAssertEqual(DeviceMarketingModel.name(forIdentifier: "iPhone17,5"), "iPhone 16e")
        XCTAssertEqual(DeviceMarketingModel.name(forIdentifier: "iPhone18,1"), "iPhone 17 Pro")
        XCTAssertEqual(DeviceMarketingModel.name(forIdentifier: "iPhone18,3"), "iPhone 17")
        XCTAssertEqual(DeviceMarketingModel.name(forIdentifier: "iPhone18,4"), "iPhone Air")
        XCTAssertEqual(DeviceMarketingModel.name(forIdentifier: "iPhone16,1"), "iPhone 15 Pro")
    }

    func testKnownIPadIdentifiersMapToMarketingNames() {
        XCTAssertEqual(DeviceMarketingModel.name(forIdentifier: "iPad16,5"), "iPad Pro 13-inch (M4)")
        XCTAssertEqual(DeviceMarketingModel.name(forIdentifier: "iPad16,3"), "iPad Pro 11-inch (M4)")
        XCTAssertEqual(DeviceMarketingModel.name(forIdentifier: "iPad15,3"), "iPad Air 11-inch (M3)")
    }

    func testUnknownIdentifierFallsBackToFamilyOrUIModel() {
        XCTAssertEqual(DeviceMarketingModel.name(forIdentifier: "iPhone99,1"), "iPhone")
        XCTAssertEqual(DeviceMarketingModel.name(forIdentifier: "iPad99,1"), "iPad")
        XCTAssertEqual(DeviceMarketingModel.name(forIdentifier: "arm64", uiModel: "iPhone"), "iPhone")
        XCTAssertEqual(DeviceMarketingModel.name(forIdentifier: "x86_64", uiModel: "iPad"), "iPad")
        XCTAssertEqual(DeviceMarketingModel.name(forIdentifier: "arm64"), "iPhone")
    }

    func testWhitespaceAroundIdentifierIsIgnored() {
        XCTAssertEqual(DeviceMarketingModel.name(forIdentifier: "  iPhone17,1  "), "iPhone 16 Pro")
    }

    func testSessionLabelKeepsCustomNameBesideModel() {
        XCTAssertEqual(
            DeviceMarketingModel.sessionLabel(model: "iPhone 16 Pro", name: "Ada's iPhone"),
            "iPhone 16 Pro · Ada's iPhone"
        )
        XCTAssertEqual(
            DeviceMarketingModel.sessionLabel(model: "  ", name: "Ada's iPhone"),
            "Ada's iPhone"
        )
        XCTAssertEqual(
            DeviceMarketingModel.sessionLabel(model: "iPhone 16 Pro", name: "iphone 16 pro"),
            "iPhone 16 Pro"
        )
    }
}
