package org.askarys.hrttracker.reminders;

import android.app.AlarmManager;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TimeZone;
import java.util.TreeSet;
import java.util.UUID;
import org.askarys.hrttracker.spike.MainActivity;
import org.askarys.hrttracker.spike.R;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** Stores only local recurrence fields, opaque targets and generic notification copy. */
final class DoseReminders {
    static final String FIRE = "org.askarys.hrttracker.reminder.FIRE";
    static final String OPEN = "org.askarys.hrttracker.reminder.OPEN";
    static final String CHANNEL = "dose-reminders";
    private static final String PREFS = "hrt_dose_reminders";
    private static final int NOTIFICATION_ID = 1;
    private static final long LATE_WINDOW_MS = 4 * 3_600_000L;
    private static final long FALLBACK_DELAY_MS = 5 * 60_000L;
    private static final int MIN_DAY = -719528;
    private static final int MAX_DAY = 2932896;

    private record Series(ReminderSchedule.Rule rule, long since) {
        String identity() { return rule.planKey + "/" + rule.firstDay + "/" + rule.intervalDays + "/" + rule.minuteOfDay; }
    }

    private record Copy(String title, String body, String channel) {}
    private record Config(List<Series> series, Copy copy) {}

    private record Target(String planKey, int day, int minuteOfDay) {
        String key() { return planKey + "/" + day + "/" + minuteOfDay; }

        JSONObject json() throws JSONException {
            return new JSONObject().put("planKey", planKey).put("day", day).put("minuteOfDay", minuteOfDay);
        }
    }

    private record Delivery(Target target, String token) {
        String tag() { return "reminder/" + token; }
    }

    private DoseReminders() {}

    private static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    static boolean enabled(Context context) { return prefs(context).getBoolean("enabled", false); }

    static boolean notificationsAllowed(Context context) {
        if (!NotificationManagerCompat.from(context).areNotificationsEnabled()) return false;
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return true;
        NotificationChannel channel = context.getSystemService(NotificationManager.class).getNotificationChannel(CHANNEL);
        return channel == null || channel.getImportance() != NotificationManager.IMPORTANCE_NONE;
    }

    static boolean exactAlarmsAllowed(Context context) {
        return Build.VERSION.SDK_INT < Build.VERSION_CODES.S
            || context.getSystemService(AlarmManager.class).canScheduleExactAlarms();
    }

    static synchronized boolean setEnabled(Context context, boolean enabled) {
        SharedPreferences preferences = prefs(context);
        SharedPreferences.Editor edit = preferences.edit().putBoolean("enabled", enabled);
        if (!enabled) {
            // Persist the opt-out before any scheduled receiver can read it.
            edit.remove("config").remove("cursor").remove("notificationAccess").remove("deliveries");
        }
        List<Delivery> old = enabled ? Collections.emptyList() : deliveries(preferences);
        if (!edit.commit()) return false;
        if (!enabled) {
            cancelAlarms(context);
            for (Delivery entry : old) cancelNotification(context, entry);
        } else {
            refresh(context, false);
        }
        return true;
    }

    static synchronized boolean replace(Context context, JSONArray rules, JSONObject text) throws JSONException {
        if (!enabled(context)) return true;
        SharedPreferences preferences = prefs(context);
        long now = System.currentTimeMillis();
        Config previous = config(preferences);
        Map<String, Long> sinceBySeries = new HashMap<>();
        for (Series series : previous.series()) sinceBySeries.put(series.identity(), series.since());
        if (rules.length() > 4096) throw new JSONException("Too many reminder rules");
        Copy copy = new Copy(copyText(text, "title"), copyText(text, "body"), copyText(text, "channel"));
        JSONArray schedule = new JSONArray();
        for (int index = 0; index < rules.length(); index++) {
            JSONObject incoming = rules.getJSONObject(index);
            ReminderSchedule.Rule rule = readRule(incoming);
            long since = sinceBySeries.getOrDefault(new Series(rule, now).identity(), now);
            schedule.put(ruleJson(rule).put("since", since));
        }
        JSONObject snapshot = new JSONObject()
            .put("rules", schedule).put("title", copy.title()).put("body", copy.body()).put("channel", copy.channel());
        String serialized = snapshot.toString();
        if (serialized.length() > 256_000) throw new JSONException("Reminder schedule is too large");
        if (serialized.equals(preferences.getString("config", ""))) return true;
        if (!preferences.edit().putString("config", serialized).commit()) return false;
        createChannel(context, copy);
        refresh(context, false);
        return true;
    }

    static synchronized void clockChanged(Context context) {
        if (!enabled(context)) return;
        SharedPreferences preferences = prefs(context);
        // Discard pending epochs from the old clock. Civil times remain intact.
        // A negative clock correction can also move installation times into the future.
        long now = System.currentTimeMillis();
        SharedPreferences.Editor edit = preferences.edit().putLong("cursor", now);
        try {
            JSONObject cfg = new JSONObject(preferences.getString("config", "{}"));
            JSONArray rules = cfg.getJSONArray("rules");
            for (int i = 0; i < rules.length(); i++) {
                JSONObject rule = rules.getJSONObject(i);
                if (rule.getLong("since") > now) rule.put("since", now);
            }
            edit.putString("config", cfg.toString());
        } catch (JSONException absent) {
            // The setting can be enabled before the WebView first submits rules.
        }
        if (!edit.commit()) return;
        refresh(context, false);
    }

    static synchronized void refresh(Context context, boolean fire) {
        SharedPreferences preferences = prefs(context);
        if (!preferences.getBoolean("enabled", false)) return;
        Config config = config(preferences);
        boolean allowed = notificationsAllowed(context);
        long now = System.currentTimeMillis();
        TimeZone zone = TimeZone.getDefault();
        int day = ReminderSchedule.dayAt(now, zone);
        long dayStart = ReminderSchedule.atTime(day, 0, zone);
        long cursor = preferences.getBoolean("notificationAccess", false)
            ? preferences.getLong("cursor", now) : now;
        long earliest = Math.max(Math.max(cursor, now - LATE_WINDOW_MS), dayStart - 1);
        Map<String, Delivery> ledger = new HashMap<>();
        for (Delivery sent : deliveries(preferences)) {
            Target target = sent.target();
            if (!allowed || target.day() != day || !contains(config, target)
                || ReminderSchedule.atTime(target.day(), target.minuteOfDay(), zone) > now) {
                cancelNotification(context, sent);
                sent = new Delivery(target, "");
            }
            if (Math.abs((long) target.day() - day) <= 2) ledger.put(target.key(), sent);
        }

        List<Delivery> toPost = new ArrayList<>();
        long next = Long.MAX_VALUE;
        if (allowed) {
            for (Series entry : config.series()) {
                ReminderSchedule.Rule rule = entry.rule();
                long after = Math.max(earliest, entry.since());
                int candidate = rule.nextDay(Math.max(day, ReminderSchedule.dayAt(after, zone)));
                while (candidate <= MAX_DAY) {
                    long at = ReminderSchedule.atTime(candidate, rule.minuteOfDay, zone);
                    Target target = new Target(rule.planKey, candidate, rule.minuteOfDay);
                    if (at > after && !ledger.containsKey(target.key())) {
                        if (fire && candidate == day && at <= now) {
                            Delivery sent = new Delivery(target, UUID.randomUUID().toString());
                            ledger.put(target.key(), sent);
                            toPost.add(sent);
                        } else {
                            next = Math.min(next, at);
                            break;
                        }
                    }
                    candidate = rule.nextDay(candidate + 1);
                }
            }
        }
        try {
            if (!preferences.edit().putString("deliveries", deliveryJson(ledger.values()).toString())
                .putBoolean("notificationAccess", allowed).putLong("cursor", fire || !allowed ? now : cursor).commit()) {
                cancelAlarms(context);
                return;
            }
        } catch (JSONException invalid) {
            cancelAlarms(context);
            return;
        }
        if (!toPost.isEmpty()) {
            createChannel(context, config.copy());
            for (Delivery delivery : toPost) post(context, delivery, config.copy());
        }
        if (next == Long.MAX_VALUE) cancelAlarms(context);
        else arm(context, Math.max(next, now + 1));
    }

    static synchronized JSONObject take(Context context, String token) throws JSONException {
        if (!enabled(context) || !notificationsAllowed(context) || token == null) return null;
        SharedPreferences preferences = prefs(context);
        List<Delivery> ledger = deliveries(preferences);
        for (int index = 0; index < ledger.size(); index++) {
            Delivery sent = ledger.get(index);
            if (!token.equals(sent.token())) continue;
            ledger.set(index, new Delivery(sent.target(), ""));
            if (!preferences.edit().putString("deliveries", deliveryJson(ledger).toString()).commit()) return null;
            cancelNotification(context, sent);
            return sent.target().json();
        }
        return null;
    }

    private static boolean contains(Config config, Target target) {
        for (Series entry : config.series()) {
            ReminderSchedule.Rule rule = entry.rule();
            if (rule.planKey.equals(target.planKey()) && rule.minuteOfDay == target.minuteOfDay()
                && rule.includes(target.day())) return true;
        }
        return false;
    }

    private static void arm(Context context, long when) {
        AlarmManager alarms = context.getSystemService(AlarmManager.class);
        PendingIntent exact = alarmIntent(context, 0);
        PendingIntent fallback = alarmIntent(context, 1);
        if (exactAlarmsAllowed(context)) {
            try {
                // Retain an inexact wakeup if Android removes an exact alarm after revocation.
                alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, when + FALLBACK_DELAY_MS, fallback);
                alarms.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, when, exact);
                return;
            } catch (SecurityException revoked) {
                // Exact access changed during reconciliation.
            }
        }
        alarms.cancel(exact);
        alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, when, fallback);
    }

    private static PendingIntent alarmIntent(Context context, int request) {
        Intent intent = new Intent(context, DoseReminderReceiver.class).setAction(FIRE);
        return PendingIntent.getBroadcast(context, request, intent, PendingIntent.FLAG_IMMUTABLE);
    }

    private static void cancelAlarms(Context context) {
        AlarmManager alarms = context.getSystemService(AlarmManager.class);
        alarms.cancel(alarmIntent(context, 0));
        alarms.cancel(alarmIntent(context, 1));
    }

    private static void createChannel(Context context, Copy copy) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationChannel channel = new NotificationChannel(CHANNEL, copy.channel(), NotificationManager.IMPORTANCE_DEFAULT);
        channel.setLockscreenVisibility(NotificationCompat.VISIBILITY_PRIVATE);
        context.getSystemService(NotificationManager.class).createNotificationChannel(channel);
    }

    private static void post(Context context, Delivery delivery, Copy copy) {
        Intent launch = new Intent(context, MainActivity.class).setAction(OPEN)
            .setData(Uri.parse("hrttracker://reminder/" + delivery.token()));
        PendingIntent open = PendingIntent.getActivity(context, 0, launch, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_ONE_SHOT);
        try {
            context.getSystemService(NotificationManager.class).notify(delivery.tag(), NOTIFICATION_ID,
                new NotificationCompat.Builder(context, CHANNEL)
                    .setSmallIcon(R.drawable.ic_stat_reminder)
                    .setContentTitle(copy.title())
                    .setContentText(copy.body())
                    .setAutoCancel(true)
                    .setCategory(NotificationCompat.CATEGORY_REMINDER)
                    .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
                    .setPriority(NotificationCompat.PRIORITY_DEFAULT)
                    .setContentIntent(open)
                    .build());
        } catch (SecurityException revoked) {
            // The user can revoke notification access between the last check and delivery.
        }
    }

    private static void cancelNotification(Context context, Delivery delivery) {
        if (!delivery.token().isEmpty()) {
            context.getSystemService(NotificationManager.class).cancel(delivery.tag(), NOTIFICATION_ID);
        }
    }

    private static Config config(SharedPreferences preferences) {
        try {
            JSONObject json = new JSONObject(preferences.getString("config", "{}"));
            JSONArray rows = json.getJSONArray("rules");
            List<Series> rules = new ArrayList<>();
            for (int index = 0; index < rows.length(); index++) {
                JSONObject row = rows.getJSONObject(index);
                rules.add(new Series(readRule(row), row.getLong("since")));
            }
            return new Config(rules, new Copy(json.getString("title"), json.getString("body"), json.getString("channel")));
        } catch (JSONException invalid) {
            return new Config(Collections.emptyList(), new Copy("", "", ""));
        }
    }

    private static ReminderSchedule.Rule readRule(JSONObject row) throws JSONException {
        String planKey = row.getString("planKey");
        int firstDay = integer(row.get("firstDay"), MIN_DAY, MAX_DAY);
        int untilDay = row.isNull("untilDay") ? Integer.MAX_VALUE : integer(row.get("untilDay"), firstDay + 1, MAX_DAY);
        int interval = integer(row.get("intervalDays"), 1, 7300);
        int minute = integer(row.get("minuteOfDay"), 0, 1439);
        JSONArray values = row.getJSONArray("excludedDays");
        if (!planKey.matches("[0-9a-f]{64}") || values.length() > 4096) throw new JSONException("Invalid reminder rule");
        Set<Integer> excluded = new TreeSet<>();
        for (int index = 0; index < values.length(); index++) {
            excluded.add(integer(values.get(index), firstDay, Math.min(untilDay - 1, MAX_DAY)));
        }
        return new ReminderSchedule.Rule(planKey, firstDay, untilDay, interval, minute, excluded);
    }

    private static JSONObject ruleJson(ReminderSchedule.Rule rule) throws JSONException {
        Object untilDay = rule.untilDay == Integer.MAX_VALUE ? JSONObject.NULL : rule.untilDay;
        return new JSONObject().put("planKey", rule.planKey).put("firstDay", rule.firstDay).put("untilDay", untilDay)
            .put("intervalDays", rule.intervalDays).put("minuteOfDay", rule.minuteOfDay)
            .put("excludedDays", new JSONArray(rule.excludedDays));
    }

    private static int integer(Object value, int min, int max) throws JSONException {
        if (value instanceof Number number) {
            int asInt = number.intValue();
            if (number.doubleValue() == asInt && asInt >= min && asInt <= max) return asInt;
        }
        throw new JSONException("Invalid reminder integer");
    }

    private static String copyText(JSONObject text, String key) throws JSONException {
        Object raw = text.get(key);
        if (raw instanceof String value && !value.trim().isEmpty() && value.length() <= 160
            && !value.matches("(?s).*[\\x00-\\x1f].*")) return value;
        throw new JSONException("Invalid reminder copy");
    }

    private static List<Delivery> deliveries(SharedPreferences preferences) {
        List<Delivery> result = new ArrayList<>();
        try {
            JSONArray rows = new JSONArray(preferences.getString("deliveries", "[]"));
            for (int index = 0; index < rows.length(); index++) {
                JSONObject row = rows.getJSONObject(index);
                Target target = new Target(row.getString("planKey"), row.getInt("day"), row.getInt("minuteOfDay"));
                result.add(new Delivery(target, row.getString("token")));
            }
        } catch (JSONException invalid) {
            result.clear();
        }
        return result;
    }

    private static JSONArray deliveryJson(Iterable<Delivery> deliveries) throws JSONException {
        JSONArray result = new JSONArray();
        for (Delivery delivery : deliveries) result.put(delivery.target().json().put("token", delivery.token()));
        return result;
    }
}
