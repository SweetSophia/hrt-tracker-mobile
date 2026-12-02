package org.askarys.hrttracker.reminders;

import java.util.Collections;
import java.util.LinkedHashSet;
import java.util.Set;
import java.util.TimeZone;

/**
 * Local dose calendar shared by reminders and home-screen widgets.
 *
 * <p>Everything in this class works in "civil days": whole local calendar days counted from
 * 1970-01-01 in the caller's time zone. Day 0 is the local day that contains the epoch instant,
 * day -1 the local day before it. Days before 1970 are negative and use floor arithmetic, so an
 * instant a few milliseconds before the epoch still lands on day -1 instead of day 0.
 *
 * <p>The civil day count is computed on the proleptic Gregorian calendar without a Julian
 * cutover, so days, instants, and local dates round-trip for years 1 through 9999.
 *
 * <p>Daylight saving transitions follow the same rules as the ECMAScript {@code Date} constructor
 * that the Android WebView uses: a wall-clock time inside a spring-forward gap moves forward by
 * the size of the gap, and an ambiguous wall-clock time inside a fall-back fold resolves to the
 * earlier of the two possible instants.
 *
 * <p>This class has no Android dependencies so it can run on any JVM and on API 24 devices.
 */
public final class ReminderSchedule {

    /** Length of one civil day in milliseconds. */
    static final long DAY_MS = 86400000L;

    /** Returned by {@link Rule#nextDay(int)} when a rule has no further day to schedule. */
    static final int NO_MORE_DAYS = Integer.MAX_VALUE;

    private static final long MINUTE_MS = 60000L;
    private static final long HOUR_MS = 3600000L;
    /** Half-width of the window searched for a nearby time zone transition. */
    private static final long WINDOW_MS = 2 * DAY_MS;
    /** Coarse step used while looking for the next time zone transition. */
    private static final long SCAN_MS = 6 * HOUR_MS;
    private static final long NO_TRANSITION = Long.MAX_VALUE;

    private ReminderSchedule() {}

    /**
     * Returns the civil day that contains {@code epochMs} in {@code zone}.
     *
     * <p>The result is the local calendar day, so 2024-01-01T00:30 local is day 19723 in Berlin
     * even though the instant itself is still on 2023-12-31 in UTC.
     */
    public static int dayAt(long epochMs, TimeZone zone) {
        long wallMs = epochMs + zone.getOffset(epochMs);
        long day = Math.floorDiv(wallMs, DAY_MS);
        if (day < Integer.MIN_VALUE || day > Integer.MAX_VALUE) {
            throw new IllegalArgumentException("Timestamp is outside the supported civil day range: " + epochMs);
        }
        return (int) day;
    }

    static boolean materialClockChange(long expectedWall, long now, TimeZone zone, long lateWindow) {
        return dayAt(expectedWall, zone) != dayAt(now, zone) || Math.abs(now - expectedWall) >= lateWindow;
    }

    static boolean retainDelivery(boolean posted, long at, long now, long lateWindow) {
        return posted || (at <= now && at >= now - lateWindow);
    }

    /** A slot on the previous plan day can land today when an offset change crosses midnight. */
    static int firstCandidateDay(int today, long after, TimeZone zone) {
        return Math.max(today, dayAt(after, zone)) - 1;
    }

    /**
     * Returns the instant of the local wall-clock time {@code minuteOfDay} on civil day
     * {@code day} in {@code zone}, in milliseconds since the epoch.
     *
     * <p>Midnight on a spring-forward day is a gap in some zones; such a time moves forward by the
     * size of the gap. Midnight on a fall-back day is ambiguous; the earlier instant is used.
     * {@code minuteOfDay} counts minutes since local midnight and may exceed 1439 to address the
     * following day.
     */
    public static long atTime(int day, int minuteOfDay, TimeZone zone) {
        long wallMs = (long) day * DAY_MS + (long) minuteOfDay * MINUTE_MS;
        return wallMs - offsetBefore(wallMs, zone);
    }

    /**
     * Returns the UTC offset that was in effect immediately before the local wall-clock time
     * {@code wallMs}, expressed as a wall-clock reading interpreted as UTC.
     *
     * <p>The wall-clock reading is compared against the local time range each offset segment
     * covers. A wall-clock time inside a gap is covered by no segment, and the offset of the
     * segment that ended at the gap is returned, which moves the time forward by the size of the
     * gap. A wall-clock time inside a fold is covered by two segments, and the offset of the
     * earlier one is returned, which yields the earlier of the two instants.
     */
    private static int offsetBefore(long wallMs, TimeZone zone) {
        long windowStart = wallMs - WINDOW_MS;
        long windowEnd = wallMs + WINDOW_MS;
        int offset = zone.getOffset(windowStart);
        int previousOffset = offset;
        long segmentStart = windowStart;
        while (true) {
            long transition = nextTransition(segmentStart, windowEnd, zone, offset);
            long segmentEnd = transition == NO_TRANSITION ? windowEnd : transition - 1;
            long localStart = segmentStart + (long) offset;
            long localEnd = segmentEnd + (long) offset;
            if (localStart <= wallMs && wallMs <= localEnd) return offset;
            if (localStart > wallMs) return previousOffset;
            if (transition == NO_TRANSITION) return offset;
            previousOffset = offset;
            segmentStart = transition;
            offset = zone.getOffset(segmentStart);
        }
    }

    /**
     * Returns the first instant after {@code from} at which the zone offset differs from
     * {@code offsetAtFrom}, or {@link #NO_TRANSITION} when it stays the same up to {@code to}.
     */
    private static long nextTransition(long from, long to, TimeZone zone, int offsetAtFrom) {
        long sameOffset = from;
        long probe = from + SCAN_MS;
        while (probe <= to) {
            if (zone.getOffset(probe) != offsetAtFrom) {
                return bisectTransition(sameOffset, probe, zone, offsetAtFrom);
            }
            sameOffset = probe;
            probe += SCAN_MS;
        }
        if (zone.getOffset(to) != offsetAtFrom) {
            return bisectTransition(sameOffset, to, zone, offsetAtFrom);
        }
        return NO_TRANSITION;
    }

    /**
     * Narrows a transition down to the exact instant between {@code sameOffset} and
     * {@code differentOffset} and returns the first instant with the new offset.
     */
    private static long bisectTransition(long sameOffset, long differentOffset, TimeZone zone, int offsetAtSame) {
        long low = sameOffset;
        long high = differentOffset;
        while (high - low > 1) {
            long middle = low + (high - low) / 2;
            if (zone.getOffset(middle) == offsetAtSame) low = middle;
            else high = middle;
        }
        return high;
    }

    public static boolean occursOn(int day, int firstDay, int untilDay, int intervalDays) {
        return intervalDays > 0 && day >= firstDay && day < untilDay && ((long) day - firstDay) % intervalDays == 0;
    }

    /** A recurring reminder plan expressed in civil days. */
    static final class Rule {
        /** Identifier of the plan this rule belongs to. */
        final String planKey;
        /** First civil day the rule can fire on. */
        final int firstDay;
        /** First civil day the rule may not fire on. Use {@link #NO_MORE_DAYS} for an open end. */
        final int untilDay;
        /** Number of civil days between two firings. */
        final int intervalDays;
        /** Minute of the local day the reminder fires at. */
        final int minuteOfDay;
        /** Civil days that are skipped even when the interval matches. */
        final Set<Integer> excludedDays;

        Rule(
                String planKey,
                int firstDay,
                int untilDay,
                int intervalDays,
                int minuteOfDay,
                Set<Integer> excludedDays) {
            this.planKey = planKey;
            this.firstDay = firstDay;
            this.untilDay = untilDay;
            this.intervalDays = intervalDays;
            this.minuteOfDay = minuteOfDay;
            this.excludedDays = excludedDays == null || excludedDays.isEmpty()
                    ? Collections.<Integer>emptySet()
                    : Collections.unmodifiableSet(new LinkedHashSet<>(excludedDays));
        }

        /** Returns whether the rule fires on the given civil day. */
        boolean includes(int day) {
            return occursOn(day, firstDay, untilDay, intervalDays) && !excludedDays.contains(day);
        }

        /**
         * Returns the first civil day on or after {@code atOrAfter} that the rule fires on, or
         * {@link #NO_MORE_DAYS} when the rule has no such day left.
         */
        int nextDay(int atOrAfter) {
            if (intervalDays < 1) return NO_MORE_DAYS;
            long from = Math.max((long) atOrAfter, (long) firstDay);
            if (from >= (long) untilDay) return NO_MORE_DAYS;
            long steps = (from - (long) firstDay + intervalDays - 1L) / intervalDays;
            long day = (long) firstDay + steps * intervalDays;
            while (day < (long) untilDay) {
                if (!excludedDays.contains((int) day)) return (int) day;
                day += intervalDays;
            }
            return NO_MORE_DAYS;
        }
    }
}
