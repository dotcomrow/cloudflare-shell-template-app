package systems.suncoast.notifications;

import android.app.KeyguardManager;
import android.app.Notification;
import android.app.PendingIntent;
import android.app.RemoteInput;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;

/** Creates a direct reply action for a private Signal feedback alert. */
public final class FeedbackReplyAction {
    static final String ACTION = "systems.suncoast.notifications.SIGNAL_FEEDBACK_REPLY";
    static final String RESULT_KEY = "reply_text";

    private FeedbackReplyAction() {}

    public static Notification.Action create(
        Context context, Class<? extends FeedbackReplyReceiver> receiver,
        String topicId, String releaseChannel, String requestId, CharSequence replyLabel, int icon
    ) {
        if (!FeedbackReply.validRoute(topicId, releaseChannel, requestId)) {
            throw new IllegalArgumentException("Invalid feedback notification metadata");
        }
        ComponentName component = new ComponentName(context, receiver);
        try {
            if (context.getPackageManager().getReceiverInfo(component, 0).exported) {
                throw new IllegalArgumentException("The feedback reply receiver must be private");
            }
        } catch (PackageManager.NameNotFoundException error) {
            throw new IllegalArgumentException("Declare the feedback reply receiver in the app manifest", error);
        }

        // RemoteInput must add its text to a mutable intent. Keep the destination explicit
        // and bind the identity to the individual alert instead of sharing one PendingIntent.
        Intent intent = new Intent(ACTION)
            .setComponent(component)
            .setData(replyUri(context, topicId, releaseChannel, requestId))
            .putExtra("topic_id", topicId)
            .putExtra("release_channel", releaseChannel)
            .putExtra("request_id", requestId);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) flags |= PendingIntent.FLAG_MUTABLE;
        PendingIntent pending = PendingIntent.getBroadcast(context, 0, intent, flags);
        Notification.Action.Builder builder = new Notification.Action.Builder(icon, replyLabel, pending)
            .addRemoteInput(new RemoteInput.Builder(RESULT_KEY).setLabel(replyLabel).build());
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) builder.setAuthenticationRequired(true);
        return builder.build();
    }

    static FeedbackReply read(Context context, Intent intent) {
        if (!ACTION.equals(intent.getAction())) return null;
        KeyguardManager keyguard = context.getSystemService(KeyguardManager.class);
        if (keyguard == null || keyguard.isDeviceLocked()) return null;
        String topicId = intent.getStringExtra("topic_id");
        String releaseChannel = intent.getStringExtra("release_channel");
        String requestId = intent.getStringExtra("request_id");
        if (!FeedbackReply.validRoute(topicId, releaseChannel, requestId)
                || !replyUri(context, topicId, releaseChannel, requestId).equals(intent.getData())) return null;
        Bundle input = RemoteInput.getResultsFromIntent(intent);
        return FeedbackReply.fromInput(topicId, releaseChannel, requestId,
            input == null ? null : input.getCharSequence(RESULT_KEY));
    }

    private static Uri replyUri(Context context, String topicId, String environment, String requestId) {
        return new Uri.Builder().scheme("suncoast-notification").authority(context.getPackageName())
            .appendPath("feedback").appendPath(environment).appendPath(topicId).appendPath(requestId).build();
    }
}
