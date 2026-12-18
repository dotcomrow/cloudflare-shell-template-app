package systems.suncoast.notifications;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Subclass in the host app, declare the subclass non-exported, and enqueue authenticated work. */
public abstract class FeedbackReplyReceiver extends BroadcastReceiver {
    @Override
    public final void onReceive(Context context, Intent intent) {
        FeedbackReply reply = FeedbackReplyAction.read(context, intent);
        if (reply != null) enqueueReply(context.getApplicationContext(), reply);
    }

    /**
     * Persist the job promptly. A native worker submits it through the authenticated GraphQL
     * session and uses requestId for retries. Notification metadata does not confer authority.
     */
    protected abstract void enqueueReply(Context context, FeedbackReply reply);
}
