import Foundation
import UserNotifications

public struct FeedbackReply: Equatable, Sendable {
    public enum Environment: String, Sendable {
        case preview
        case production
    }

    public let topicID: String
    public let environment: Environment
    public let requestID: UUID
    public let message: String
}

public enum FeedbackReplyAction {
    public static let categoryIdentifier = "SUNCOAST_SIGNAL_FEEDBACK"
    public static let actionIdentifier = "SUNCOAST_SIGNAL_FEEDBACK_REPLY"

    public static func register(with center: UNUserNotificationCenter = .current()) async {
        var categories = await center.notificationCategories()
        categories = categories.filter { $0.identifier != categoryIdentifier }
        categories.insert(category())
        center.setNotificationCategories(categories)
    }

    public static func reply(for response: UNNotificationResponse) -> FeedbackReply? {
        guard let input = response as? UNTextInputNotificationResponse else { return nil }
        let content = input.notification.request.content
        return decode(
            action: input.actionIdentifier,
            category: content.categoryIdentifier,
            metadata: content.userInfo,
            text: input.userText
        )
    }

    static func category() -> UNNotificationCategory {
        let reply = UNTextInputNotificationAction(
            identifier: actionIdentifier,
            title: String(localized: "Reply"),
            options: [.authenticationRequired],
            textInputButtonTitle: String(localized: "Send"),
            textInputPlaceholder: String(localized: "Reply to feedback")
        )
        return UNNotificationCategory(
            identifier: categoryIdentifier,
            actions: [reply],
            intentIdentifiers: []
        )
    }

    static func decode(
        action: String,
        category: String,
        metadata: [AnyHashable: Any],
        text: String
    ) -> FeedbackReply? {
        guard action == actionIdentifier,
              category == categoryIdentifier,
              let feedback = metadata["signal_feedback"] as? [String: Any],
              feedback["version"] as? Int == 1,
              let topicID = feedback["topic_id"] as? String,
              topicID.range(of: #"\A[1-9][0-9]{0,11}\z"#, options: .regularExpression) != nil,
              let channel = feedback["release_channel"] as? String,
              let environment = FeedbackReply.Environment(rawValue: channel),
              let rawRequestID = feedback["request_id"] as? String,
              let requestID = UUID(uuidString: rawRequestID)
        else { return nil }

        let message = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !message.isEmpty, message.unicodeScalars.count <= 5_000 else { return nil }

        return FeedbackReply(
            topicID: topicID,
            environment: environment,
            requestID: requestID,
            message: message
        )
    }
}
