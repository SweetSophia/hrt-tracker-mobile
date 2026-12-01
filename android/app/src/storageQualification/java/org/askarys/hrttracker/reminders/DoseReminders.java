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
import android.os.SystemClock;
import android.service.notification.StatusBarNotification;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Iterator;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.TimeZone;
import java.util.TreeSet;
import java.util.UUID;
import java.util.function.IntPredicate;
import java.util.regex.Pattern;
import org.askarys.hrttracker.spike.MainActivity;
import org.askarys.hrttracker.spike.R;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** Stores only local recurrence fields, opaque targets and generic notification copy. */
final class DoseReminders {
    static final String FIRE = "org.askarys.hrttracker.reminder.FIRE";
    static final String RECOVER = "org.askarys.hrttracker.reminder.RECOVER";
    static final String RECOVERY_ATTEMPT = "org.askarys.hrttracker.reminder.RECOVERY_ATTEMPT";
    static final String OPEN = "org.askarys.hrttracker.reminder.OPEN";
    static final String CHANNEL = "dose-reminders";
    static final ReminderWorker WORKER = new ReminderWorker();
    private static final String PREFS = "hrt_dose_reminders";
    private static final String CLEANUP_PENDING = "cleanupPending";
    private static final String CANCELED_PLANS = "canceledPlans";
    private static final String RECORD_REVISION = "recordRevision";
    private static final int PLAN_KEY_LENGTH = 64;
    private static final Pattern PLAN_KEY = Pattern.compile("[0-9a-f]{" + PLAN_KEY_LENGTH + "}");
    private static final ReminderPlanChanges PLAN_CHANGES = new ReminderPlanChanges();
    private static final int RECOVERY_REQUEST = 2;
    private static final int NOTIFICATION_ID = 1;
    private static final long LATE_WINDOW_MS = 4 * 3_600_000L;
    private static final long FALLBACK_DELAY_MS = 5 * 60_000L;
    private static final int MAX_RULES = 4_096;
    private static final int MAX_SNAPSHOT_CHARS = 256_000;
    private static final int MAX_RULE_CHARS = MAX_SNAPSHOT_CHARS / 4;
    private static final int MIN_DAY = -719528;
    private static final int MAX_DAY = 2932896;

    private record Series(ReminderSchedule.Rule rule, long since) {
        String identity() { return rule.planKey + "/" + rule.firstDay + "/" + rule.intervalDays + "/" + rule.minuteOfDay; }
    }

    private record Copy(String title, String body, String channel) {}
    private record Config(List<Series> series, Copy copy) {}

    record Target(String planKey, int day, int minuteOfDay) {
        String key() { return planKey + "/" + day + "/" + minuteOfDay; }

        JSONObject json() throws JSONException {
            return new JSONObject().put("planKey", planKey).put("day", day).put("minuteOfDay", minuteOfDay);
        }
    }

    enum DeliveryState { PENDING, POSTED, REARMING }

    record Delivery(Target target, String token, DeliveryState state) {
        static Delivery claim(Target target) {
            return new Delivery(target, UUID.randomUUID().toString(), DeliveryState.PENDING);
        }

        String tag() { return "reminder/" + token; }
        boolean pending() { return state == DeliveryState.PENDING; }
        boolean posted() { return state == DeliveryState.POSTED; }

        boolean matchesOpen(String candidate) {
            return state != DeliveryState.REARMING && !token.isEmpty() && token.equals(candidate);
        }

        Delivery rearm() {
            return new Delivery(target, token, DeliveryState.REARMING);
        }

        Delivery afterRetraction(long at, long now, boolean current) {
            if (!current || at < now - LATE_WINDOW_MS) return null;
            // Keep the slot reserved until its corrected time, after the obsolete tag has been canceled.
            if (at > now) return new Delivery(target, "", DeliveryState.REARMING);
            return claim(target);
        }
    }

    enum SyncResult { READY, RECOVERING, INCOMPLETE, NOT_SAVED }

    private DoseReminders() {}

    private static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    static boolean enabled(Context context) { return prefs(context).getBoolean("enabled", false); }

    static boolean cleanupPending(Context context) {
        SharedPreferences preferences = prefs(context);
        return !preferences.getBoolean("enabled", false) && hasCleanupWork(preferences);
    }

    private static boolean hasCleanupWork(SharedPreferences preferences) {
        // Older disabled snapshots can still have a delivery ledger without the cleanup marker.
        return preferences.getBoolean(CLEANUP_PENDING, false)
            || preferences.contains("deliveries") || preferences.contains("config")
            || preferences.contains(CANCELED_PLANS) || preferences.contains(RECORD_REVISION);
    }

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
        boolean wasEnabled = preferences.getBoolean("enabled", false);
        if (enabled && !wasEnabled && hasCleanupWork(preferences) && !refresh(context, false)) return false;
        if (enabled != wasEnabled) {
            armRecovery(context, 0);
            SharedPreferences.Editor edit = preferences.edit().putBoolean("enabled", enabled);
            // Persist the opt-out before erasing data. Keep the notification tags until cancellation.
            if (!enabled) edit.putBoolean(CLEANUP_PENDING, true);
            if (!edit.commit()) {
                preferences.edit().putBoolean("enabled", wasEnabled).remove(CLEANUP_PENDING).apply();
                return false;
            }
        }
        try {
            refresh(context, false);
        } catch (RuntimeException unavailable) {
            // The preference is already saved. Status can report pending cleanup and the alarm can retry.
        }
        return true;
    }

    static synchronized String cancelPlan(Context context, String planKey, long recordRevision, Object owner)
        throws JSONException {
        if (!PLAN_KEY.matcher(planKey).matches()) throw new JSONException("Invalid reminder plan");
        SharedPreferences preferences = prefs(context);
        if (PLAN_CHANGES.isStale(recordRevision, preferences.getLong(RECORD_REVISION, -1L))) return null;
        if (!preferences.getBoolean("enabled", false)) {
            // Remember the deletion if reminders are enabled before the record commit finishes.
            return PLAN_CHANGES.recordCancellation(planKey, recordRevision, owner);
        }

        Map<String, Long> pending = cancellations(preferences);
        // The confirmed revision already supersedes cancellations from older snapshots.
        pending.values().removeIf(revision -> revision < recordRevision);
        pending.put(planKey, recordRevision);
        String updated = omitPlan(preferences.getString("config", null), planKey);
        armRecovery(context, 0);
        if (!saveSchedule(context, preferences, updated, pending, recordRevision)) return null;
        String token = PLAN_CHANGES.recordCancellation(planKey, recordRevision, owner);
        try {
            refresh(context, false);
        } catch (RuntimeException unavailable) {
            // The durable config excludes this plan. The recovery alarm can finish canceling old alerts.
        }
        return token;
    }

    static synchronized boolean releasePlanCancellation(Context context, String planKey, String token, Object owner)
        throws JSONException {
        if (!PLAN_CHANGES.ownsCancellation(planKey, token, owner)) return true;
        if (PLAN_CHANGES.lastCancellation(planKey)) {
            SharedPreferences preferences = prefs(context);
            Map<String, Long> pending = cancellations(preferences);
            if (pending.remove(planKey) != null && !saveSchedule(context, preferences, preferences.getString("config", null),
                pending, preferences.getLong(RECORD_REVISION, -1L))) return false;
        }
        // Rules are resent only from the active confirmed records. The saved schedule stays pruned until then.
        PLAN_CHANGES.releaseCancellation(planKey, token, owner);
        return true;
    }

    static synchronized void abandonPlanCancellations(Object owner) {
        // Keep the durable schedule pruned until a replacement reads the confirmed records.
        PLAN_CHANGES.abandonOwner(owner);
    }

    static synchronized SyncResult replace(Context context, JSONArray rules, JSONObject text, long recordRevision)
        throws JSONException {
        if (!enabled(context)) return SyncResult.READY;
        SharedPreferences preferences = prefs(context);
        if (PLAN_CHANGES.isStale(recordRevision, preferences.getLong(RECORD_REVISION, -1L))) return SyncResult.READY;
        Map<String, Long> pending = PLAN_CHANGES.pendingAt(recordRevision, cancellations(preferences));
        long now = System.currentTimeMillis();
        Config previous = config(preferences);
        Map<String, Long> sinceBySeries = new HashMap<>();
        for (Series series : previous.series()) sinceBySeries.put(series.identity(), series.since());
        Copy copy = new Copy(copyText(text, "title"), copyText(text, "body"), copyText(text, "channel"));
        JSONArray schedule = new JSONArray();
        JSONObject snapshot = new JSONObject()
            .put("rules", schedule).put("title", copy.title()).put("body", copy.body()).put("channel", copy.channel());
        int remaining = MAX_SNAPSHOT_CHARS - snapshot.toString().length();
        boolean incomplete = appendRules(rules.length(), index -> isCanceledRule(rules, index, pending), remaining,
            (index, available) -> {
                JSONObject incoming = rules.getJSONObject(index);
                if (incoming.toString().length() > MAX_RULE_CHARS) return 0;
                ReminderSchedule.Rule rule = readRule(incoming);
                long since = sinceBySeries.getOrDefault(new Series(rule, now).identity(), now);
                JSONObject savedRule = ruleJson(rule).put("since", since);
                int chars = savedRule.toString().length() + (schedule.length() == 0 ? 0 : 1);
                if (chars > available) return 0;
                schedule.put(savedRule);
                return chars;
            });
        // A first schedule has no existing wakeup to recover a process death after this commit.
        armRecovery(context, 0);
        if (!saveSchedule(context, preferences, snapshot.toString(), pending, recordRevision)) return SyncResult.NOT_SAVED;
        PLAN_CHANGES.recordSnapshot(recordRevision);
        try {
            createChannel(context, copy);
            if (!refresh(context, false)) return SyncResult.RECOVERING;
            return incomplete ? SyncResult.INCOMPLETE : SyncResult.READY;
        } catch (RuntimeException unavailable) {
            return SyncResult.RECOVERING;
        }
    }

    @FunctionalInterface
    interface RuleAppender {
        // Return the number of characters appended to the schedule, or zero if the rule exceeds a size cap.
        int append(int index, int remaining) throws JSONException;
    }

    static boolean appendRules(int count, IntPredicate isCanceled, int remaining, RuleAppender appender)
        throws JSONException {
        int considered = 0;
        boolean incomplete = false;
        for (int index = 0; index < count; index++) {
            if (isCanceled.test(index)) continue;
            // Bound serialization and validation on the same worker that handles receiver wakeups.
            if (considered == MAX_RULES) return true;
            considered++;
            int appended = appender.append(index, remaining);
            if (appended == 0) incomplete = true;
            remaining -= appended;
        }
        return incomplete;
    }

    private static boolean isCanceledRule(JSONArray rules, int index, Map<String, Long> pending) {
        if (pending.isEmpty()) return false;
        JSONObject row = rules.optJSONObject(index);
        return row != null && row.opt("planKey") instanceof String key && key.length() == PLAN_KEY_LENGTH
            && pending.containsKey(key);
    }

    private static String omitPlan(String serialized, String planKey) throws JSONException {
        if (serialized == null) return null;
        JSONObject snapshot = new JSONObject(serialized);
        JSONArray before = snapshot.getJSONArray("rules");
        JSONArray kept = new JSONArray();
        for (int index = 0; index < before.length(); index++) {
            JSONObject rule = before.getJSONObject(index);
            if (!planKey.equals(rule.getString("planKey"))) kept.put(rule);
        }
        return snapshot.put("rules", kept).toString();
    }

    private static Map<String, Long> cancellations(SharedPreferences preferences) throws JSONException {
        JSONObject saved = new JSONObject(preferences.getString(CANCELED_PLANS, "{}"));
        Map<String, Long> pending = new HashMap<>();
        for (Iterator<String> keys = saved.keys(); keys.hasNext();) {
            String key = keys.next();
            pending.put(key, saved.getLong(key));
        }
        return pending;
    }

    private static boolean saveSchedule(Context context, SharedPreferences preferences, String config,
        Map<String, Long> pending, long recordRevision) throws JSONException {
        String previousConfig = preferences.getString("config", null);
        String previousPending = preferences.getString(CANCELED_PLANS, null);
        long previousRevision = preferences.getLong(RECORD_REVISION, -1L);
        String savedPending = pending.isEmpty() ? null : new JSONObject(pending).toString();
        if (Objects.equals(config, previousConfig) && Objects.equals(savedPending, previousPending)
            && recordRevision == previousRevision) return true;
        SharedPreferences.Editor edit = preferences.edit().putString("config", config)
            .putString(CANCELED_PLANS, savedPending).putLong(RECORD_REVISION, recordRevision);
        String previousLedger = null;
        if (previousPending != null && !previousPending.equals(savedPending)) {
            Set<String> settled = cancellations(preferences).keySet();
            settled.removeAll(pending.keySet());
            String ledger = retireCanceledDeliveries(context, preferences, settled);
            if (ledger != null) {
                previousLedger = preferences.getString("deliveries", "[]");
                edit.putString("deliveries", ledger);
            }
        }
        if (edit.commit()) return true;

        // SharedPreferences changes its in-process values even when a disk write fails.
        SharedPreferences.Editor restore = preferences.edit().putString("config", previousConfig)
            .putString(CANCELED_PLANS, previousPending);
        if (previousLedger != null) restore.putString("deliveries", previousLedger);
        if (previousRevision < 0) restore.remove(RECORD_REVISION);
        else restore.putLong(RECORD_REVISION, previousRevision);
        restore.apply();
        return false;
    }

    private static String retireCanceledDeliveries(Context context, SharedPreferences preferences,
        Set<String> settled) throws JSONException {
        if (settled.isEmpty()) return null;
        // Clear any tags left by an interrupted cancellation before its tombstone stops blocking opens.
        List<Delivery> kept = new ArrayList<>();
        boolean changed = false;
        for (Delivery delivery : deliveries(preferences)) {
            if (!settled.contains(delivery.target().planKey()) || (delivery.posted() && delivery.token().isEmpty())) {
                kept.add(delivery);
                continue;
            }
            cancelNotification(context, delivery);
            if (delivery.posted()) kept.add(new Delivery(delivery.target(), "", DeliveryState.POSTED));
            changed = true;
        }
        return changed ? deliveryJson(kept).toString() : null;
    }

    static synchronized void clockChanged(Context context, boolean timezoneChanged) {
        if (!enabled(context)) {
            if (cleanupPending(context)) refresh(context, false);
            return;
        }
        SharedPreferences preferences = prefs(context);
        armRecovery(context, 0);
        long now = System.currentTimeMillis();
        long elapsed = SystemClock.elapsedRealtime();
        long previousElapsed = preferences.getLong("elapsedSample", elapsed);
        long expectedWall = preferences.getLong("wallSample", now) + Math.max(0, elapsed - previousElapsed);
        if (timezoneChanged || ReminderSchedule.materialClockChange(expectedWall, now, TimeZone.getDefault(), LATE_WINDOW_MS)) {
            // Rebase after a new timezone, a new civil day or a large wall-clock change.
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
        }
        refresh(context, false);
    }

    static boolean refresh(Context context, boolean fire) {
        return refresh(context, fire, 0);
    }

    static synchronized boolean refresh(Context context, boolean fire, int recoveryAttempt) {
        SharedPreferences preferences = prefs(context);
        if (!preferences.getBoolean("enabled", false)) {
            boolean pending = hasCleanupWork(preferences);
            if (pending) armRecovery(context, recoveryAttempt);
            cancelAlarms(context);
            if (pending) {
                for (Delivery outstanding : deliveries(preferences)) cancelNotification(context, outstanding);
                if (!preferences.edit().remove("config").remove("cursor").remove("notificationAccess")
                    .remove("wallSample").remove("elapsedSample").remove("deliveries").remove(CLEANUP_PENDING)
                    .remove(CANCELED_PLANS).remove(RECORD_REVISION).commit()) {
                    // A failed commit changes the process cache. Retain the cleanup obligation for a later write.
                    preferences.edit().putBoolean(CLEANUP_PENDING, true).apply();
                    return false;
                }
            }
            cancelRecovery(context);
            return true;
        }
        // Keep a bounded recovery wake while preferences and Android catch up.
        armRecovery(context, recoveryAttempt);
        Config config = config(preferences);
        boolean allowed = notificationsAllowed(context);
        long now = System.currentTimeMillis();
        TimeZone zone = TimeZone.getDefault();
        int day = ReminderSchedule.dayAt(now, zone);
        long cursor = Math.min(preferences.getLong("cursor", now), now);
        if (!allowed) cursor = now;
        long earliest = Math.max(cursor, now - LATE_WINDOW_MS);
        long next = Long.MAX_VALUE;
        Map<String, Delivery> ledger = new HashMap<>();
        for (Delivery sent : deliveries(preferences)) {
            Target target = sent.target();
            long at = ReminderSchedule.atTime(target.day(), target.minuteOfDay(), zone);
            boolean current = ReminderSchedule.dayAt(at, zone) == day && contains(config, target);
            if (sent.state() == DeliveryState.REARMING) {
                cancelNotification(context, sent);
                sent = sent.afterRetraction(at, now, current);
                if (sent == null) continue;
                if (sent.state() == DeliveryState.REARMING) next = Math.min(next, at);
            } else if (!current || !ReminderSchedule.retainDelivery(sent.posted(), at, now, LATE_WINDOW_MS)) {
                cancelNotification(context, sent);
                if (!sent.posted()) continue;
                sent = new Delivery(target, "", DeliveryState.POSTED);
            } else if (!allowed && sent.posted()) {
                cancelNotification(context, sent);
                sent = new Delivery(target, "", DeliveryState.POSTED);
            }
            if (Math.abs((long) target.day() - day) <= 2) ledger.put(target.key(), sent);
        }

        // Continue to the next slot while Android notifications are blocked. A later wake
        // can observe restored access even when the app never returns to the foreground.
        for (Series entry : config.series()) {
            ReminderSchedule.Rule rule = entry.rule();
            long after = Math.max(earliest, entry.since());
            int candidate = rule.nextDay(ReminderSchedule.firstCandidateDay(day, after, zone));
            while (candidate <= MAX_DAY) {
                long at = ReminderSchedule.atTime(candidate, rule.minuteOfDay, zone);
                Target target = new Target(rule.planKey, candidate, rule.minuteOfDay);
                if (at > after && (at > now || ReminderSchedule.dayAt(at, zone) == day)
                    && !ledger.containsKey(target.key())) {
                    if (allowed && fire && at <= now) {
                        ledger.put(target.key(), Delivery.claim(target));
                    } else {
                        next = Math.min(next, at);
                        break;
                    }
                }
                candidate = rule.nextDay(candidate + 1);
            }
        }
        SharedPreferences.Editor reviewed = preferences.edit().putLong("cursor", fire ? now : cursor)
            .putLong("wallSample", now).putLong("elapsedSample", SystemClock.elapsedRealtime());
        boolean pendingDelivery = ledger.values().stream().anyMatch(Delivery::pending);
        if (pendingDelivery) {
            // Keep a wake armed through a delivery failure, up to the slot's delivery deadline.
            int pendingAttempt = ReminderRecovery.forPendingDelivery(recoveryAttempt);
            if (pendingAttempt != recoveryAttempt) armRecovery(context, pendingAttempt);
        }
        if (!saveLedger(reviewed, ledger.values())) return false;

        boolean postedAll = !allowed || postPending(context, preferences, ledger, config.copy());
        if (next == Long.MAX_VALUE) cancelAlarms(context);
        else arm(context, Math.max(next, now + 1));
        if (postedAll && (allowed || !pendingDelivery)) cancelRecovery(context);
        return postedAll;
    }

    private static boolean postPending(Context context, SharedPreferences preferences, Map<String, Delivery> ledger, Copy copy) {
        boolean changed = false;
        boolean complete = true;
        for (Map.Entry<String, Delivery> entry : ledger.entrySet()) {
            Delivery delivery = entry.getValue();
            if (!delivery.pending()) continue;
            createChannel(context, copy);
            if (post(context, delivery, copy)) {
                entry.setValue(new Delivery(delivery.target(), delivery.token(), DeliveryState.POSTED));
                changed = true;
            } else {
                complete = false;
            }
        }
        boolean saved = !changed || saveLedger(preferences.edit(), ledger.values());
        return saved && complete;
    }

    static synchronized boolean recognizesOpen(Context context, String token) throws JSONException {
        if (token.isEmpty() || !enabled(context)) return false;
        SharedPreferences preferences = prefs(context);
        for (Delivery delivery : deliveries(preferences)) {
            if (delivery.matchesOpen(token)) return canOpenTarget(preferences, delivery.target());
        }
        return false;
    }

    static synchronized JSONObject open(Context context, String token) throws JSONException {
        if (!enabled(context) || !notificationsAllowed(context) || token == null) return null;
        SharedPreferences preferences = prefs(context);
        List<Delivery> ledger = deliveries(preferences);
        for (int index = 0; index < ledger.size(); index++) {
            Delivery sent = ledger.get(index);
            if (!sent.matchesOpen(token)) continue;
            if (!canOpenTarget(preferences, sent.target())) return null;
            if (rearmIfEarly(context, preferences, ledger, index)) return null;
            return sent.target().json().put("token", token);
        }
        return null;
    }

    static synchronized void acknowledgeOpen(Context context, String token) throws JSONException {
        if (token == null || token.isEmpty() || !enabled(context)) return;
        SharedPreferences preferences = prefs(context);
        List<Delivery> ledger = deliveries(preferences);
        for (int index = 0; index < ledger.size(); index++) {
            Delivery sent = ledger.get(index);
            if (!sent.matchesOpen(token)) continue;
            // The clock may have changed while the WebView was waiting to show the review.
            if (rearmIfEarly(context, preferences, ledger, index)) return;
            String previous = preferences.getString("deliveries", "[]");
            // The review is already visible. Clear the alert before retiring its token.
            cancelNotification(context, sent);
            ledger.set(index, new Delivery(sent.target(), "", DeliveryState.POSTED));
            if (!saveLedger(preferences.edit(), ledger)) {
                preferences.edit().putString("deliveries", previous).apply();
                throw new JSONException("Could not save reminder acknowledgement");
            }
            return;
        }
    }

    private static boolean rearmIfEarly(Context context, SharedPreferences preferences, List<Delivery> ledger,
        int index) throws JSONException {
        Delivery sent = ledger.get(index);
        Target target = sent.target();
        long now = System.currentTimeMillis();
        TimeZone zone = TimeZone.getDefault();
        long at = ReminderSchedule.atTime(target.day(), target.minuteOfDay(), zone);
        if (at <= now || ReminderSchedule.dayAt(at, zone) != ReminderSchedule.dayAt(now, zone)
            || !contains(config(preferences), target)) return false;

        String previous = preferences.getString("deliveries", "[]");
        long previousCursor = preferences.getLong("cursor", now);
        armRecovery(context, 0);
        // Retire the tap token and keep its tag retractable in the same commit.
        ledger.set(index, sent.rearm());
        SharedPreferences.Editor edit = preferences.edit().putLong("cursor", Math.min(previousCursor, now));
        if (!saveLedger(edit, ledger)) {
            preferences.edit().putString("deliveries", previous).putLong("cursor", previousCursor).apply();
            throw new JSONException("Could not re-arm reminder");
        }
        refresh(context, false);
        return true;
    }

    private static boolean canOpenTarget(SharedPreferences preferences, Target target) throws JSONException {
        // A successor snapshot can clear a cancellation marker before the old ledger is reconciled.
        return !cancellations(preferences).containsKey(target.planKey()) && contains(config(preferences), target);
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

    private static void armRecovery(Context context, int attempt) {
        long delay = ReminderRecovery.delayMs(attempt);
        if (delay == 0L) return;
        Intent next = new Intent(context, DoseReminderReceiver.class).setAction(RECOVER)
            .putExtra(RECOVERY_ATTEMPT, attempt + 1);
        PendingIntent pending = PendingIntent.getBroadcast(context, RECOVERY_REQUEST, next,
            PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        context.getSystemService(AlarmManager.class).setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP,
            SystemClock.elapsedRealtime() + delay, pending);
    }

    private static void cancelRecovery(Context context) {
        Intent recovery = new Intent(context, DoseReminderReceiver.class).setAction(RECOVER);
        PendingIntent pending = PendingIntent.getBroadcast(context, RECOVERY_REQUEST, recovery,
            PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_NO_CREATE);
        if (pending != null) context.getSystemService(AlarmManager.class).cancel(pending);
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

    private static boolean post(Context context, Delivery delivery, Copy copy) {
        if (!notificationsAllowed(context)) return false;
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        // The system may already have accepted this tag before a previous process stopped.
        for (StatusBarNotification active : manager.getActiveNotifications()) {
            if (active.getId() == NOTIFICATION_ID && delivery.tag().equals(active.getTag())) return true;
        }
        Intent launch = new Intent(context, MainActivity.class).setAction(OPEN)
            .setData(Uri.parse("hrttracker://reminder/" + delivery.token()));
        // Keep the notification tappable until the web view presents and acknowledges its review.
        PendingIntent open = PendingIntent.getActivity(context, 0, launch, PendingIntent.FLAG_IMMUTABLE);
        try {
            manager.notify(delivery.tag(), NOTIFICATION_ID,
                new NotificationCompat.Builder(context, CHANNEL)
                    .setSmallIcon(R.drawable.ic_stat_reminder)
                    .setContentTitle(copy.title())
                    .setContentText(copy.body())
                    .setOnlyAlertOnce(true)
                    .setCategory(NotificationCompat.CATEGORY_REMINDER)
                    .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
                    .setPriority(NotificationCompat.PRIORITY_DEFAULT)
                    .setContentIntent(open)
                    .build());
            return notificationsAllowed(context);
        } catch (SecurityException revoked) {
            // The durable pending entry remains eligible for recovery.
            return false;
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
        if (!PLAN_KEY.matcher(planKey).matches()) throw new JSONException("Invalid reminder rule");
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
                DeliveryState state = row.optBoolean("posted", true) ? DeliveryState.POSTED : DeliveryState.PENDING;
                if (row.optBoolean("rearming", false)) state = DeliveryState.REARMING;
                result.add(new Delivery(target, row.getString("token"), state));
            }
        } catch (JSONException invalid) {
            result.clear();
        }
        return result;
    }

    private static JSONArray deliveryJson(Iterable<Delivery> deliveries) throws JSONException {
        JSONArray result = new JSONArray();
        for (Delivery delivery : deliveries) {
            JSONObject row = delivery.target().json().put("token", delivery.token()).put("posted", delivery.posted());
            if (delivery.state() == DeliveryState.REARMING) row.put("rearming", true);
            result.put(row);
        }
        return result;
    }

    private static boolean saveLedger(SharedPreferences.Editor edit, Iterable<Delivery> deliveries) {
        try {
            return edit.putString("deliveries", deliveryJson(deliveries).toString()).commit();
        } catch (JSONException invalid) {
            return false;
        }
    }
}
