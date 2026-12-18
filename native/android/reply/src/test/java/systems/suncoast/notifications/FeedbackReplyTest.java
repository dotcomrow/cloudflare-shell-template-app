package systems.suncoast.notifications;

import static org.junit.Assert.*;
import org.junit.Test;

public class FeedbackReplyTest {
    private static final String REQUEST_ID = "f77cdbd8-851f-45de-9297-f6eb6083ae40";

    @Test public void acceptsBothReleaseChannelsAndPreservesTheRequestId() {
        for (String channel : new String[]{"preview", "production"}) {
            FeedbackReply reply = FeedbackReply.fromInput("42", channel, REQUEST_ID, "  Thanks!  ");
            assertNotNull(reply);
            assertEquals(channel, reply.releaseChannel);
            assertEquals("42", reply.topicId);
            assertEquals(REQUEST_ID, reply.requestId.toString());
            assertEquals("Thanks!", reply.message);
        }
    }

    @Test public void rejectsMissingAndInvalidInput() {
        assertNull(FeedbackReply.fromInput("42\n", "preview", REQUEST_ID, "Reply"));
        assertNull(FeedbackReply.fromInput("42", "staging", REQUEST_ID, "Reply"));
        assertNull(FeedbackReply.fromInput("42", "preview", "1-2-3-4-5", "Reply"));
        assertNull(FeedbackReply.fromInput("42", "preview", REQUEST_ID, " \n "));
        assertNull(FeedbackReply.fromInput("42", "preview", REQUEST_ID, "💬".repeat(5_001)));
    }
}
