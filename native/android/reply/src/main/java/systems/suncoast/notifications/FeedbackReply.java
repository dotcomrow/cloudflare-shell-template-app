package systems.suncoast.notifications;

import java.util.UUID;
import java.util.regex.Pattern;

/** The same environment and request identity carried by the Apple feedback notification. */
public final class FeedbackReply {
    private static final Pattern TOPIC_ID = Pattern.compile("[1-9][0-9]{0,11}");
    private static final Pattern REQUEST_ID = Pattern.compile(
        "[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}"
    );

    public final String topicId;
    public final String releaseChannel;
    public final UUID requestId;
    public final String message;

    private FeedbackReply(String topicId, String releaseChannel, UUID requestId, String message) {
        this.topicId = topicId;
        this.releaseChannel = releaseChannel;
        this.requestId = requestId;
        this.message = message;
    }

    static boolean validRoute(String topicId, String releaseChannel, String requestId) {
        return topicId != null && TOPIC_ID.matcher(topicId).matches()
            && ("preview".equals(releaseChannel) || "production".equals(releaseChannel))
            && requestId != null && REQUEST_ID.matcher(requestId).matches();
    }

    static FeedbackReply fromInput(String topicId, String releaseChannel, String requestId, CharSequence text) {
        if (!validRoute(topicId, releaseChannel, requestId) || text == null) return null;
        String message = text.toString().trim();
        if (message.isEmpty() || message.codePointCount(0, message.length()) > 5_000) return null;
        return new FeedbackReply(topicId, releaseChannel, UUID.fromString(requestId), message);
    }
}
