package org.askarys.hrttracker.widgets;

import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.GregorianCalendar;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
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

    private static Map<String, JSONObject> rowsForDay(JSONObject item, long now, TimeZone zone) throws JSONException {
        int today = ReminderSchedule.dayAt(now, zone);
        GregorianCalendar utc = new GregorianCalendar(TimeZone.getTimeZone("UTC"), Locale.ROOT);
        utc.setGregorianChange(new Date(Long.MIN_VALUE));
        SimpleDateFormat isoDay = new SimpleDateFormat("yyyy-MM-dd", Locale.ROOT);
        isoDay.setCalendar(utc);
        String yesterdayPrefix = isoDay.format((today - 1L) * 86400000L) + "T";
        String todayPrefix = isoDay.format(today * 86400000L) + "T";
        Map<String, JSONObject> agenda = new LinkedHashMap<>();

        // Existing snapshots contain concrete rows. In newer ones these also carry skips, History IDs and Undo.
        JSONArray rows = DoseWidgetState.array(item, "rows");
        for (int i = 0; i < rows.length(); i++) {
            JSONObject row = rows.optJSONObject(i);
            if (row == null) continue;
            String slot = row.optString("slot");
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
                if (day == today || ReminderSchedule.dayAt(due, zone) == today)
                    agenda.put(slot, new JSONObject().put("slot", slot).put("ms", due).put("state", "pending"));
            }
        }
        return agenda;
    }

    static JSONObject select(JSONObject item, String time, long now, TimeZone zone) throws JSONException {
        Map<String, JSONObject> agenda = rowsForDay(item, now, zone);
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
            .put("reviewAt", reviewAt == Long.MAX_VALUE ? null : reviewAt)
            .put("nextSlotAt", due != null && upcoming != null ? upcoming.getLong("ms") : null);
    }
}
