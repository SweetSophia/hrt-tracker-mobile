package org.askarys.hrttracker.widgets;

import static org.junit.Assert.*;

import android.content.Intent;
import java.util.TimeZone;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.After;
import org.junit.Test;

public class DoseWidgetAgendaTest {
    private static final long DAY = 86400000L;
    private static final long MINUTE = 60000L;
    private final TimeZone original = TimeZone.getDefault();

    @After public void restoreTimeZone() {
        TimeZone.setDefault(original);
    }

    private static JSONObject rule(int first, int interval, int minute) throws Exception {
        return new JSONObject().put("firstDay", first).put("untilDay", JSONObject.NULL)
            .put("intervalDays", interval).put("minuteOfDay", minute);
    }

    private static JSONObject pending(String slot, long due) throws Exception {
        return new JSONObject().put("slot", slot).put("ms", due).put("state", "pending");
    }

    private static JSONObject at(JSONObject item, String time, long now) throws Exception {
        JSONObject row = DoseWidgetState.row(item, time, now);
        assertNotNull("Missing occurrence for " + time + " at " + now, row);
        return row;
    }

    @Test public void onlyCurrentQuickLogProjectionsCanAuthorizeALogTap() throws Exception {
        TimeZone.setDefault(TimeZone.getTimeZone("UTC"));
        long now = 20540 * DAY;
        JSONObject quickLog = new JSONObject().put("revision", 6).put("timeZone", "Etc/UTC")
            .put("states", new JSONArray().put(new JSONObject().put("at", now).put("state", "ready")));
        JSONObject item = new JSONObject().put("quickLog", quickLog);
        JSONObject binding = new JSONObject().put("generation", "same-binding");
        Intent tap = new Intent().putExtra("kind", "log").putExtra("generation", "same-binding")
            .putExtra("slot", "quick:20540:6");

        for (Object version : new Object[] {null, JSONObject.NULL, 1, 2, 4, "3", 3.5}) {
            quickLog.put("version", version);
            assertTrue(DoseWidgetState.hasQuickLog(item));
            JSONObject row = DoseWidgetState.row(item, DoseWidgetState.QUICK_LOG, now);
            assertNull("Quick Log version " + version + " must need a refresh", row);
            assertNull(DoseWidgetState.requestedAction(tap, binding, row, now));
        }

        quickLog.put("version", 3);
        JSONObject current = at(item, DoseWidgetState.QUICK_LOG, now);
        assertEquals("log", DoseWidgetState.requestedAction(tap, binding, current, now));
    }

    @Test public void scheduledTapsRemainCompatibleWithAndWithoutALegacyQuickLogProjection() throws Exception {
        TimeZone.setDefault(TimeZone.getTimeZone("UTC"));
        long now = 20540 * DAY + 8 * 60 * MINUTE;
        String slot = "2026-03-28T08:00";
        JSONObject binding = new JSONObject().put("generation", "same-binding");
        Intent tap = new Intent().putExtra("kind", "log").putExtra("generation", "same-binding").putExtra("slot", slot);
        JSONObject scheduled = new JSONObject().put("rows", new JSONArray().put(pending(slot, now)));
        assertEquals("log", DoseWidgetState.requestedAction(tap, binding, at(scheduled, "08:00", now), now));

        scheduled.put("quickLog", new JSONObject().put("revision", 6).put("timeZone", "Etc/UTC")
            .put("states", new JSONArray().put(new JSONObject().put("at", now).put("state", "rest"))));
        assertEquals("log", DoseWidgetState.requestedAction(tap, binding, at(scheduled, "08:00", now), now));
    }

    @Test public void quickTilesUseTheProjectedFrequencyAfterMidnightAndRestDays() throws Exception {
        TimeZone.setDefault(TimeZone.getTimeZone("UTC"));
        int day = 20540;
        long start = day * DAY;
        long logged = start + 8 * 60 * MINUTE;
        JSONObject item = new JSONObject().put("quickLog", new JSONObject().put("version", 3)
            .put("revision", 6).put("timeZone", "Etc/UTC")
            .put("states", new JSONArray()
                .put(new JSONObject().put("at", start).put("state", "ready"))
                .put(new JSONObject().put("at", logged).put("state", "taken"))
                .put(new JSONObject().put("at", start + DAY).put("state", "rest"))
                .put(new JSONObject().put("at", start + 3 * DAY).put("state", "ready")))
            .put("undo", new JSONObject().put("eventId", "dose").put("eventAt", logged)));
        JSONObject row = at(item, "quick-log", logged);
        assertEquals("quick:" + day + ":6", row.getString("slot"));
        assertEquals("logged", DoseWidgetState.primary(row, logged));
        assertEquals("dose", row.getString("eventId"));
        assertTrue(row.getBoolean("undoable"));
        row = at(item, "quick-log", start + DAY);
        assertEquals("open", DoseWidgetState.primary(row, start + DAY));
        assertFalse(row.has("eventId"));
        long later = start + 180 * DAY;
        row = at(item, "quick-log", later);
        assertEquals("quick:" + (day + 180) + ":6", row.getString("slot"));
        assertEquals("log", DoseWidgetState.primary(row, later));
        item.put("zoneChanged", true);
        assertNull(DoseWidgetState.row(item, "quick-log", later));
        item.remove("zoneChanged");
        item.getJSONObject("quickLog").put("timeZone", "Europe/Berlin");
        assertNull(DoseWidgetState.row(item, "quick-log", later));
    }

    @Test public void quickTilesAcceptAMatchingFixedOffsetAndRejectADifferentOne() throws Exception {
        TimeZone.setDefault(TimeZone.getTimeZone("GMT+02:00"));
        long now = 20540 * DAY;
        JSONObject quickLog = new JSONObject().put("version", 3).put("revision", 6).put("timeZone", "GMT+02:00")
            .put("states", new JSONArray().put(new JSONObject().put("at", now).put("state", "ready")));
        JSONObject item = new JSONObject().put("quickLog", quickLog);
        assertEquals("log", DoseWidgetState.primary(at(item, "quick-log", now), now));
        quickLog.put("timeZone", "GMT+03:00");
        assertNull(DoseWidgetState.row(item, "quick-log", now));
    }

    @Test public void nuukCarryKeepsItsOwnSlotUntilTheNextEveningForCachedAndRecurringRows() throws Exception {
        TimeZone.setDefault(TimeZone.getTimeZone("America/Nuuk"));
        // March 28 23:30 advances to March 29 00:30 local (01:30 UTC).
        int march28 = 20540;
        long carried = (march28 + 1L) * DAY + 90 * MINUTE;
        long morning = (march28 + 1L) * DAY + 9 * 60 * MINUTE;
        long evening = (march28 + 2L) * DAY + 30 * MINUTE;
        JSONObject legacy = new JSONObject().put("rows", new JSONArray()
            .put(pending("2026-03-29T23:30", evening)).put(pending("2026-03-29T08:00", morning))
            .put(pending("2026-03-28T23:30", carried)));
        JSONObject recurring = new JSONObject().put("rules", new JSONArray()
            .put(rule(march28, 1, 23 * 60 + 30)).put(rule(march28, 1, 8 * 60)));
        for (JSONObject item : new JSONObject[]{legacy, recurring}) {
            long beforeMidnight = carried - 60 * MINUTE;
            assertEquals("upcoming", DoseWidgetState.primary(at(item, "23:30", beforeMidnight), beforeMidnight));
            assertEquals("upcoming", DoseWidgetState.primary(at(item, "23:30", carried - MINUTE), carried - MINUTE));
            JSONObject row = at(item, "23:30", carried + MINUTE);
            assertEquals("2026-03-28T23:30", row.getString("slot"));
            assertEquals(carried, row.getLong("ms"));
            assertEquals("log", DoseWidgetState.primary(row, carried + MINUTE));
            assertEquals(morning, DoseWidgetProvider.nextRefreshAt(row, carried, Long.MAX_VALUE));
            row = at(item, "23:30", morning);
            assertEquals("review", DoseWidgetState.primary(row, morning));
            assertEquals(evening, DoseWidgetProvider.nextRefreshAt(row, morning, Long.MAX_VALUE));
            assertEquals("2026-03-29T23:30", at(item, "23:30", evening).getString("slot"));
        }
    }

    @Test public void untouchedDailyTilesStillOfferTheCorrectDoseAfterNineDaysAndOneYear() throws Exception {
        TimeZone.setDefault(TimeZone.getTimeZone("UTC"));
        int start = 20540;
        JSONObject item = new JSONObject().put("rules", new JSONArray()
            .put(rule(start, 1, 8 * 60)).put(rule(start, 1, 20 * 60)));
        int[] days = {start + 9, start + 365};
        String[] dates = {"2026-04-06", "2027-03-28"};
        for (int i = 0; i < days.length; i++) {
            long morning = days[i] * DAY + 8 * 60 * MINUTE;
            long evening = morning + 12 * 60 * MINUTE;
            JSONObject am = at(item, "08:00", morning);
            assertEquals(dates[i] + "T08:00", am.getString("slot"));
            assertEquals("log", DoseWidgetState.primary(am, morning));
            assertEquals("review", DoseWidgetState.primary(am, evening));
            JSONObject pm = at(item, "20:00", morning);
            assertEquals(dates[i] + "T20:00", pm.getString("slot"));
            assertEquals("log", DoseWidgetState.primary(pm, evening - 60 * MINUTE));
            assertEquals("log", DoseWidgetState.primary(pm, evening));
        }
    }

    @Test public void travelKeepsBindingsAndUsesLocalDueTimesAndRecordedOutcomes() throws Exception {
        int day = 20540;
        long due = day * DAY + 12 * 60 * MINUTE; // 08:00 in New York.
        JSONObject item = new JSONObject().put("key", "med").put("label", "Example")
            .put("times", new JSONArray().put("08:00").put("20:00"))
            .put("rules", new JSONArray().put(rule(day, 1, 480)).put(rule(day, 1, 1200)))
            .put("historyAt", new JSONArray())
            .put("rows", new JSONArray().put(pending("2026-03-28T08:00", due - 5 * 60 * MINUTE))
                .put(pending("2026-03-28T20:00", due + 7 * 60 * MINUTE).put("state", "skipped")));
        String stored = new JSONObject().put("zone", "Europe/Berlin").put("items", new JSONArray().put(item)).toString();
        TimeZone.setDefault(TimeZone.getTimeZone("America/New_York"));
        JSONObject moved = DoseWidgetState.item(DoseWidgetState.readSnapshot(stored), "med");
        assertTrue(DoseWidgetState.hasTime(moved, "08:00"));
        assertEquals("Example", moved.getString("label"));
        assertEquals(due, at(moved, "08:00", due - MINUTE).getLong("ms"));
        assertEquals("log", DoseWidgetState.primary(at(moved, "08:00", due - MINUTE), due - MINUTE));
        assertEquals("log", DoseWidgetState.primary(at(moved, "08:00", due), due));
        assertEquals("skipped", DoseWidgetState.primary(at(moved, "20:00", due), due));
        moved.getJSONArray("historyAt").put(due - MINUTE);
        assertEquals("open", DoseWidgetState.primary(at(moved, "08:00", due), due));
        JSONObject explicit = moved.getJSONArray("rows").getJSONObject(0);
        explicit.put("state", "logged").put("eventAt", due - MINUTE).put("eventId", "linked").put("linked", true);
        assertEquals("logged", DoseWidgetState.primary(at(moved, "08:00", due), due));
        moved.getJSONArray("rows").getJSONObject(1).put("state", "pending");
        assertEquals("log", DoseWidgetState.primary(at(moved, "20:00", due + 12 * 60 * MINUTE), due + 12 * 60 * MINUTE));
        moved.getJSONArray("historyAt").put(due - MINUTE);
        assertEquals("open", DoseWidgetState.primary(at(moved, "20:00", due + 12 * 60 * MINUTE), due + 12 * 60 * MINUTE));
        assertEquals("log", DoseWidgetState.primary(at(moved, "08:00", due + DAY), due + DAY));
        TimeZone.setDefault(TimeZone.getTimeZone("Europe/Berlin"));
        assertEquals(due - 5 * 60 * MINUTE, at(DoseWidgetState.item(DoseWidgetState.readSnapshot(stored), "med"), "08:00", due).getLong("ms"));
    }

    @Test public void crossingTheDateLineKeepsASkipOnItsNominalDateInBothDirections() throws Exception {
        int march5 = 20517;
        long due = march5 * DAY + 18 * 60 * MINUTE;
        long now = due + 60 * MINUTE; // 09:00 on March 5 in Honolulu and March 6 in Kiritimati.
        String[] zones = {"Pacific/Honolulu", "Pacific/Kiritimati"};
        for (int origin = 0; origin < zones.length; origin++) {
            long skippedAt = origin == 0 ? due : due - DAY;
            JSONObject item = new JSONObject().put("rules", new JSONArray().put(rule(march5 - 1, 1, 480)))
                .put("historyAt", new JSONArray())
                .put("rows", new JSONArray().put(pending("2026-03-05T08:00", skippedAt).put("state", "skipped")));
            String stored = new JSONObject().put("zone", zones[origin]).put("items", new JSONArray().put(item)).toString();
            TimeZone.setDefault(TimeZone.getTimeZone(zones[1 - origin]));
            JSONObject moved = DoseWidgetState.readSnapshot(stored).getJSONArray("items").getJSONObject(0);
            JSONObject row = at(moved, "08:00", now);
            assertEquals(due, row.getLong("ms"));
            assertEquals(origin == 0 ? "2026-03-06T08:00" : "2026-03-05T08:00", row.getString("slot"));
            assertEquals(origin == 0 ? "log" : "skipped", DoseWidgetState.primary(row, now));
        }
    }

    @Test public void aFutureManualEveningEntryLeavesTheMorningAvailableAfterTravel() throws Exception {
        int march5 = 20517;
        long morning = march5 * DAY + 19 * 60 * MINUTE;
        long eventAt = (march5 + 1L) * DAY + (6 * 60 + 10) * MINUTE;
        JSONObject item = new JSONObject().put("zoneChanged", true)
            .put("rules", new JSONArray().put(rule(march5, 1, 480)).put(rule(march5, 1, 1200)))
            .put("historyAt", new JSONArray().put(eventAt)).put("unlinkedFutureAt", new JSONArray().put(eventAt));
        TimeZone.setDefault(TimeZone.getTimeZone("Pacific/Honolulu"));
        assertEquals("log", DoseWidgetState.primary(at(item, "08:00", morning), morning));
        for (long now : new long[]{morning, eventAt - 1, eventAt, eventAt + MINUTE})
            assertEquals("open", DoseWidgetState.primary(at(item, "20:00", now), now));
        assertEquals("review", DoseWidgetState.primary(at(item, "08:00", eventAt), eventAt));
        assertEquals("log", DoseWidgetState.primary(at(item, "08:00", morning + DAY), morning + DAY));

        // A link to the morning can become valid on arrival even if the source agenda did not match it.
        item.put("unlinkedFutureAt", new JSONArray());
        assertEquals("open", DoseWidgetState.primary(at(item, "08:00", morning), morning));
        item.remove("unlinkedFutureAt");
        assertEquals("open", DoseWidgetState.primary(at(item, "08:00", eventAt), eventAt));

        // Two entries at the same instant can claim both slots once they are in the past.
        item.put("unlinkedFutureAt", new JSONArray().put(eventAt).put(eventAt));
        item.getJSONArray("historyAt").put(eventAt);
        assertEquals("open", DoseWidgetState.primary(at(item, "08:00", eventAt), eventAt));
    }

    @Test public void offlineTileRefreshesWhenHistoryChangesWhichSlotIsCovered() throws Exception {
        TimeZone.setDefault(TimeZone.getTimeZone("UTC"));
        long due = 20549L * DAY + 8 * 60 * MINUTE;
        long early = due - 3 * 60 * MINUTE;
        JSONObject change = new JSONObject().put("at", early).put("state", "logged")
            .put("eventId", "early-dose").put("eventAt", early);
        JSONObject stored = pending("2026-04-06T08:00", due).put("changes", new JSONArray().put(change));
        JSONObject item = new JSONObject().put("rows", new JSONArray().put(stored));
        JSONObject before = at(item, "08:00", early - 1);
        assertEquals("log", DoseWidgetState.primary(before, early - 1));
        assertEquals(early, DoseWidgetProvider.nextRefreshAt(before, early - 1, Long.MAX_VALUE));
        JSONObject after = at(item, "08:00", early);
        assertEquals("logged", DoseWidgetState.primary(after, early));
        assertEquals("early-dose", after.getString("eventId"));
        assertFalse(after.optBoolean("undoable"));
    }

    @Test public void recurrenceRespectsOffDaysRevisionEndAndStoredOutcomes() throws Exception {
        TimeZone.setDefault(TimeZone.getTimeZone("UTC"));
        int start = 20540;
        long april6 = (start + 9L) * DAY + 8 * 60 * MINUTE;
        JSONObject rules = new JSONObject().put("rules", new JSONArray()
            .put(rule(start, 3, 480).put("untilDay", start + 12)).put(rule(start + 12, 1, 600)));
        assertNull(DoseWidgetState.row(rules, "08:00", april6 + DAY));
        assertNull(DoseWidgetState.row(rules, "08:00", april6 + 3 * DAY));
        assertEquals("2026-04-09T10:00", at(rules, "10:00", april6 + 3 * DAY).getString("slot"));
        JSONObject saved = pending("2026-04-06T08:00", april6).put("state", "scheduled")
            .put("eventId", "history").put("eventAt", april6 + MINUTE);
        rules.put("rows", new JSONArray().put(saved));
        JSONObject row = at(rules, "08:00", april6);
        assertEquals("history", row.getString("eventId"));
        assertEquals("upcoming", DoseWidgetState.primary(row, april6));
        assertEquals("logged", DoseWidgetState.primary(row, april6 + MINUTE));
        saved.put("state", "skipped").remove("eventAt");
        assertEquals("skipped", DoseWidgetState.primary(at(rules, "08:00", april6), april6));
    }
}
