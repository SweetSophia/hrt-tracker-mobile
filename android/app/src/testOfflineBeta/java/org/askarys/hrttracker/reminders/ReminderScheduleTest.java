package org.askarys.hrttracker.reminders;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotEquals;
import static org.junit.Assert.assertTrue;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Calendar;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.TimeZone;
import org.junit.Test;

/** JVM tests for the pure-Java reminder recurrence helper. */
public class ReminderScheduleTest {

    private static final TimeZone UTC = TimeZone.getTimeZone("UTC");
    private static final TimeZone BERLIN = TimeZone.getTimeZone("Europe/Berlin");
    private static final TimeZone NEW_YORK = TimeZone.getTimeZone("America/New_York");
    private static final TimeZone LORD_HOWE = TimeZone.getTimeZone("Australia/Lord_Howe");
    private static final TimeZone KOLKATA = TimeZone.getTimeZone("Asia/Kolkata");

    /** 2024-03-31, the day Berlin springs forward. */
    private static final int BERLIN_SPRING_DAY = 19813;
    /** 2024-10-27, the day Berlin falls back. */
    private static final int BERLIN_AUTUMN_DAY = 20023;
    /** 2024-10-06, the day Lord Howe Island springs forward by 30 minutes. */
    private static final int LORD_HOWE_SPRING_DAY = 20002;
    /** 2024-01-01. */
    private static final int NEW_YEAR_2024 = 19723;
    /** 2024-03-24, the Sunday before the Berlin spring change. */
    private static final int BERLIN_DAY_BEFORE_SPRING = 19806;
    /** 0001-01-01 on the proleptic Gregorian calendar. */
    private static final int YEAR_ONE = -719162;
    /** 9999-12-31 on the proleptic Gregorian calendar. */
    private static final int YEAR_9999 = 2932896;

    @Test
    public void atTimeResolvesLordHowesHalfHourFoldToTheEarlierInstant() {
        int autumn = ReminderSchedule.dayAt(utc(2024, 4, 7, 0, 0), UTC);
        assertEquals(utc(2024, 4, 6, 14, 29), ReminderSchedule.atTime(autumn, 89, LORD_HOWE));
        assertEquals(utc(2024, 4, 6, 14, 30), ReminderSchedule.atTime(autumn, 90, LORD_HOWE));
        assertEquals(utc(2024, 4, 6, 14, 45), ReminderSchedule.atTime(autumn, 105, LORD_HOWE));
        assertEquals(utc(2024, 4, 6, 14, 59), ReminderSchedule.atTime(autumn, 119, LORD_HOWE));
        assertEquals(utc(2024, 4, 6, 15, 30), ReminderSchedule.atTime(autumn, 120, LORD_HOWE));
    }

    @Test
    public void retainsOverdueRemindersAcrossSmallClockCorrections() {
        long expected = utc(2026, 11, 30, 11, 0);
        long fourHours = 4 * 3_600_000L;
        assertFalse(ReminderSchedule.materialClockChange(expected, expected + 400, BERLIN, fourHours));
        assertFalse(ReminderSchedule.materialClockChange(expected, expected - 400, BERLIN, fourHours));
        assertTrue(ReminderSchedule.materialClockChange(expected, expected + fourHours, BERLIN, fourHours));
        long midnight = utc(2026, 11, 30, 23, 0);
        assertTrue(ReminderSchedule.materialClockChange(midnight - 500, midnight + 500, BERLIN, fourHours));
    }

    @Test
    public void keepsPostedRemindersWhenTheClockMovesBackBeforeTheSlot() {
        long at = utc(2026, 11, 30, 8, 0);
        long lateWindow = 4 * 3_600_000L;
        assertTrue(ReminderSchedule.retainDelivery(true, at, at - 1_000, lateWindow));
        assertFalse(ReminderSchedule.retainDelivery(false, at, at - 1_000, lateWindow));
        assertTrue(ReminderSchedule.retainDelivery(false, at, at, lateWindow));
        assertTrue(ReminderSchedule.retainDelivery(false, at, at + lateWindow, lateWindow));
        assertFalse(ReminderSchedule.retainDelivery(false, at, at + lateWindow + 1, lateWindow));
    }

    @Test
    public void dayAtReturnsZeroForTheEpoch() {
        assertEquals(0, ReminderSchedule.dayAt(0L, UTC));
    }

    @Test
    public void dayAtFloorsTimestampsBeforeTheEpoch() {
        assertEquals(-1, ReminderSchedule.dayAt(-1L, UTC));
        assertEquals(-1, ReminderSchedule.dayAt(-ReminderSchedule.DAY_MS, UTC));
        assertEquals(-2, ReminderSchedule.dayAt(-ReminderSchedule.DAY_MS - 1L, UTC));
        assertEquals(-200, ReminderSchedule.dayAt(utc(1969, 6, 15, 0, 0), UTC));
    }

    @Test
    public void dayAtUsesTheLocalCalendarDay() {
        assertEquals("Europe/Berlin", BERLIN.getID());
        assertEquals(NEW_YEAR_2024, ReminderSchedule.dayAt(utc(2023, 12, 31, 23, 30), BERLIN));
        assertEquals(NEW_YEAR_2024 - 1, ReminderSchedule.dayAt(utc(2023, 12, 31, 22, 59), BERLIN));

        assertEquals("America/New_York", NEW_YORK.getID());
        assertEquals(NEW_YEAR_2024, ReminderSchedule.dayAt(utc(2024, 1, 1, 5, 0), NEW_YORK));
        assertEquals(NEW_YEAR_2024 - 1, ReminderSchedule.dayAt(utc(2024, 1, 1, 4, 59), NEW_YORK));
    }

    @Test
    public void dayAtHandlesYearOneAndYearNineThousandNineHundredNinetyNine() {
        // 0001-01-01T00:00:00Z and 9999-12-31T00:00:00Z on the proleptic Gregorian calendar.
        long firstInstant = -62135596800000L;
        long lastInstant = 253402214400000L;
        assertEquals(YEAR_ONE, ReminderSchedule.dayAt(firstInstant, UTC));
        assertEquals(YEAR_9999, ReminderSchedule.dayAt(lastInstant, UTC));
        assertEquals(firstInstant, ReminderSchedule.atTime(YEAR_ONE, 0, UTC));
        assertEquals(lastInstant, ReminderSchedule.atTime(YEAR_9999, 0, UTC));
    }

    @Test
    public void dayAtRoundTripsThroughAtTimeAcrossDaylightSaving() {
        long[] instants = {
            utc(1969, 12, 31, 23, 59),
            utc(2024, 1, 1, 5, 0),
            utc(2024, 3, 31, 0, 59),
            utc(2024, 3, 31, 1, 30),
            utc(2024, 6, 15, 12, 0),
            utc(2024, 10, 27, 0, 30),
            utc(2024, 10, 27, 1, 30),
            utc(2024, 12, 31, 23, 59),
        };
        for (TimeZone zone : Arrays.asList(UTC, BERLIN, NEW_YORK, LORD_HOWE, KOLKATA)) {
            for (long instant : instants) {
                int day = ReminderSchedule.dayAt(instant, zone);
                assertEquals(
                        zone.getID() + " at " + instant,
                        day,
                        ReminderSchedule.dayAt(ReminderSchedule.atTime(day, 0, zone), zone));
            }
        }
    }

    @Test
    public void atTimeReturnsLocalMidnight() {
        assertEquals(utc(2023, 12, 31, 23, 0), ReminderSchedule.atTime(NEW_YEAR_2024, 0, BERLIN));
        assertEquals(utc(2024, 1, 1, 0, 0), ReminderSchedule.atTime(NEW_YEAR_2024, 0, UTC));
        assertEquals(utc(2024, 1, 1, 5, 0), ReminderSchedule.atTime(NEW_YEAR_2024, 0, NEW_YORK));
    }

    @Test
    public void atTimeAdvancesSpringForwardGapsByTheGap() {
        // 02:00 to 02:59 does not exist in Berlin on 2024-03-31, so the wall clock moves to 03:xx.
        assertEquals(utc(2024, 3, 31, 0, 59), ReminderSchedule.atTime(BERLIN_SPRING_DAY, 60 + 59, BERLIN));
        assertEquals(utc(2024, 3, 31, 1, 0), ReminderSchedule.atTime(BERLIN_SPRING_DAY, 120, BERLIN));
        assertEquals(utc(2024, 3, 31, 1, 30), ReminderSchedule.atTime(BERLIN_SPRING_DAY, 120 + 30, BERLIN));
        assertEquals(utc(2024, 3, 31, 1, 59), ReminderSchedule.atTime(BERLIN_SPRING_DAY, 120 + 59, BERLIN));

        long resolved = ReminderSchedule.atTime(BERLIN_SPRING_DAY, 120 + 30, BERLIN);
        assertEquals("2024-03-31 03:30", localTime(resolved, BERLIN));
        assertEquals(BERLIN_SPRING_DAY, ReminderSchedule.dayAt(resolved, BERLIN));
    }

    @Test
    public void scansThePreviousPlanDayWhenAGapMovesASlotPastMidnight() {
        TimeZone nuuk = TimeZone.getTimeZone("America/Nuuk");
        int planDay = ReminderSchedule.dayAt(utc(2026, 3, 28, 0, 0), UTC);
        int minute = 23 * 60 + 30;
        long at = ReminderSchedule.atTime(planDay, minute, nuuk);
        int today = ReminderSchedule.dayAt(at, nuuk);
        ReminderSchedule.Rule rule = rule(planDay, planDay + 1, 1, minute, Collections.emptySet());

        assertEquals(utc(2026, 3, 29, 1, 30), at);
        assertEquals(planDay + 1, today);
        assertEquals(planDay, rule.nextDay(ReminderSchedule.firstCandidateDay(today, at - 1, nuuk)));
    }

    @Test
    public void atTimeUsesTheNewOffsetAfterATransitionBeforeTheEpoch() {
        int day = ReminderSchedule.dayAt(utc(1969, 4, 27, 12, 0), NEW_YORK);
        assertEquals(utc(1969, 4, 27, 7, 30), ReminderSchedule.atTime(day, 3 * 60 + 30, NEW_YORK));
    }

    @Test
    public void atTimeResolvesFallBackFoldsToTheEarlierInstant() {
        // 02:00 to 02:59 happens twice in Berlin on 2024-10-27; the earlier instant wins.
        assertEquals(utc(2024, 10, 26, 23, 59), ReminderSchedule.atTime(BERLIN_AUTUMN_DAY, 60 + 59, BERLIN));
        assertEquals(utc(2024, 10, 27, 0, 0), ReminderSchedule.atTime(BERLIN_AUTUMN_DAY, 120, BERLIN));
        assertEquals(utc(2024, 10, 27, 0, 30), ReminderSchedule.atTime(BERLIN_AUTUMN_DAY, 120 + 30, BERLIN));
        assertEquals(utc(2024, 10, 27, 0, 59), ReminderSchedule.atTime(BERLIN_AUTUMN_DAY, 120 + 59, BERLIN));
        assertEquals(utc(2024, 10, 27, 2, 0), ReminderSchedule.atTime(BERLIN_AUTUMN_DAY, 180, BERLIN));

        long resolved = ReminderSchedule.atTime(BERLIN_AUTUMN_DAY, 120 + 30, BERLIN);
        assertEquals("2024-10-27 02:30", localTime(resolved, BERLIN));
        assertEquals("The daylight saving occurrence is the earlier of the two", -3600000L,
                ReminderSchedule.atTime(BERLIN_AUTUMN_DAY, 120 + 30, BERLIN) - (utc(2024, 10, 27, 1, 30)));
    }

    @Test
    public void atTimeKeepsCivilDaysAcrossADaylightSavingChange() {
        long before = ReminderSchedule.atTime(BERLIN_DAY_BEFORE_SPRING, 8 * 60, BERLIN);
        long after = ReminderSchedule.atTime(BERLIN_SPRING_DAY, 8 * 60, BERLIN);
        assertEquals(utc(2024, 3, 24, 7, 0), before);
        assertEquals(utc(2024, 3, 31, 6, 0), after);
        assertEquals("Seven civil days span 167 hours across the spring change", 167L * 3600000L,
                after - before);
        assertEquals("2024-03-24 08:00", localTime(before, BERLIN));
        assertEquals("2024-03-31 08:00", localTime(after, BERLIN));
    }

    @Test
    public void atTimeHandlesAHalfHourDaylightSavingGap() {
        // Lord Howe Island skips 02:00 to 02:29 on 2024-10-06, so the wall clock moves to 02:30.
        assertEquals(utc(2024, 10, 5, 15, 29), ReminderSchedule.atTime(LORD_HOWE_SPRING_DAY, 120 - 1, LORD_HOWE));
        assertEquals(utc(2024, 10, 5, 15, 30), ReminderSchedule.atTime(LORD_HOWE_SPRING_DAY, 120, LORD_HOWE));
        assertEquals(utc(2024, 10, 5, 15, 45), ReminderSchedule.atTime(LORD_HOWE_SPRING_DAY, 120 + 15, LORD_HOWE));
        assertEquals(utc(2024, 10, 5, 15, 59), ReminderSchedule.atTime(LORD_HOWE_SPRING_DAY, 120 + 29, LORD_HOWE));

        long resolved = ReminderSchedule.atTime(LORD_HOWE_SPRING_DAY, 120 + 15, LORD_HOWE);
        assertEquals("2024-10-06 02:45", localTime(resolved, LORD_HOWE));
    }

    @Test
    public void atTimeAcceptsMinutesPastMidnight() {
        assertEquals(
                ReminderSchedule.atTime(NEW_YEAR_2024 + 1, 0, BERLIN),
                ReminderSchedule.atTime(NEW_YEAR_2024, 24 * 60, BERLIN));
    }

    @Test
    public void ruleIncludesOnlyDaysOnItsInterval() {
        ReminderSchedule.Rule rule = rule(0, ReminderSchedule.NO_MORE_DAYS, 3, 0, Collections.<Integer>emptySet());
        assertTrue(rule.includes(0));
        assertTrue(rule.includes(3));
        assertTrue(rule.includes(300));
        assertFalse(rule.includes(1));
        assertFalse(rule.includes(-1));
    }

    @Test
    public void ruleTreatsUntilDayAsExclusive() {
        ReminderSchedule.Rule rule = rule(0, 10, 1, 0, Collections.<Integer>emptySet());
        assertTrue(rule.includes(9));
        assertFalse(rule.includes(10));
        assertFalse(rule.includes(11));
    }

    @Test
    public void ruleSkipsExcludedDays() {
        ReminderSchedule.Rule rule = rule(0, ReminderSchedule.NO_MORE_DAYS, 7, 0, days(7, 21));
        assertFalse(rule.includes(7));
        assertFalse(rule.includes(21));
        assertTrue(rule.includes(14));
        assertTrue(rule.includes(28));
    }

    @Test
    public void nextDayReturnsTheFirstMatchingDay() {
        ReminderSchedule.Rule rule = rule(10, ReminderSchedule.NO_MORE_DAYS, 3, 0, Collections.<Integer>emptySet());
        assertEquals(10, rule.nextDay(0));
        assertEquals(10, rule.nextDay(10));
        assertEquals(13, rule.nextDay(11));
        assertEquals(13, rule.nextDay(13));
    }

    @Test
    public void nextDaySkipsExcludedDays() {
        ReminderSchedule.Rule rule = rule(0, ReminderSchedule.NO_MORE_DAYS, 7, 0, days(7));
        assertEquals(0, rule.nextDay(0));
        assertEquals(14, rule.nextDay(7));
        assertEquals(14, rule.nextDay(8));
        assertEquals(14, rule.nextDay(14));
    }

    @Test
    public void nextDayReportsExhaustionOnAFiniteRule() {
        ReminderSchedule.Rule rule = rule(0, 15, 7, 0, days(7));
        assertEquals(0, rule.nextDay(0));
        assertEquals(14, rule.nextDay(7));
        assertEquals(14, rule.nextDay(14));
        assertEquals(ReminderSchedule.NO_MORE_DAYS, rule.nextDay(15));
        assertEquals(ReminderSchedule.NO_MORE_DAYS, rule.nextDay(100));
    }

    @Test
    public void nextDayKeepsGoingOnAnIndefiniteRule() {
        ReminderSchedule.Rule rule = rule(0, ReminderSchedule.NO_MORE_DAYS, 7, 0, Collections.<Integer>emptySet());
        assertEquals(100002, rule.nextDay(100000));
        assertEquals(100002, rule.nextDay(100002));
        assertNotEquals(ReminderSchedule.NO_MORE_DAYS, rule.nextDay(100000));
    }

    @Test
    public void nextDayJumpsByTheIntervalInsteadOfWalkingDays() {
        ReminderSchedule.Rule rule =
                rule(0, ReminderSchedule.NO_MORE_DAYS, 1000000, 0, Collections.<Integer>emptySet());
        assertEquals(0, rule.nextDay(0));
        assertEquals(1000000, rule.nextDay(1));
        assertEquals(2000000, rule.nextDay(1000001));
    }

    @Test
    public void halfDoseAlternatesBetweenTwoSevenDayRules() {
        ReminderSchedule.Rule oddWeek =
                rule(0, ReminderSchedule.NO_MORE_DAYS, 7, 8 * 60, Collections.<Integer>emptySet());
        ReminderSchedule.Rule evenWeek =
                rule(4, ReminderSchedule.NO_MORE_DAYS, 7, 20 * 60, Collections.<Integer>emptySet());

        List<Integer> fired = new ArrayList<Integer>();
        int day = 0;
        for (int step = 0; step < 8; step++) {
            int nextOdd = oddWeek.nextDay(day);
            int nextEven = evenWeek.nextDay(day);
            assertNotEquals("Both rules must not fire on the same day", nextOdd, nextEven);
            int next = Math.min(nextOdd, nextEven);
            fired.add(next);
            day = next + 1;
        }
        assertEquals(Arrays.asList(0, 4, 7, 11, 14, 18, 21, 25), fired);

        for (int index = 1; index < fired.size(); index++) {
            int gap = fired.get(index) - fired.get(index - 1);
            assertTrue("Half dose gaps alternate between 3 and 4 days", gap == 3 || gap == 4);
        }
        assertEquals(8 * 60, oddWeek.minuteOfDay);
        assertEquals(20 * 60, evenWeek.minuteOfDay);
    }

    @Test
    public void ruleWithANonPositiveIntervalNeverFires() {
        ReminderSchedule.Rule rule = rule(0, ReminderSchedule.NO_MORE_DAYS, 0, 0, Collections.<Integer>emptySet());
        assertFalse(rule.includes(0));
        assertFalse(rule.includes(100));
        assertEquals(ReminderSchedule.NO_MORE_DAYS, rule.nextDay(0));
    }

    @Test
    public void ruleCopiesTheExcludedDaySet() {
        Set<Integer> excluded = days(7);
        ReminderSchedule.Rule rule = rule(0, ReminderSchedule.NO_MORE_DAYS, 7, 0, excluded);
        excluded.add(14);
        assertTrue(rule.includes(14));
        assertFalse(rule.includes(7));
    }

    @Test
    public void ruleKeepsItsPlanKeyAndSchedule() {
        ReminderSchedule.Rule rule = rule(5, 30, 40, 45, Collections.<Integer>emptySet());
        assertEquals("plan-a", rule.planKey);
        assertEquals(5, rule.firstDay);
        assertEquals(30, rule.untilDay);
        assertEquals(40, rule.intervalDays);
        assertEquals(45, rule.minuteOfDay);
        assertTrue(rule.excludedDays.isEmpty());
    }

    private static ReminderSchedule.Rule rule(
            int firstDay, int untilDay, int intervalDays, int minuteOfDay, Set<Integer> excludedDays) {
        return new ReminderSchedule.Rule("plan-a", firstDay, untilDay, intervalDays, minuteOfDay, excludedDays);
    }

    private static Set<Integer> days(int... values) {
        Set<Integer> result = new HashSet<Integer>();
        for (int value : values) {
            result.add(value);
        }
        return result;
    }

    private static long utc(int year, int month, int day, int hour, int minute) {
        Calendar calendar = Calendar.getInstance(UTC, Locale.ROOT);
        calendar.clear();
        calendar.set(year, month - 1, day, hour, minute, 0);
        return calendar.getTimeInMillis();
    }

    private static String localTime(long instant, TimeZone zone) {
        Calendar calendar = Calendar.getInstance(zone, Locale.ROOT);
        calendar.setTimeInMillis(instant);
        return String.format(
                Locale.ROOT,
                "%04d-%02d-%02d %02d:%02d",
                calendar.get(Calendar.YEAR),
                calendar.get(Calendar.MONTH) + 1,
                calendar.get(Calendar.DAY_OF_MONTH),
                calendar.get(Calendar.HOUR_OF_DAY),
                calendar.get(Calendar.MINUTE));
    }
}
