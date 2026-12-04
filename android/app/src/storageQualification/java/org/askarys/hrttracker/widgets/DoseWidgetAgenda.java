package org.askarys.hrttracker.widgets;

import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.HashMap;
import java.util.HashSet;
import java.util.GregorianCalendar;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.TimeZone;
import org.askarys.hrttracker.reminders.ReminderSchedule;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** Reconstructs today's agenda from saved outcomes and local calendar rules while the app is closed. */
final class DoseWidgetAgenda {
    private DoseWidgetAgenda() {}

    private static JSONObject recordAt(JSONObject selected, long now) throws JSONException {
        JSONArray changes = DoseWidgetState.array(selected, "changes");
        JSONObject record = selected;
        Long nextRecordAt = null;
        for (int i = 0; i < changes.length(); i++) {
            JSONObject change = changes.getJSONObject(i);
            long at = change.getLong("at");
            if (at > now) {
                nextRecordAt = at;
                break;
            }
            record = change;
        }
        return new JSONObject(record, new String[] {"state", "eventId", "eventAt", "undoable"})
            .put("nextRecordAt", nextRecordAt);
    }

    private static Map<String, JSONObject> rowsForDay(JSONObject item, int today, String todayPrefix,
        String yesterdayPrefix, TimeZone zone) throws JSONException {
        Map<String, JSONObject> agenda = new LinkedHashMap<>();
        boolean moved = item.optBoolean("zoneChanged");
        Map<String, JSONObject> outcomes = new HashMap<>();

        // Existing snapshots contain concrete rows. In newer ones these also carry skips, History IDs and Undo.
        JSONArray rows = DoseWidgetState.array(item, "rows");
        for (int i = 0; i < rows.length(); i++) {
            JSONObject row = rows.optJSONObject(i);
            if (row == null) continue;
            String slot = row.optString("slot");
            if (moved) {
                if ("skipped".equals(row.optString("state")) || row.optBoolean("linked")) outcomes.put(slot, row);
                continue;
            }
            if (slot.startsWith(todayPrefix)
                || (slot.startsWith(yesterdayPrefix) && ReminderSchedule.dayAt(row.optLong("ms"), zone) == today))
                agenda.put(slot, row);
        }

        JSONArray rules = DoseWidgetState.array(item, "rules");
        for (int i = 0; i < rules.length(); i++) {
            JSONObject rule = rules.optJSONObject(i);
            if (rule == null) continue;
            int minute = rule.optInt("minuteOfDay", -1);
            if (minute < 0 || minute >= 1440) continue;
            String clock = String.format(Locale.ROOT, "%02d:%02d", minute / 60, minute % 60);
            int first = rule.optInt("firstDay", Integer.MAX_VALUE);
            int until = rule.optInt("untilDay", Integer.MAX_VALUE);
            int interval = rule.optInt("intervalDays");
            for (int day = today - 1; day <= today; day++) {
                if (!ReminderSchedule.occursOn(day, first, until, interval)) continue;
                String slot = (day == today ? todayPrefix : yesterdayPrefix) + clock;
                if (agenda.containsKey(slot)) continue;
                long due = ReminderSchedule.atTime(day, minute, zone);
                int actualDay = ReminderSchedule.dayAt(due, zone);
                if (day != today && actualDay != today) continue;
                agenda.put(slot, new JSONObject().put("state", "pending").put("slot", slot).put("ms", due));
            }
        }
        if (moved) restoreTravelOutcomes(agenda, outcomes, item, todayPrefix, today, zone);
        return agenda;
    }

    private static JSONObject closestOrdinarySlot(Map<String, JSONObject> agenda, long at, String todayPrefix,
        int today, TimeZone zone) throws JSONException {
        JSONObject closest = null;
        long best = Long.MAX_VALUE;
        for (JSONObject row : agenda.values()) {
            long due = row.getLong("ms");
            // Carried slots can also receive records from the neighboring day's agenda.
            if (!row.getString("slot").startsWith(todayPrefix) || ReminderSchedule.dayAt(due, zone) != today)
                return null;
            if (!"pending".equals(row.getString("state"))) continue;
            long distance = Math.abs(at - due);
            if (distance < best) {
                best = distance;
                closest = row;
            } else if (distance == best) {
                closest = null;
            }
        }
        return closest;
    }

    private static void restoreTravelOutcomes(Map<String, JSONObject> agenda, Map<String, JSONObject> outcomes,
        JSONObject item, String todayPrefix, int today, TimeZone zone) throws JSONException {
        JSONArray history = item.optJSONArray("historyAt");
        Map<Long, Integer> unmatched = new HashMap<>();
        int recordsToday = 0;
        long recordedAt = 0;
        if (history != null) {
            for (int i = 0; i < history.length(); i++) {
                long at = history.getLong(i);
                unmatched.merge(at, 1, Integer::sum);
                if (ReminderSchedule.dayAt(at, zone) == today) {
                    recordsToday++;
                    recordedAt = at;
                }
            }
        }
        for (JSONObject entry : agenda.values()) {
            String slot = entry.getString("slot");
            JSONObject outcome = outcomes.get(slot);
            if (outcome == null) continue;
            if ("skipped".equals(outcome.optString("state"))) {
                entry.put("state", "skipped");
                continue;
            }
            if (!outcome.has("eventAt")) continue;
            long at = outcome.getLong("eventAt");
            int eventDay = ReminderSchedule.dayAt(at, zone);
            int nominalDay = slot.startsWith(todayPrefix) ? today : today - 1;
            if (eventDay != nominalDay && eventDay != ReminderSchedule.dayAt(entry.getLong("ms"), zone)) continue;
            for (String key : new String[] {"state", "eventAt", "eventId", "undoable"}) entry.put(key, outcome.opt(key));
            unmatched.computeIfPresent(at, (key, count) -> count == 1 ? null : count - 1);
        }
        if (recordsToday == 1 && unmatched.containsKey(recordedAt)) {
            JSONArray future = DoseWidgetState.array(item, "unlinkedFutureAt");
            for (int i = 0; i < future.length(); i++) {
                if (future.getLong(i) != recordedAt) continue;
                // A lone unlinked entry can reserve its closest free slot or none. Beyond the midpoint
                // a farther slot fails the app's future match. Once recorded, the closest free slot wins.
                JSONObject closest = closestOrdinarySlot(agenda, recordedAt, todayPrefix, today, zone);
                if (closest != null) {
                    closest.put("state", "open");
                    return;
                }
                break;
            }
        }
        Set<Integer> ambiguousDays = new HashSet<>();
        for (long at : unmatched.keySet()) ambiguousDays.add(ReminderSchedule.dayAt(at, zone));
        for (JSONObject entry : agenda.values()) {
            int nominalDay = entry.getString("slot").startsWith(todayPrefix) ? today : today - 1;
            // Only the live record controller can reassign manual History entries across local days.
            if ("pending".equals(entry.getString("state")) && (history == null || ambiguousDays.contains(nominalDay)
                    || ambiguousDays.contains(ReminderSchedule.dayAt(entry.getLong("ms"), zone)))) entry.put("state", "open");
        }
    }

    static JSONObject select(JSONObject item, String time, long now, TimeZone zone) throws JSONException {
        int today = ReminderSchedule.dayAt(now, zone);
        GregorianCalendar utc = new GregorianCalendar(TimeZone.getTimeZone("UTC"), Locale.ROOT);
        utc.setGregorianChange(new Date(Long.MIN_VALUE));
        SimpleDateFormat isoDay = new SimpleDateFormat("yyyy-MM-dd", Locale.ROOT);
        isoDay.setCalendar(utc);
        String todayPrefix = isoDay.format(today * 86400000L) + "T";
        String yesterdayPrefix = isoDay.format((today - 1L) * 86400000L) + "T";
        Map<String, JSONObject> agenda = rowsForDay(item, today, todayPrefix, yesterdayPrefix, zone);
        JSONObject due = null;
        JSONObject upcoming = null;
        String suffix = "T" + time;
        for (Map.Entry<String, JSONObject> entry : agenda.entrySet()) {
            if (!entry.getKey().endsWith(suffix)) continue;
            JSONObject row = entry.getValue();
            long ms = row.getLong("ms");
            if (ms <= now) {
                if (due == null || ms > due.getLong("ms")) due = row;
            } else if (upcoming == null || ms < upcoming.getLong("ms")) {
                upcoming = row;
            }
        }
        JSONObject selected = due != null ? due : upcoming;
        if (selected == null) return null;
        long selectedMs = selected.getLong("ms");
        long reviewAt = Long.MAX_VALUE;
        for (JSONObject row : agenda.values()) {
            long ms = row.getLong("ms");
            if (ms > selectedMs) reviewAt = Math.min(reviewAt, ms);
        }
        // A carried slot can first become overdue, then hand the tile to the next slot with the same clock time.
        return recordAt(selected, now)
            .put("slot", selected.getString("slot")).put("ms", selectedMs)
            .put("canLogEarly", selected.getString("slot").startsWith(todayPrefix)
                && ReminderSchedule.dayAt(selectedMs, zone) == today)
            .put("reviewAt", reviewAt == Long.MAX_VALUE ? null : reviewAt)
            .put("nextSlotAt", due != null && upcoming != null ? upcoming.getLong("ms") : null);
    }
}
