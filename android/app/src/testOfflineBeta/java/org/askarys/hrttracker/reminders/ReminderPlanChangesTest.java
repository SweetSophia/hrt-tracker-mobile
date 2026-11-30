package org.askarys.hrttracker.reminders;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.util.Map;
import org.junit.Test;

public class ReminderPlanChangesTest {
    @Test public void keepsOnlyTheCancelledPlanMutedAtTheDeletionRevision() {
        ReminderPlanChanges changes = new ReminderPlanChanges();
        changes.recordCancellation("selected", 7L);

        assertEquals(Map.of("selected", 7L), changes.pendingAt(7L, Map.of()));
        assertEquals(Map.of(), changes.pendingAt(8L, Map.of("selected", 7L)));
    }

    @Test public void aFreshProcessCanApplyTheUnchangedConfirmedSnapshot() {
        ReminderPlanChanges changes = new ReminderPlanChanges();

        assertTrue(changes.isStale(6L, 7L));
        assertFalse(changes.isStale(7L, 7L));
        assertEquals(Map.of(), changes.pendingAt(7L, Map.of("selected", 7L)));
    }

    @Test public void anOlderScheduleStaysStaleAfterThePendingCancellationClears() {
        ReminderPlanChanges changes = new ReminderPlanChanges();
        changes.recordCancellation("selected", 7L);
        changes.recordSnapshot(8L);

        assertEquals(Map.of(), changes.pendingAt(8L, Map.of()));
        assertTrue(changes.isStale(7L, -1L));
        assertFalse(changes.isStale(8L, -1L));
    }
}
