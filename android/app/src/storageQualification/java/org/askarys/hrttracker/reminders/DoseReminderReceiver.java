package org.askarys.hrttracker.reminders;

import android.app.AlarmManager;
import android.app.NotificationManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.util.Log;

/** Android owns wakeups while the WebView is closed. Every wake reads the current rules. */
public final class DoseReminderReceiver extends BroadcastReceiver {
    @Override public void onReceive(Context context, Intent intent) {
        String action = intent.getAction();
        if (action == null) return;
        Context app = context.getApplicationContext();
        Runnable work = switch (action) {
            case DoseReminders.FIRE -> () -> DoseReminders.refresh(app, true);
            case DoseReminders.RECOVER -> () -> DoseReminders.refresh(app, true,
                intent.getIntExtra(DoseReminders.RECOVERY_ATTEMPT, 1));
            case Intent.ACTION_TIME_CHANGED -> () -> DoseReminders.clockChanged(app, false);
            case Intent.ACTION_TIMEZONE_CHANGED -> () -> DoseReminders.clockChanged(app, true);
            case Intent.ACTION_BOOT_COMPLETED, Intent.ACTION_MY_PACKAGE_REPLACED,
                AlarmManager.ACTION_SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED,
                NotificationManager.ACTION_APP_BLOCK_STATE_CHANGED,
                NotificationManager.ACTION_NOTIFICATION_CHANNEL_BLOCK_STATE_CHANGED -> () -> DoseReminders.refresh(app, false);
            default -> null;
        };
        if (work == null) return;
        PendingResult pending = goAsync();
        DoseReminders.WORKER.executeWake(() -> {
            try {
                work.run();
            } catch (RuntimeException unavailable) {
                Log.w("DoseReminders", "Reminder reconciliation could not finish.");
            } finally {
                pending.finish();
            }
        });
    }
}
