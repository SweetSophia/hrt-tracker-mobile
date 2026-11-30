package org.askarys.hrttracker.reminders;

import static org.junit.Assert.assertEquals;

import org.junit.Test;

public class ReminderRecoveryTest {
    @Test
    public void endsTheOrdinaryRetrySequenceAfterThreeWakeups() {
        assertEquals(60_000L, ReminderRecovery.delayMs(0));
        assertEquals(300_000L, ReminderRecovery.delayMs(1));
        assertEquals(1_800_000L, ReminderRecovery.delayMs(2));
        assertEquals(0L, ReminderRecovery.delayMs(3));
        assertEquals(0L, ReminderRecovery.delayMs(Integer.MAX_VALUE));
        assertEquals(0L, ReminderRecovery.delayMs(-1));
    }

    @Test
    public void continuesAtTheLongestDelayForAStillCurrentUnpostedDelivery() {
        assertEquals(0, ReminderRecovery.forPendingDelivery(0));
        assertEquals(1, ReminderRecovery.forPendingDelivery(1));
        assertEquals(2, ReminderRecovery.forPendingDelivery(2));
        assertEquals(1_800_000L, ReminderRecovery.delayMs(ReminderRecovery.forPendingDelivery(3)));
        assertEquals(1_800_000L, ReminderRecovery.delayMs(ReminderRecovery.forPendingDelivery(4)));
    }
}
