import Foundation
import UserNotifications
import XCTest

@testable import SuncoastAppleNotifications

final class FeedbackReplyActionTests: XCTestCase {
    private let requestID = UUID(uuidString: "f77cdbd8-851f-45de-9297-f6eb6083ae40")!

    func testRegistersAnAppleTextInputActionThatRequiresUnlock() throws {
        let category = FeedbackReplyAction.category()
        let action = try XCTUnwrap(category.actions.first as? UNTextInputNotificationAction)

        XCTAssertEqual(category.identifier, FeedbackReplyAction.categoryIdentifier)
        XCTAssertEqual(action.identifier, FeedbackReplyAction.actionIdentifier)
        XCTAssertTrue(action.options.contains(.authenticationRequired))
        XCTAssertFalse(action.options.contains(.foreground))
    }

    func testDecodesAReplyAndPreservesItsEnvironmentAndRequestID() throws {
        for channel in [FeedbackReply.Environment.preview, .production] {
            let reply = try XCTUnwrap(decode(payload: payload(channel: channel.rawValue), text: "  Thanks for the report. \n"))
            XCTAssertEqual(reply.environment, channel)
            XCTAssertEqual(reply.requestID, requestID)
            XCTAssertEqual(reply.topicID, "123")
            XCTAssertEqual(reply.message, "Thanks for the report.")
        }
    }

    func testRejectsMalformedMetadataAndUnrelatedActions() {
        XCTAssertNil(decode(payload: payload(topicID: "0")))
        XCTAssertNil(decode(payload: payload(topicID: "123\n")))
        XCTAssertNil(decode(payload: payload(channel: "staging")))
        XCTAssertNil(decode(payload: payload(requestID: "unknown")))
        XCTAssertNil(decode(payload: [:]))
        XCTAssertNil(decode(payload: payload(), action: UNNotificationDefaultActionIdentifier))
        XCTAssertNil(decode(payload: payload(), category: "OTHER_CATEGORY"))
        XCTAssertNil(decode(payload: payload(), text: " \t "))
        XCTAssertNil(decode(payload: payload(), text: String(repeating: "a", count: 5_001)))
    }

    private func payload(topicID: String = "123", channel: String = "preview", requestID: String? = nil) -> [AnyHashable: Any] {
        [
            "signal_feedback": [
                "version": 1,
                "topic_id": topicID,
                "release_channel": channel,
                "request_id": requestID ?? self.requestID.uuidString,
            ]
        ]
    }

    private func decode(
        payload: [AnyHashable: Any],
        action: String = FeedbackReplyAction.actionIdentifier,
        category: String = FeedbackReplyAction.categoryIdentifier,
        text: String = "A valid reply"
    ) -> FeedbackReply? {
        FeedbackReplyAction.decode(action: action, category: category, metadata: payload, text: text)
    }
}
