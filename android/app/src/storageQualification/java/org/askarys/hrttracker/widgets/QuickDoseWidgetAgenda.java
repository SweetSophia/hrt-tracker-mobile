package org.askarys.hrttracker.widgets;

import java.util.TimeZone;
import org.askarys.hrttracker.reminders.ReminderSchedule;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** Renders the day-based states calculated by the shared medication plan. */
final class QuickDoseWidgetAgenda {
    // Keep in sync with QUICK_LOG_PROJECTION_VERSION in quickDoseWidget.ts.
    private static final int PROJECTION_VERSION = 3;

    private QuickDoseWidgetAgenda() {}

    static JSONObject select(JSONObject item, long now, TimeZone zone) throws JSONException {
        JSONObject quickLog = item.optJSONObject("quickLog");
        if (quickLog == null || item.optBoolean("zoneChanged")) return null;
        // A persisted projection can predate the cadence rules in this APK. With no row the pin offers Open.
        if (!(quickLog.opt("version") instanceof Number version) || version.doubleValue() != PROJECTION_VERSION)
            return null;
        // The WebView can publish just as Android changes zone. Check the zone used to project these dates.
        String projectedZone = android.icu.util.TimeZone.getCanonicalID(quickLog.optString("timeZone"));
        if (projectedZone == null || !projectedZone.equals(android.icu.util.TimeZone.getCanonicalID(zone.getID())))
            return null;
        long revision = quickLog.optLong("revision", -1);
        if (revision < 0) return null;
        JSONArray states = DoseWidgetState.array(quickLog, "states");
        String projected = "";
        long next = 0;
        for (int i = 0; i < states.length(); i++) {
            JSONObject frame = states.getJSONObject(i);
            long at = frame.getLong("at");
            if (at > now) {
                next = at;
                break;
            }
            projected = frame.getString("state");
        }
        String state = switch (projected) {
            case "ready" -> "pending";
            case "taken" -> "logged";
            case "reserved" -> "scheduled";
            case "rest" -> "open";
            default -> null;
        };
        if (state == null) return null;

        int day = ReminderSchedule.dayAt(now, zone);
        JSONObject row = new JSONObject().put("slot", "quick:" + day + ":" + revision)
            .put("state", state).put("quickLog", true).put("rest", "rest".equals(projected)).put("nextRecordAt", next);
        JSONObject receipt = quickLog.optJSONObject("undo");
        if (receipt != null) {
            long at = receipt.getLong("eventAt");
            String eventId = receipt.getString("eventId");
            if (at <= now && ReminderSchedule.dayAt(at, zone) == day && !eventId.isEmpty()) {
                row.put("eventId", eventId).put("undoable", true);
            }
        }
        return row;
    }
}
