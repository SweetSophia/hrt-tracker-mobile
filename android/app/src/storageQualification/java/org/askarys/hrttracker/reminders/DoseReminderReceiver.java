package org.askarys.hrttracker.reminders;

import android.app.AlarmManager;
import android.app.NotificationManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Android owns wakeups while the WebView is closed. Every wake reads the current rules. */
public final class DoseReminderReceiver extends BroadcastReceiver {
    @Override public void onReceive(Context context, Intent intent) {
        String action = intent.getAction();
        if (DoseReminders.FIRE.equals(action) || DoseReminders.RECOVER.equals(action)) {
            DoseReminders.refresh(context, true);
        } else if (Intent.ACTION_TIME_CHANGED.equals(action) || Intent.ACTION_TIMEZONE_CHANGED.equals(action)) {
            DoseReminders.clockChanged(context, Intent.ACTION_TIMEZONE_CHANGED.equals(action));
        } else if (Intent.ACTION_BOOT_COMPLETED.equals(action) || Intent.ACTION_MY_PACKAGE_REPLACED.equals(action)
            || AlarmManager.ACTION_SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED.equals(action)
            || NotificationManager.ACTION_APP_BLOCK_STATE_CHANGED.equals(action)
            || NotificationManager.ACTION_NOTIFICATION_CHANNEL_BLOCK_STATE_CHANGED.equals(action)) {
            DoseReminders.refresh(context, false);
        }
    }
}
