package org.askarys.hrttracker.reminders;

/** Backoff for one series of unattended reconciliation attempts. */
final class ReminderRecovery {
    private static final long[] DELAYS_MS = {60_000L, 300_000L, 1_800_000L};

    private ReminderRecovery() {}

    static long delayMs(int attempt) {
        return attempt >= 0 && attempt < DELAYS_MS.length ? DELAYS_MS[attempt] : 0L;
    }

    static int forPendingDelivery(int attempt) {
        return Math.min(attempt, DELAYS_MS.length - 1);
    }
}
