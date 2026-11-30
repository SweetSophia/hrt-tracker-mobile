package org.askarys.hrttracker.reminders;

import static org.junit.Assert.assertEquals;

import org.junit.Test;

public class ReminderRecoveryTest {
    @Test
    public void backsOffAndStopsAfterThreeUnattendedRetries() {
        assertEquals(60_000L, ReminderRecovery.delayMs(0));
        assertEquals(300_000L, ReminderRecovery.delayMs(1));
        assertEquals(1_800_000L, ReminderRecovery.delayMs(2));
        assertEquals(0L, ReminderRecovery.delayMs(3));
        assertEquals(0L, ReminderRecovery.delayMs(Integer.MAX_VALUE));
        assertEquals(0L, ReminderRecovery.delayMs(-1));
    }

    @Test
    public void keepsTheLongestDelayForAStillCurrentBlockedClaim() {
        assertEquals(60_000L, ReminderRecovery.delayMs(ReminderRecovery.forBlockedClaim(0)));
        assertEquals(300_000L, ReminderRecovery.delayMs(ReminderRecovery.forBlockedClaim(1)));
        assertEquals(1_800_000L, ReminderRecovery.delayMs(ReminderRecovery.forBlockedClaim(3)));
    }
}
